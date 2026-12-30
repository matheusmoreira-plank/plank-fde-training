import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { wrapLanguageModel } from "ai";
import type { Browser, Page } from "playwright-core";
import { openBrowser } from "../src/lib/browser";
import { closeDatabase } from "../src/lib/db";
import { inPool, runNoise, stats } from "../src/lib/eval";
import {
  type Case,
  chatSuite,
  extractSuite,
  SUITE_TASKS,
  type SuiteTask,
  triageSuite,
} from "../src/lib/eval-suite";
import { SYSTEM_PROMPT_NAME } from "../src/lib/prompt-model";
import { liveVersion } from "../src/lib/prompts";
import { providers } from "../src/lib/providers";
import {
  aiModel,
  allRoutes,
  modelFor,
  modelOf,
  type Route,
  routesFor,
} from "../src/lib/routing";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import {
  formatDollars,
  formatMs,
  TENANTS,
  type TraceSpend,
} from "../src/lib/trace-model";
import { spend, traceClock, type TraceContext } from "../src/lib/tracing";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// `pnpm routes [--task chat|extract|triage] [--provider name] [--runs n]`:
// runs the evals of the 3 tasks that have one on both sizes of each
// provider, and prints one Markdown table of score, noise, cost per case, p95
// and calls, so the routes table in src/lib/routing.ts rests on
// measurements. The chat answers the golden set (content/eval/golden.json)
// on the live prompt version, judged by the judge task's first model;
// extraction reads the 18 labeled documents (content/eval/documents), which
// Chrome renders; triage reads the 12 messages in content/eval/intake.json.
// Each case runs --runs times (2 by default), and the noise is how far a
// case's score moves between its runs (runNoise). Each route's calls run
// under the routes tenant, named routes/<run>/<task>/<route> with the run's
// id, and the judge's under routes/<run>/chat/judge, so its calls aren't on
// the bill of the model it judges; the cost, p95 and calls come
// back from the traces. A provider with no key reads "no key"; any other
// failure fails the run.

// The tasks with a route of their own: the injection eval runs on the
// chat's.
const EVAL_TASKS = SUITE_TASKS.filter(
  (task): task is Exclude<SuiteTask, "security"> => task !== "security",
);
type EvalTask = Exclude<SuiteTask, "security">;
const CONCURRENCY = 4;

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const USAGE =
  "Usage: pnpm routes [--task chat|extract|triage] [--provider anthropic|openai] [--runs n]";

function readFlags() {
  try {
    return parseArgs({
      options: {
        task: { type: "string" },
        provider: { type: "string" },
        runs: { type: "string", default: "2" },
      },
    }).values;
  } catch (error) {
    return fail(
      `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
  }
}

const flags = readFlags();

const runs = Number(flags.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
  fail(`--runs is a whole number from 1 to 10, not "${flags.runs}".`);
}
const taskFlag = flags.task;
if (taskFlag !== undefined && !EVAL_TASKS.some((task) => task === taskFlag)) {
  fail(`--task is ${EVAL_TASKS.join(", ")}, not "${taskFlag}".`);
}
const providerNames = Object.keys(providers);
const providerFlag = flags.provider;
if (providerFlag !== undefined && !providerNames.includes(providerFlag)) {
  fail(`--provider is ${providerNames.join(", ")}, not "${providerFlag}".`);
}

const tasks = EVAL_TASKS.filter(
  (task) => taskFlag === undefined || task === taskFlag,
);
const chosen = allRoutes.filter(
  (route) => providerFlag === undefined || route.startsWith(`${providerFlag}/`),
);
// This run's id, in its trace names, so 2 runs on one database don't read
// each other's calls.
const RUN = randomUUID().slice(0, 8);
const JUDGING: TraceContext = {
  tenant: TENANTS.routes,
  name: `routes/${RUN}/chat/judge`,
};

const keyed = (route: Route) =>
  providers[modelOf(route).provider]().hasKey !== false;

// The judge's route: the chat's rows can't be scored without its key, while
// the other tasks still can.
const judgeRoute = routesFor("judge")[0];

// Why a task can't be measured on a route, if it can't.
function missing(task: EvalTask, route: Route): string | undefined {
  if (!keyed(route)) return "no key";
  if (task === "chat" && !keyed(judgeRoute)) return "no judge key";
  return undefined;
}

// What a route was measured at: each case's scores, one per run, and what
// its own calls cost.
type Measured = { scores: number[][]; bill: TraceSpend };

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];

// A model that counts its calls. A trace that can't be written is logged and
// the call goes on, so a bill read back from the traces could come up short:
// a route whose traces hold fewer calls than it made fails the run instead.
function counted(model: Model): { model: Model; made: () => number } {
  let made = 0;
  return {
    model: wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        wrapGenerate: ({ doGenerate }) => {
          made += 1;
          return doGenerate();
        },
        wrapStream: ({ doStream }) => {
          made += 1;
          return doStream();
        },
      },
    }),
    made: () => made,
  };
}

// The bill a context's traces hold, checked against the calls it made.
async function billOf(
  context: TraceContext,
  since: Date,
  made: number,
): Promise<TraceSpend> {
  const bill = await spend(context, since);
  if (bill.calls !== made) {
    throw new Error(
      `${context.name} made ${made} model calls, but the traces hold ${bill.calls}, so its cost would be short: a trace couldn't be written (see above).`,
    );
  }
  return bill;
}

// Each task's cases are read once, the first time a route needs them.
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

const livePrompt = once(() => liveVersion(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT));

// The judge task's first model alone, as pnpm eval judges.
const judgeModel = once(async () =>
  counted(modelFor("judge", { fallback: false })),
);

// Chrome and its page, launched the first time a document needs drawing,
// and closed at the end.
let chrome: Promise<Browser> | undefined;
let page: Promise<Page> | undefined;
const pageOf = () =>
  (page ??= (async () => {
    chrome ??= openBrowser().then(({ browser }) => browser);
    return (await chrome).newPage({ viewport: { width: 800, height: 600 } });
  })());

const suites: Record<EvalTask, () => Promise<Case[]>> = {
  chat: once(async () =>
    chatSuite({
      prompt: async () => (await livePrompt()).text,
      judge: async () => (await judgeModel()).model,
      judging: JUDGING,
    }),
  ),
  extract: once(() => extractSuite(pageOf)),
  triage: once(triageSuite),
};

// The chat's calls are traced with the prompt version they answered on.
async function contextOf(task: EvalTask, route: Route): Promise<TraceContext> {
  const context = {
    tenant: TENANTS.routes,
    name: `routes/${RUN}/${task}/${route}`,
  };
  return task === "chat"
    ? { ...context, prompt: (await livePrompt()).label }
    : context;
}

async function measure(
  task: EvalTask,
  route: Route,
  since: Date,
): Promise<Measured> {
  const { provider, id } = modelOf(route);
  const { model, made } = counted(aiModel(provider, id));
  const context = await contextOf(task, route);
  const cases = await suites[task]();
  const scores = await inPool(
    cases.flatMap((entry) =>
      Array.from(
        { length: runs },
        () => async () => (await entry.run(model, context)).score,
      ),
    ),
    CONCURRENCY,
  );
  return {
    scores: cases.map((_, index) =>
      scores.slice(index * runs, (index + 1) * runs),
    ),
    bill: await billOf(context, since, made()),
  };
}

// A route's row: its measurements, or why it has none.
function row(
  task: EvalTask,
  route: Route,
  measured: Measured | string,
): string {
  const model = modelOf(route).id;
  if (typeof measured === "string") {
    return `| ${task} | ${route} | ${model} | ${measured} | | | | |`;
  }
  const all = measured.scores.flat();
  const noise = runNoise(measured.scores);
  const { calls, dollars, p95 } = measured.bill;
  return `| ${task} | ${route} | ${model} | ${stats(all).mean.toFixed(2)} | ${noise === null ? "—" : `±${noise.toFixed(2)}`} | ${formatDollars(dollars / all.length)} | ${formatMs(p95)} | ${calls} |`;
}

async function main() {
  const measuring = tasks.some((task) =>
    chosen.some((route) => !missing(task, route)),
  );
  const judging =
    tasks.includes("chat") && chosen.some((route) => !missing("chat", route));
  // Read on the database's clock, which dates the traces it reads back.
  const since = measuring ? await traceClock() : new Date();
  // What the table rests on, then a blank line before it.
  const header: string[] = [];
  if (measuring) {
    header.push(
      `Run ${RUN}: its calls are traced under ${TENANTS.routes}, as routes/${RUN}/<task>/<route>.`,
    );
  }
  if (tasks.includes("chat") && chosen.some(keyed) && !keyed(judgeRoute)) {
    header.push(
      `The judge runs on ${judgeRoute}, which has no key, so the chat's rows read "no judge key".`,
    );
  }
  if (judging) {
    const prompt = await livePrompt();
    const judgeId = (await judgeModel()).model.modelId;
    header.push(`The chat answers on ${prompt.label}, judged by ${judgeId}.`);
    const own = chosen.find(
      (route) => keyed(route) && modelOf(route).id === judgeId,
    );
    if (own) {
      header.push(
        `On ${own}, the judge grades its own answers: read that row with care, or run again with ROUTES=judge=<another route>.`,
      );
    }
  }
  if (header.length > 0) console.log(`${header.join("\n")}\n`);

  console.log(
    "| Task | Route | Model | Score | Noise | Per case | p95 | Calls |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
  let answering = 0;
  for (const task of tasks) {
    for (const route of chosen) {
      const measured =
        missing(task, route) ?? (await measure(task, route, since));
      if (typeof measured !== "string") answering += measured.bill.dollars;
      console.log(row(task, route, measured));
    }
  }

  if (measuring) {
    console.log(
      `\nScore: the mean over every case and run. Noise: how far a case's score moves between its runs, the spread of its runs pooled over the cases${runs === 1 ? ", which needs --runs 2 or more" : ""}. Per case: the route's own calls${judging ? ", the judge's left out" : ""}.`,
    );
    if (judging) {
      const judged = (await billOf(JUDGING, since, (await judgeModel()).made()))
        .dollars;
      console.log(
        `The run cost ${formatDollars(answering + judged)}: ${formatDollars(answering)} on the routes and ${formatDollars(judged)} judging.`,
      );
    } else {
      console.log(`The run cost ${formatDollars(answering)}.`);
    }
  }
}

// A failure sets the exit code rather than exiting, so the database closes
// after the calls still running are traced.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await chrome?.then(
      (browser) => browser.close(),
      () => undefined,
    );
    await closeDatabase();
  });
