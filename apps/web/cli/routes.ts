import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { LanguageModel } from "ai";
import { chromium } from "playwright-core";
import { closeDatabase } from "../src/lib/db";
import {
  answer,
  goldenSet,
  inPool,
  intakeSet,
  judge,
  runNoise,
  stats,
  triageScore,
} from "../src/lib/eval";
import {
  extractionScore,
  labeledDocuments,
  render,
  scoreDocument,
} from "../src/lib/eval-documents";
import { triage } from "../src/lib/intake";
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
import {
  spend,
  traceClock,
  type TraceContext,
  withTrace,
} from "../src/lib/tracing";

// `pnpm routes [--task chat|extract|triage] [--provider name] [--runs n]`:
// runs the evals of the 3 tasks that have one on both sizes of each
// provider, and prints one Markdown table of score, noise, cost per case, p95
// and calls, so the routes table in src/lib/routing.ts rests on
// measurements. The chat answers the golden set (content/eval/golden.json)
// on the live prompt version, judged by the judge task's first model;
// extraction reads the 18 labeled documents (content/eval/documents), which
// Chrome renders; triage reads the 12 messages in content/eval/intake.json.
// Each case runs --runs times (2 by default), and the noise is how far a
// case's score moves between its runs (runNoise). Each route's calls run under the routes tenant, named
// routes/<task>/<route>, and the judge's under routes/chat/judge, so its calls
// aren't on the bill of the model it judges; the cost, p95 and calls come
// back from the traces. A provider with no key reads "no key"; any other
// failure fails the run.

const EVAL_TASKS = ["chat", "extract", "triage"] as const;
type EvalTask = (typeof EVAL_TASKS)[number];

const GOLDEN = join(import.meta.dirname, "../content/eval/golden.json");
const INTAKE = join(import.meta.dirname, "../content/eval/intake.json");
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

// A case's run: what it scores, from 0 to 1.
type Run = () => Promise<number>;

// The runs of a task on one model, as it would be called in each case.
type Runs = (model: LanguageModel, context: TraceContext) => Promise<Run[]>;

// Each task's cases are read once, the first time a route needs them.
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

const golden = once(async () => ({
  cases: goldenSet.parse(JSON.parse(await readFile(GOLDEN, "utf8"))),
  prompt: await liveVersion(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT),
  // The judge task's first model alone, as pnpm eval judges.
  judge: modelFor("judge", { fallback: false }),
}));

const documents = once(async () => {
  const labeled = await labeledDocuments();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 800, height: 600 },
    });
    const rendered = [];
    for (const document of labeled) {
      rendered.push({ document, ...(await render(document, page)) });
    }
    return rendered;
  } finally {
    await browser.close();
  }
});

const intake = once(async () =>
  intakeSet.parse(JSON.parse(await readFile(INTAKE, "utf8"))),
);

const runsOf: Record<EvalTask, Runs> = {
  async chat(model, context) {
    const { cases, prompt, judge: judgeModel } = await golden();
    return cases.map((goldenCase) => async () => {
      const reply = await withTrace(context, () =>
        answer(goldenCase, prompt.text, model),
      );
      const verdict = await withTrace(
        { tenant: TENANTS.routes, name: "routes/chat/judge" },
        () => judge(goldenCase, reply, judgeModel),
      );
      return verdict.score;
    });
  },
  async extract(model, context) {
    return (await documents()).map(({ document, source }) => async () => {
      const result = await withTrace(context, () =>
        scoreDocument(document, source, model),
      );
      return extractionScore(document, result);
    });
  },
  async triage(model, context) {
    return (await intake()).map((intakeCase) => async () => {
      const triaged = await withTrace(context, () =>
        triage(intakeCase.message, model),
      );
      return triageScore(intakeCase, triaged);
    });
  },
};

// The chat's calls are traced with the prompt version they answered on.
async function contextOf(task: EvalTask, route: Route): Promise<TraceContext> {
  const context = { tenant: TENANTS.routes, name: `routes/${task}/${route}` };
  return task === "chat"
    ? { ...context, prompt: (await golden()).prompt.label }
    : context;
}

async function measure(
  task: EvalTask,
  route: Route,
  since: Date,
): Promise<Measured> {
  const { provider, id } = modelOf(route);
  const model = aiModel(provider, id);
  const context = await contextOf(task, route);
  const cases = await runsOf[task](model, context);
  const scores = await inPool(
    cases.flatMap((run) => Array.from({ length: runs }, () => run)),
    CONCURRENCY,
  );
  return {
    scores: cases.map((_, index) =>
      scores.slice(index * runs, (index + 1) * runs),
    ),
    bill: await spend(context, since),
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
  // Read on the database's clock, which dates the traces it reads back.
  const since = measuring ? await traceClock() : new Date();
  if (tasks.includes("chat") && chosen.some(keyed) && !keyed(judgeRoute)) {
    console.log(
      `The judge runs on ${judgeRoute}, which has no key, so the chat's rows read "no judge key".\n`,
    );
  }
  if (
    tasks.includes("chat") &&
    chosen.some((route) => !missing("chat", route))
  ) {
    const { judge: judgeModel, prompt } = await golden();
    const judgeId =
      typeof judgeModel === "string" ? judgeModel : judgeModel.modelId;
    console.log(`The chat answers on ${prompt.label}, judged by ${judgeId}.`);
    const own = chosen.find(
      (route) => keyed(route) && modelOf(route).id === judgeId,
    );
    if (own) {
      console.log(
        `On ${own}, the judge grades its own answers: read that row with care, or run again with ROUTES=judge=<another route>.`,
      );
    }
    console.log("");
  }

  console.log(
    "| Task | Route | Model | Score | Noise | Per case | p95 | Calls |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const task of tasks) {
    for (const route of chosen) {
      console.log(
        row(
          task,
          route,
          missing(task, route) ?? (await measure(task, route, since)),
        ),
      );
    }
  }

  if (measuring) {
    const contexts = await Promise.all(
      tasks.flatMap((task) =>
        chosen
          .filter((route) => !missing(task, route))
          .map((route) => contextOf(task, route)),
      ),
    );
    const answering = (
      await Promise.all(contexts.map((context) => spend(context, since)))
    ).reduce((sum, bill) => sum + bill.dollars, 0);
    console.log(
      `\nScore: the mean over every case and run. Noise: how far a case's score moves between its runs, the spread of its runs pooled over the cases${runs === 1 ? ", which needs --runs 2 or more" : ""}. Per case: the route's own calls${tasks.includes("chat") && keyed(judgeRoute) ? ", the judge's left out" : ""}.`,
    );
    if (tasks.includes("chat") && keyed(judgeRoute)) {
      const judging = (
        await spend(
          { tenant: TENANTS.routes, name: "routes/chat/judge" },
          since,
        )
      ).dollars;
      console.log(
        `The run cost ${formatDollars(answering + judging)}: ${formatDollars(answering)} on the routes and ${formatDollars(judging)} judging.`,
      );
    } else {
      console.log(`The run cost ${formatDollars(answering)}.`);
    }
  }
}

main()
  .catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  )
  .finally(() => closeDatabase());
