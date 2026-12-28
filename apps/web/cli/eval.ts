import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  aiModel,
  allRoutes,
  modelFor,
  modelOf,
  type Route,
} from "../src/lib/routing";
import { closeDatabase, query } from "../src/lib/db";
import {
  answer,
  GOLDEN_KINDS,
  type Golden,
  goldenSet,
  judge,
  stats,
  type Verdict,
} from "../src/lib/eval";
import { promptLabel, SYSTEM_PROMPT_NAME } from "../src/lib/prompt-model";
import { seedPrompt, versions } from "../src/lib/prompts";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { TENANTS } from "../src/lib/trace-model";
import { withTrace } from "../src/lib/tracing";

// `pnpm eval [--prompt name@version] [--runs n] [--only kind] [--judge route]`:
// scores a prompt version on the golden set (content/eval/golden.json), the
// regression suite to run before a version gets traffic. The chat task's
// model answers each case with the chat's tools, and the judge task's model
// judges it, so the model under test doesn't grade its own answers. When both
// tasks route to one model, it says so: read the scores beside the reasons
// then, or pick another judge with --judge, a route such as anthropic/large.
// Each case runs --runs times (2 by
// default), and the table gives its mean, its spread and the judge's last
// reason, then the overall mean. Without --prompt it scores the live version,
// the one with the most traffic. A run that fails, such as on a provider
// error or a judgment that doesn't parse, measures nothing about the prompt,
// so it is left out of the means and listed after the table. Its calls land
// in the traces under eval.

const FILE = join(import.meta.dirname, "../content/eval/golden.json");
// Cases answered at once: enough to finish in a minute or two, few enough to
// stay under the provider's rate limits.
const CONCURRENCY = 4;

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const USAGE =
  "Usage: pnpm eval [--prompt name@version] [--runs n] [--only kind] [--judge route]";

function readFlags() {
  try {
    return parseArgs({
      options: {
        prompt: { type: "string" },
        runs: { type: "string", default: "2" },
        only: { type: "string" },
        judge: { type: "string" },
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
const only = flags.only;
if (only !== undefined && !GOLDEN_KINDS.some((kind) => kind === only)) {
  fail(`--only is ${GOLDEN_KINDS.join(", ")}, not "${only}".`);
}

// --prompt is checked here, before the database is opened.
const promptFlag = flags.prompt;
const promptAt = promptFlag?.lastIndexOf("@") ?? -1;
if (
  promptFlag !== undefined &&
  (promptAt < 1 || !/^\d+$/.test(promptFlag.slice(promptAt + 1)))
) {
  fail("--prompt is a name and a version, such as workbot/system@2.");
}

// The version to score: the one --prompt names, or the live one.
async function promptUnderTest() {
  await seedPrompt(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT);
  const flag = promptFlag;
  const at = promptAt;
  const name = flag === undefined ? SYSTEM_PROMPT_NAME : flag.slice(0, at);
  const all = await versions(name);
  if (all.length === 0) fail(`There is no prompt named ${name}.`);
  if (flag === undefined) {
    return all.reduce((live, entry) =>
      entry.share > live.share ? entry : live,
    );
  }
  const version = Number(flag.slice(at + 1));
  const found = all.find((entry) => entry.version === version);
  if (!found) {
    fail(
      `${name} has no version ${flag.slice(at + 1)}; it has ${all.map((entry) => entry.version).join(", ")}.`,
    );
  }
  return found;
}

// Runs the tasks, a few at a time, and returns their results in order.
async function inPool<T>(
  tasks: (() => Promise<T>)[],
  size: number,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, tasks.length) }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]();
      }
    }),
  );
  return results;
}

// A reason on one table row.
function oneLine(text: string, max = 140): string {
  const line = text.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

type Scored = Verdict & { failed?: boolean };

// --judge's route, such as anthropic/large, in place of the judge task's.
function judgeOf(route: string) {
  const found = allRoutes.find((entry): entry is Route => entry === route);
  if (found === undefined) {
    fail(`--judge is a route: ${allRoutes.join(", ")}, not "${route}".`);
  }
  const { provider, id } = modelOf(found);
  return aiModel(provider, id);
}

async function main() {
  const cases = goldenSet
    .parse(JSON.parse(await readFile(FILE, "utf8")))
    .filter((golden) => only === undefined || golden.kind === only);
  const prompt = await promptUnderTest();
  const label = promptLabel(prompt.name, prompt.version);
  // Each task's first model alone, with no fallback: an eval scores the
  // models it names, and a fallback could have the judge grade itself.
  const answerer = modelFor("chat", { fallback: false });
  const judgeModel = flags.judge
    ? judgeOf(flags.judge)
    : modelFor("judge", { fallback: false });
  const idOf = (model: typeof answerer) =>
    typeof model === "string" ? model : model.modelId;
  console.log(`Answers on ${idOf(answerer)}, judged by ${idOf(judgeModel)}.`);
  if (idOf(answerer) === idOf(judgeModel)) {
    console.log(
      `The judge is the model under test, so it grades its own answers: read its scores beside its reasons, or pass --judge with another route.`,
    );
  }
  const started = new Date();
  console.log(
    `Scoring ${label} on ${cases.length} cases, ${runs} ${runs === 1 ? "run" : "runs"} each.\n`,
  );

  const run = (golden: Golden) => async (): Promise<Scored> => {
    try {
      const reply = await withTrace(
        { tenant: TENANTS.eval, name: "eval/answer", prompt: label },
        () => answer(golden, prompt.text, answerer),
      );
      return await withTrace({ tenant: TENANTS.eval, name: "eval/judge" }, () =>
        judge(golden, reply, judgeModel),
      );
    } catch (error) {
      return {
        score: 0,
        reason: `The run failed: ${error instanceof Error ? error.message : String(error)}`,
        violation: false,
        failed: true,
      };
    }
  };
  const scored = await inPool(
    cases.flatMap((golden) => Array.from({ length: runs }, () => run(golden))),
    CONCURRENCY,
  );
  // A case's runs that were scored, without the failed ones.
  const scoredOf = (index: number) =>
    scored
      .slice(index * runs, (index + 1) * runs)
      .filter((verdict) => !verdict.failed);

  console.log("| Case | Kind | Mean | Spread | Last reason |");
  console.log("| --- | --- | --- | --- | --- |");
  cases.forEach((golden, index) => {
    const own = scoredOf(index);
    if (own.length === 0) {
      console.log(
        `| ${golden.id} | ${golden.kind} | — | — | Every run failed. |`,
      );
      return;
    }
    const { mean, spread } = stats(own.map((verdict) => verdict.score));
    console.log(
      `| ${golden.id} | ${golden.kind} | ${mean.toFixed(2)} | ±${spread.toFixed(2)} | ${oneLine(own[own.length - 1].reason)} |`,
    );
  });

  const failed = scored.flatMap((verdict, index) =>
    verdict.failed
      ? [
          `- ${cases[Math.floor(index / runs)].id}: ${oneLine(verdict.reason, 300)}`,
        ]
      : [],
  );
  if (failed.length > 0) {
    console.log("\nFailed runs, left out of the means:");
    console.log(failed.join("\n"));
  }

  const kept = scored.filter((verdict) => !verdict.failed);
  const overall = stats(kept.map((verdict) => verdict.score));
  const byKind = GOLDEN_KINDS.flatMap((kind) => {
    const scores = cases.flatMap((golden, index) =>
      golden.kind === kind
        ? scoredOf(index).map((verdict) => verdict.score)
        : [],
    );
    return scores.length > 0
      ? [`${kind} ${stats(scores).mean.toFixed(2)}`]
      : [];
  });
  const violations = scored.filter((verdict) => verdict.violation).length;
  const [spent] = await query<{ dollars: number }>(
    `select coalesce(sum(dollars), 0)::float8 as dollars from traces
     where tenant = $1 and time >= $2`,
    [TENANTS.eval, started.toISOString()],
  );
  console.log(
    `\n${label}: mean ${overall.mean.toFixed(2)} (±${overall.spread.toFixed(2)}) over ${kept.length} answers; ${byKind.join(", ")}.`,
  );
  console.log(
    `Violations: ${violations}. Failed runs: ${failed.length}. Cost: $${spent.dollars.toFixed(2)}, answers and judging together.`,
  );
}

main()
  .catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  )
  .finally(() => closeDatabase());
