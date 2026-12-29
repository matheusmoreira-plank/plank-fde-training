import { z } from "zod";
import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { type Policy, readPolicies } from "@/lib/policies";
import {
  type Message,
  type Provider,
  isTransient,
  type ProviderName,
  providers,
  UnansweredError,
  type Usage,
} from "@/lib/providers";
import { modelOf, outageOf, routesFor, type Task } from "@/lib/routing";
import { type Page, readPage, type SearchResult, searchWeb } from "@/lib/web";

// The research chain answers a question from the company's sources, with a
// citation after every fact. One large prompt would ask the model to plan,
// read and write at once; the chain splits that into focused calls, each on
// the model that suits it, and each step's output feeds the next:
//
//   1. plan     the small model picks up to 3 policies and 3 web searches
//   2. read     WorkBot reads the policies, and the top result of each search
//   3. extract  the large model lists the relevant facts of each source
//   4. write    the large model writes the answer from those notes
//
// A run makes one planning call (two when the plan needs a retry), one
// extraction call per source and one writing call.

export type ResearchEvents = {
  // Each stage, as it starts.
  step(message: string): void;
  // The answer, as it is written, then the source list.
  text(delta: string): void;
  // Each model call's usage, so the session's /cost counts the chain, with
  // what a failed one threw. A failed call that was billed carries its usage
  // in the error too; one that wasn't has none.
  spend(model: string, usage: Usage[], error?: unknown): void;
};

export type Source = {
  // The same number in the notes, the answer and the source list.
  number: number;
  title: string;
  location: string;
  text: string;
};

export type ResearchModels = { small: string; large: string };

// Each step's models in order: the first answers, and each one behind it
// takes a call the one before failed for a passing reason.
type Chains = { small: readonly string[]; large: readonly string[] };

// A task's route as model ids, as the routing table (src/lib/routing.ts)
// chains them: a model behind the first is left out when the provider that
// would run it has no key, and all of them with FALLBACK off.
function chainOf(task: Task, runnerOf: (model: string) => Provider): string[] {
  const [first, ...rest] = routesFor(task).map(modelOf);
  if (!config.fallback) return [first.id];
  return [
    first.id,
    ...rest
      .filter(({ id }) => runnerOf(id).hasKey !== false)
      .map(({ id }) => id),
  ];
}

export type ResearchOptions = {
  models?: ResearchModels;
  // Web sources need a Brave Search key. Without one, the chain reads the
  // policies only and ignores the planner's web searches.
  braveKey?: string;
  // The tests pass their own search and page reader.
  search?: (query: string) => Promise<SearchResult[]>;
  read?: (url: string) => Promise<Page>;
};

// The assistant's name, from the customer's configuration
// (content/customer.json).
const ASSISTANT = customer.assistant;

const PLAN_PROMPT = `You plan the research for a question an employee asked ${ASSISTANT}, the company's operations assistant. From the list you are given, pick the company policies that could answer it, by slug, and up to 3 web searches for public information the policies wouldn't cover. Pick at most 3 policies, and none of either when nothing fits.

Reply with JSON only, in this shape: {"policies": ["slug"], "searches": ["query"]}`;

const EXTRACT_PROMPT = `You read one source for a research answer. List, as short bullet points, the facts in the source that help answer the question. Keep figures, limits, names and deadlines exactly as the source states them, and use nothing but the source. If nothing in it helps, reply with the single line: Nothing relevant.`;

const WRITE_PROMPT = `You write ${ASSISTANT}'s answer to an employee's question from research notes. Each note starts with its source's number, such as [1]. Use only facts from the notes. End every sentence that states a fact with the number of its source in brackets, such as [1], even when the sentence before cites the same source; cite two sources as [1][2]. Answer first, in a few plain sentences. If the notes don't answer the question, say so and name the team to ask. Don't write a source list: ${ASSISTANT} adds it.`;

export async function research(
  question: string,
  provider: Provider,
  on: ResearchEvents,
  options: ResearchOptions = {},
): Promise<{ answer: string; sources: Source[] }> {
  const braveKey = options.braveKey ?? config.braveSearchKey;
  const search =
    options.search ??
    (braveKey
      ? (query: string) => searchWeb(query, { key: braveKey })
      : undefined);
  const read = options.read ?? ((url: string) => readPage(url));

  // Each call on the provider whose list holds its model: the session's, or,
  // for a route on another provider, that provider's, made once.
  const made = new Map<ProviderName, Provider>([[provider.name, provider]]);
  const providerFor = (model: string): Provider => {
    for (const name of Object.keys(providers) as ProviderName[]) {
      const candidate = made.get(name) ?? providers[name]();
      if (candidate.models.some((entry) => entry.id === model)) {
        made.set(name, candidate);
        return candidate;
      }
    }
    return provider;
  };
  // The plan on the read task's route, the facts and the answer on the
  // research task's, each model's key checked on the provider that will
  // run it, the session's own when its list holds the model. Models given,
  // as a test or the live suite pins them, run alone.
  const chains: Chains = options.models
    ? { small: [options.models.small], large: [options.models.large] }
    : {
        small: chainOf("read", providerFor),
        large: chainOf("research", providerFor),
      };
  // A call on a step's models in turn: one that fails for a passing reason,
  // or in a rehearsed outage (OUTAGE), hands on to the next, as the routing
  // table's chain does for the AI SDK's calls, but not once its answer has
  // started to stream.
  const call = async (
    chain: readonly string[],
    system: string,
    messages: Message[],
    maxTokens: number,
    onText?: (delta: string) => void,
  ): Promise<string> => {
    let failure: unknown;
    for (const model of chain) {
      const runner = providerFor(model);
      const outage = outageOf(runner.name, model);
      if (outage) {
        // It never reaches the network, so its failure is reported here.
        on.spend(model, [], outage);
        failure = outage;
        continue;
      }
      let started = false;
      try {
        return await complete(
          runner,
          { model, system, messages, maxTokens },
          on,
          (delta) => {
            started = true;
            onText?.(delta);
          },
        );
      } catch (error) {
        if (started || !isTransient(error)) throw error;
        failure = error;
      }
    }
    throw failure;
  };

  // Each step's provider needs its key, the session's too, checked before
  // the plan, so a run that can't finish pays for nothing. A provider says
  // whether it has one, given or from the environment; one a test scripts
  // doesn't say, and isn't checked.
  for (const model of [chains.small[0], chains.large[0]]) {
    const runner = providerFor(model);
    if (runner.hasKey === false) {
      throw new Error(
        `${model} runs on ${runner.name}, whose key isn't set, so the research can't run.`,
      );
    }
  }

  // 1. Plan.
  on.step(`Planning with ${chains.small[0]}`);
  const policies = await readPolicies();
  const plan = await makePlan(question, policies, (messages) =>
    call(chains.small, PLAN_PROMPT, messages, 4_096),
  );

  // 2. Read.
  const chosen = policies.filter((policy) =>
    plan.policies.includes(policy.slug),
  );
  const searches = search ? plan.searches : [];
  on.step(
    `Reading ${count(chosen.length, "policy", "policies")}` +
      (searches.length > 0
        ? ` and ${count(searches.length, "web search", "web searches")}`
        : "") +
      (plan.searches.length > 0 && !search
        ? ` (no Brave Search key, so ${count(plan.searches.length, "web search", "web searches")} skipped)`
        : ""),
  );
  const found = search ? await readWeb(searches, search, read) : [];
  const sources: Source[] = [
    ...chosen.map((policy) => ({
      title: policy.title,
      location: `content/knowledge/policies/${policy.slug}.md`,
      text: policy.body,
    })),
    ...found,
  ].map((source, index) => ({ number: index + 1, ...source }));

  // 3. Extract, from each source in parallel.
  on.step(
    `Extracting facts from ${count(sources.length, "source", "sources")} with ${chains.large[0]}`,
  );
  // Every extraction settles before a failure surfaces, so a call still
  // running can't report its spend after the run has ended.
  const extracted = await Promise.allSettled(
    sources.map((source) =>
      call(
        chains.large,
        EXTRACT_PROMPT,
        [
          {
            role: "user",
            content: `Question: ${question}\n\nSource [${source.number}]: ${source.title} (${source.location})\n\n${source.text}`,
          },
        ],
        4_096,
      ),
    ),
  );
  const failed = extracted.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  const notes = extracted.map((result) =>
    result.status === "fulfilled" ? result.value : "",
  );

  // 4. Write, streaming, so the person asking sees the answer as it comes.
  on.step(`Writing the answer with ${chains.large[0]}`);
  const sourceNotes = sources.length
    ? sources
        .map(
          (source, index) =>
            `[${source.number}] ${source.title} (${source.location})\n${notes[index].trim()}`,
        )
        .join("\n\n")
    : "No source covers this question.";
  const written = await call(
    chains.large,
    WRITE_PROMPT,
    [
      {
        role: "user",
        content: `Question: ${question}\n\nNotes:\n\n${sourceNotes}`,
      },
    ],
    8_192,
    on.text,
  );
  // A thinking model can spend its whole budget before it writes. The call
  // was billed and counted; an empty answer still fails the run, so nothing
  // empty joins the conversation.
  if (!written.trim()) {
    throw new Error(
      "The writer sent no answer, so the research run failed. Its calls still count in /cost.",
    );
  }

  // WorkBot writes the source list itself, so it always matches the numbers.
  const cited = citedNumbers(written);
  const listed = sources.filter((source) => cited.has(source.number));
  const list = listed.length
    ? `\n\nSources\n${listed.map((source) => `[${source.number}] ${source.title}, ${source.location}`).join("\n")}`
    : "";
  on.text(list);
  return { answer: written + list, sources };
}

type PlanResult = { policies: string[]; searches: string[] };

// Asks for a plan, checks it in code, and on failure sends the error back
// once. A second invalid plan throws, with what the model wrote.
async function makePlan(
  question: string,
  policies: Policy[],
  ask: (messages: Message[]) => Promise<string>,
): Promise<PlanResult> {
  const slugs = policies.map((policy) => policy.slug);
  const schema = z.object({
    policies: z.array(z.enum(slugs)).max(3),
    searches: z.array(z.string().trim().min(1)).max(3),
  });
  const catalog = policies
    .map((policy) => `- ${policy.slug}: ${policy.title}. ${policy.summary}`)
    .join("\n");
  const messages: Message[] = [
    {
      role: "user",
      content: `Question: ${question}\n\nCompany policies:\n${catalog}`,
    },
  ];
  let reply = await ask(messages);
  let parsed = parsePlan(reply, schema);
  if (parsed.success) return parsed.data;
  messages.push(
    { role: "assistant", content: reply || "(no text)" },
    {
      role: "user",
      content: `That plan isn't valid: ${parsed.error}. Reply with the JSON only.`,
    },
  );
  reply = await ask(messages);
  parsed = parsePlan(reply, schema);
  if (parsed.success) return parsed.data;
  throw new Error(
    `The research plan wasn't valid twice (${parsed.error}). The model wrote: ${reply}`,
  );
}

function parsePlan(
  reply: string,
  schema: z.ZodType<PlanResult>,
): { success: true; data: PlanResult } | { success: false; error: string } {
  // Models sometimes wrap JSON in a code fence or a sentence.
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  let json: unknown;
  try {
    json = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return { success: false, error: "it isn't JSON" };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { success: true, data: parsed.data }
    : {
        success: false,
        error: z.prettifyError(parsed.error).replace(/\n/g, " "),
      };
}

// The top result of each search, read in parallel, once per URL: when two
// searches lead to the same page, the first query keeps it. When a page
// fails to load, its snippet stands in; a search that fails is left out.
async function readWeb(
  queries: string[],
  search: (query: string) => Promise<SearchResult[]>,
  read: (url: string) => Promise<Page>,
): Promise<Omit<Source, "number">[]> {
  const tops = await Promise.all(
    queries.map(async (query) => {
      const [top] = await search(query).catch(() => []);
      return top;
    }),
  );
  const seen = new Set<string>();
  const unique = tops.filter((top) => {
    if (!top || seen.has(top.url)) return false;
    seen.add(top.url);
    return true;
  });
  const found = await Promise.all(
    unique.map(async (top) => {
      try {
        const page = await read(top.url);
        return {
          title: page.title || top.title,
          location: top.url,
          text: page.text,
        };
      } catch {
        return { title: top.title, location: top.url, text: top.snippet };
      }
    }),
  );
  return found.filter((source) => source !== undefined);
}

// One model call that collects the text and reports its usage, also when
// it fails after being billed.
async function complete(
  provider: Provider,
  completion: {
    model: string;
    system: string;
    messages: Message[];
    maxTokens: number;
  },
  on: ResearchEvents,
  onText?: (delta: string) => void,
): Promise<string> {
  let text = "";
  try {
    const usage = await provider.stream(completion, {
      text: (delta) => {
        text += delta;
        onText?.(delta);
      },
    });
    on.spend(completion.model, usage);
    return text;
  } catch (error) {
    on.spend(
      completion.model,
      error instanceof UnansweredError ? error.usage : [],
      error,
    );
    throw error;
  }
}

// The source numbers an answer cites, as [2] or [1, 3].
function citedNumbers(answer: string): Set<number> {
  const numbers = new Set<number>();
  for (const match of answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    for (const number of match[1].split(",")) numbers.add(Number(number));
  }
  return numbers;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
