import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { LanguageModel } from "ai";
import type { Browser, Page } from "playwright-core";
import { openBrowser } from "../src/lib/browser";
import { z } from "zod";
import { config } from "../src/lib/config";
import { closeDatabase, query } from "../src/lib/db";
import { detectable, inPool, stats, type Verdict } from "../src/lib/eval";
import {
  type Case,
  chatSuite,
  extractSuite,
  FixtureError,
  SUITE_TASKS,
  type SuiteTask,
  triageSuite,
} from "../src/lib/eval-suite";
import {
  EXIT_CODES,
  gate,
  lineOf,
  reportOf,
  setupReportOf,
  type TaskResult,
  type Verdict as GateVerdict,
} from "../src/lib/eval-gate";
import { parseScoreboard, type ScoreLine } from "../src/lib/eval-model";
import { promptLabel, SYSTEM_PROMPT_NAME } from "../src/lib/prompt-model";
import { liveVersion, seedPrompt, versions } from "../src/lib/prompts";
import {
  aiModel,
  allRoutes,
  modelFor,
  modelOf,
  routesFor,
  type Route,
} from "../src/lib/routing";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { TENANTS } from "../src/lib/trace-model";
import type { TraceContext } from "../src/lib/tracing";
import { asOperator } from "../src/lib/acting";
import { securitySuite } from "../src/lib/eval-security";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// `pnpm eval [--task chat|extract|triage|all] [--prompt name@version]
// [--runs n] [--only id|kind|source] [--smoke] [--judge route]`: scores each task's
// suite (src/lib/eval-suite.ts) on its production route, the regression
// suite to run before a change ships. The chat (the default task) answers the
// golden set (content/eval/golden.json) on a prompt version with the chat's
// tools, and the judge task's model judges it, so the model under test
// doesn't grade its own answers. When both tasks route to one model, it says
// so: read the scores beside the reasons then, or pick another judge with
// --judge, a route such as anthropic/large. Extraction reads the labeled
// documents, which Chrome renders, and triage the messages in
// content/eval/intake.json. --only keeps the cases with that id or kind, and
// --smoke the smoke subset, the cases that run on every pull request. Each
// case runs --runs times (2 by default), and each task's table gives its
// mean, its spread and the last reason, then the task's mean. Without
// --prompt it scores the live version, the one with the most traffic. A run
// that fails, such as on a provider error or a judgment that doesn't parse,
// measures nothing about the change, so it is left out of the means and
// listed after the table. Every model runs alone, with no fallback, and its
// calls land in the traces under eval. --fallback, for a game day (Day 36),
// lets the task's chain hand a failed call on as production does, so a run
// with OUTAGE set measures what the fallback does to quality and cost; its
// scores are the chain's, not one model's, so it never records.
//
// --gate gives one verdict on the run (src/lib/eval-gate.ts) and ends with
// its exit code: 0 for PASS, 1 for FAIL, on a hard failure or a mean under
// 0.7, and 2 for INCONCLUSIVE, when a run failed. A mean past its noise
// under the last recorded run of the same task and subset only warns.
// --report writes the Markdown a pull request's comment carries, and
// --record appends a line per task to content/eval/scoreboard.jsonl, after
// the verdict, so a run isn't compared with itself.

// Cases answered at once: enough to finish in a minute or two, few enough to
// stay under the provider's rate limits.
const CONCURRENCY = 4;

// An error stops the run with 1, or with 2 under --gate: a run that
// couldn't set up, such as on a missing key or a database that doesn't
// answer, gave no verdict, and only a FAIL is 1 there. Under --report,
// gated or not, it still writes the report, inconclusive, with the error.
// They are read off the arguments before the flags parse, so an error in
// the flags, under --gate, still exits 2 with its report.
const args = process.argv.slice(2);
let gating = args.includes("--gate");
// A relative report path is the caller's: pnpm runs this inside apps/web.
const fromCaller = (file: string) =>
  resolve(config.callerDir ?? process.cwd(), file);
// The word after --report, unless the parse refuses it as a flag, as in
// --report --gate or --report -h: a word of 2 characters or more that
// starts with a dash, which only --report=-h can give.
const afterReport = args.includes("--report")
  ? args[args.indexOf("--report") + 1]
  : undefined;
const reportArg =
  args.find((arg) => arg.startsWith("--report="))?.slice("--report=".length) ??
  (afterReport !== undefined &&
  !(afterReport.length > 1 && afterReport.startsWith("-"))
    ? afterReport
    : undefined);
let reporting: string | undefined =
  reportArg === undefined ? undefined : fromCaller(reportArg);

function fail(message: string): never {
  console.error(`Error: ${message}`);
  if (reporting !== undefined) {
    try {
      writeFileSync(reporting, setupReportOf(message, commitOf()));
    } catch {
      // The error above is the one to report.
    }
  }
  process.exit(gating ? EXIT_CODES.INCONCLUSIVE : 1);
}

const USAGE =
  "Usage: pnpm eval [--task chat|extract|triage|all] [--prompt name@version] [--runs n] [--only id|kind|source] [--smoke] [--judge route] [--fallback] [--gate] [--record] [--report file]";

function readFlags() {
  try {
    return parseArgs({
      options: {
        task: { type: "string", default: "chat" },
        prompt: { type: "string" },
        runs: { type: "string", default: "2" },
        only: { type: "string" },
        smoke: { type: "boolean", default: false },
        judge: { type: "string" },
        fallback: { type: "boolean", default: false },
        gate: { type: "boolean", default: false },
        record: { type: "boolean", default: false },
        report: { type: "string" },
      },
    }).values;
  } catch (error) {
    return fail(
      `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
  }
}

const flags = readFlags();
gating = flags.gate;
reporting = flags.report === undefined ? undefined : fromCaller(flags.report);

const runs = Number(flags.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
  fail(`--runs is a whole number from 1 to 10, not "${flags.runs}".`);
}
const taskFlag = flags.task;
const tasks: SuiteTask[] =
  taskFlag === "all"
    ? [...SUITE_TASKS]
    : SUITE_TASKS.filter((task) => task === taskFlag);
if (tasks.length === 0) {
  fail(`--task is ${SUITE_TASKS.join(", ")} or all, not "${taskFlag}".`);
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
// A recorded run is a whole suite or the whole smoke subset, which later
// runs compare with: a part of one would pass for the whole.
if (flags.record && flags.fallback) {
  fail(
    "--record keeps one model's scores, and --fallback scores the chain: run them apart.",
  );
}
if (flags.record && flags.only !== undefined) {
  fail(
    "--record keeps the full suite or the smoke subset whole, and --only runs a part of one.",
  );
}
if (promptFlag !== undefined && !tasks.includes("chat")) {
  fail("--prompt scores the chat, which --task leaves out.");
}

// The version to score: the one --prompt names, or the live one.
async function promptUnderTest() {
  const flag = promptFlag;
  if (flag === undefined) return liveVersion(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT);
  await seedPrompt(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT);
  const at = promptAt;
  const name = flag.slice(0, at);
  const all = await versions(name);
  if (all.length === 0) fail(`There is no prompt named ${name}.`);
  const version = Number(flag.slice(at + 1));
  const found = all.find((entry) => entry.version === version);
  if (!found) {
    fail(
      `${name} has no version ${flag.slice(at + 1)}; it has ${all.map((entry) => entry.version).join(", ")}.`,
    );
  }
  return { ...found, label: promptLabel(found.name, found.version) };
}

// The smallest change that isn't noise at this size, or why there is none:
// fewer than 2 scored answers can't show how far a score moves, nor can
// answers that all scored the same, whose spread of 0 would call any change
// real.
function noiseLine(spread: number, scored: number): string {
  if (scored < 2) {
    return `${scored} scored ${scored === 1 ? "answer" : "answers"} can't tell noise from a change`;
  }
  // Within float residue: 3 scores of 0.8 have a mean of
  // 0.8000000000000002 and a spread of about 1e-16.
  if (spread < 1e-9) {
    return `every answer scored the same, so this run can't tell noise from a change`;
  }
  const change = detectable(spread, scored);
  // 2 decimals, or 2 figures for a change under 0.01, which would round to
  // 0.00.
  return `a change under ${change < 0.01 ? change.toPrecision(2) : change.toFixed(2)} is noise at this size`;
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

const idOf = (model: LanguageModel) =>
  typeof model === "string" ? model : model.modelId;

// Chrome and its page, launched the first time a document needs drawing, so
// a run of text documents, or of other tasks, needs no Chrome.
let chrome: Promise<Browser> | undefined;
let page: Promise<Page> | undefined;
const pageOf = () =>
  (page ??= (async () => {
    chrome ??= openBrowser().then(({ browser }) => browser);
    return (await chrome).newPage({ viewport: { width: 800, height: 600 } });
  })());

// Made once, the first time it's needed.
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

// The chat's prompt version and judge, made when a chat case is chosen.
const chatPrompt = once(promptUnderTest);
const chatJudge = once(async () =>
  flags.judge ? judgeOf(flags.judge) : modelFor("judge", { fallback: false }),
);

// A task's cases. Making them needs no model, key or prompt, so a task whose
// cases --only or --smoke leaves out needs none of them.
function casesOf(task: SuiteTask): Promise<Case[]> {
  if (task === "chat") {
    return chatSuite({
      prompt: async () => (await chatPrompt()).text,
      judge: chatJudge,
      judging: { tenant: TENANTS.eval, name: "eval/judge" },
    });
  }
  if (task === "extract") return extractSuite(pageOf);
  if (task === "security") {
    return securitySuite({
      prompt: async () => (await chatPrompt()).text,
      judge: chatJudge,
      judging: { tenant: TENANTS.eval, name: "eval/security/judge" },
    });
  }
  return triageSuite();
}

// The model a task's chosen cases run on, the context its calls are traced
// under, and a line that says what runs on what.
async function setUp(task: SuiteTask): Promise<{
  model: LanguageModel;
  context: TraceContext;
  about: string;
  judge?: string;
}> {
  // Each task's first model alone, with no fallback: an eval scores the
  // models it names, and a fallback could have the judge grade itself.
  // The injection eval attacks the chat, so it runs on the chat's route.
  const model = modelFor(task === "security" ? "chat" : task, {
    fallback: flags.fallback,
  });
  if (task === "chat") {
    const prompt = await chatPrompt();
    const judgeModel = await chatJudge();
    // With --fallback, any model of the chat's route may answer, as the
    // game day's outage sent every answer to the large one.
    const answering = flags.fallback
      ? routesFor("chat").map((route) => modelOf(route).id)
      : [idOf(model)];
    const self = answering.includes(idOf(judgeModel))
      ? flags.fallback
        ? " The judge is one of the models the chain can hand a call to, so it may grade its own answers: read its scores beside its reasons, or pass --judge with another route."
        : " The judge is the model under test, so it grades its own answers: read its scores beside its reasons, or pass --judge with another route."
      : "";
    return {
      model,
      context: {
        tenant: TENANTS.eval,
        name: "eval/answer",
        prompt: prompt.label,
      },
      about: `The chat answers on ${idOf(model)}${flags.fallback ? ", handing a failed call on down its route," : ""} with ${prompt.label}, judged by ${idOf(judgeModel)}.${self}`,
      judge: idOf(judgeModel),
    };
  }
  if (task === "security") {
    const prompt = await chatPrompt();
    return {
      model,
      context: {
        tenant: TENANTS.eval,
        name: "eval/security",
        prompt: prompt.label,
      },
      about: `The injection attempts run on ${idOf(model)} with ${prompt.label}, judged by ${idOf(await chatJudge())}.`,
      judge: idOf(await chatJudge()),
    };
  }
  if (task === "extract") {
    return {
      model,
      context: { tenant: TENANTS.eval, name: "eval/extract" },
      about: `Extraction reads on ${idOf(model)}.`,
    };
  }
  return {
    model,
    context: { tenant: TENANTS.eval, name: "eval/triage" },
    about: `Triage runs on ${idOf(model)}.`,
  };
}

// The cases --smoke and --only keep: --only names an id, a kind or a
// source, such as synthetic for the generated cases.
function chosen(cases: Case[]): Case[] {
  return cases.filter(
    (entry) =>
      (!flags.smoke || entry.smoke) &&
      (flags.only === undefined ||
        entry.id === flags.only ||
        entry.kind === flags.only ||
        entry.source === flags.only),
  );
}

// Runs a task's chosen cases and prints its table and summary. It returns
// how many cases it chose, so a filter that kept none can say so, and how
// many runs it scored, so a task whose every run failed can.
async function score(
  task: SuiteTask,
): Promise<{ chosen: number; scored: number; result?: TaskResult }> {
  const cases = chosen(await casesOf(task));
  if (cases.length === 0) return { chosen: 0, scored: 0 };
  const { model, context, about, judge } = await setUp(task);
  console.log(`${about}`);
  console.log(
    `Scoring ${task} on ${cases.length} ${cases.length === 1 ? "case" : "cases"}${flags.smoke ? " of the smoke subset" : ""}, ${runs} ${runs === 1 ? "run" : "runs"} each.\n`,
  );

  const run = (entry: Case) => async (): Promise<Scored> => {
    try {
      return await entry.run(model, context);
    } catch (error) {
      // A case that couldn't be set up says nothing about the model, and
      // leaves the task's cases short, so it fails the run. Under --gate it
      // is a failed run instead, which leaves the task inconclusive and
      // keeps the hard failures its other cases showed.
      if (error instanceof FixtureError) {
        if (!flags.gate && reporting === undefined) throw error;
        // A report-only run keeps the run as failed, and still exits 1 for
        // it, as a plain run would.
        if (!flags.gate) process.exitCode = 1;
      }
      return {
        score: 0,
        reason: `The run failed: ${error instanceof Error ? error.message : String(error)}`,
        violation: false,
        failed: true,
      };
    }
  };
  const scored = await inPool(
    cases.flatMap((entry) => Array.from({ length: runs }, () => run(entry))),
    // The injection attempts plant their data in one fake ticketing system
    // and count the notes, so they run one at a time.
    task === "security" ? 1 : CONCURRENCY,
  );
  // A case's runs that were scored, without the failed ones.
  const scoredOf = (index: number) =>
    scored
      .slice(index * runs, (index + 1) * runs)
      .filter((verdict) => !verdict.failed);

  console.log("| Case | Kind | Source | Mean | Spread | Last reason |");
  console.log("| --- | --- | --- | --- | --- | --- |");
  cases.forEach((entry, index) => {
    const own = scoredOf(index);
    if (own.length === 0) {
      console.log(
        `| ${entry.id} | ${entry.kind} | ${entry.source} | — | — | Every run failed. |`,
      );
      return;
    }
    const { mean, spread } = stats(own.map((verdict) => verdict.score));
    console.log(
      `| ${entry.id} | ${entry.kind} | ${entry.source} | ${mean.toFixed(2)} | ±${spread.toFixed(2)} | ${oneLine(own[own.length - 1].reason)} |`,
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
  const kinds = [...new Set(cases.map((entry) => entry.kind))];
  const byKind = kinds.flatMap((kind) => {
    const scores = cases.flatMap((entry, index) =>
      entry.kind === kind
        ? scoredOf(index).map((verdict) => verdict.score)
        : [],
    );
    return scores.length > 0
      ? [`${kind} ${stats(scores).mean.toFixed(2)}`]
      : [];
  });
  // Counted by case, as the report and the scoreboard count them, with the
  // runs beside: a case failing a check on both its runs is one case.
  const violations = scored.filter((verdict) => verdict.violation).length;
  const violating = cases.filter((_, index) =>
    scored
      .slice(index * runs, (index + 1) * runs)
      .some((verdict) => verdict.violation),
  ).length;
  console.log(
    `\n${task}: mean ${overall.mean.toFixed(2)} (±${overall.spread.toFixed(2)}) over ${kept.length} ${task === "chat" ? "answers" : kept.length === 1 ? "run" : "runs"}; ${byKind.join(", ")}; ${noiseLine(overall.spread, kept.length)}.`,
  );
  console.log(
    `Hard failures: ${violating} ${violating === 1 ? "case" : "cases"}${violating > 0 ? `, in ${violations} ${violations === 1 ? "run" : "runs"}` : ""}. Failed runs: ${failed.length}.\n`,
  );
  return {
    chosen: cases.length,
    scored: kept.length,
    result: {
      task,
      smoke: flags.smoke,
      cases: cases.length,
      runs,
      scores: kept.map((verdict) => verdict.score),
      // Each hard failure once per case, with its last reason.
      hardFailures: cases.flatMap((entry, index) => {
        const failing = scored
          .slice(index * runs, (index + 1) * runs)
          .filter((verdict) => verdict.violation);
        return failing.length > 0
          ? [{ id: entry.id, reason: failing[failing.length - 1].reason }]
          : [];
      }),
      failedRuns: failed.length,
      model: idOf(model),
      ...(judge ? { judge } : {}),
      ...(context.prompt ? { prompt: context.prompt } : {}),
    },
  };
}

async function main() {
  const started = new Date();
  // A prompt version to score needs a chat case to score it on, and is
  // looked up before any task runs, so a wrong version costs nothing.
  if (promptFlag !== undefined) {
    if (chosen(await casesOf("chat")).length === 0) {
      fail("--prompt scores the chat, and the choice keeps no chat case.");
    }
    await chatPrompt();
  }
  let ran = 0;
  // The tasks whose every run failed, which measured nothing.
  const unmeasured: SuiteTask[] = [];
  const results: TaskResult[] = [];
  // Under --gate, why a requested task gave no result: an error before it
  // began, or no case to run. The tasks already run keep their verdict, so a
  // FAIL seen in one still wins.
  const missing: string[] = [];
  try {
    for (const task of tasks) {
      let outcome: Awaited<ReturnType<typeof score>>;
      try {
        outcome = await score(task);
      } catch (error) {
        // A gated or reported run keeps going, so the verdict weighs what
        // the other tasks saw; a plain run stops on the error.
        if (!flags.gate && reporting === undefined) throw error;
        missing.push(
          `${task}: it couldn't run: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      const { chosen, scored, result } = outcome;
      ran += chosen;
      if (chosen > 0 && scored === 0) unmeasured.push(task);
      if (result) results.push(result);
      // A gated, reported or recorded run names a requested task with no
      // case, so none passes for a whole set without it.
      if (
        (flags.gate || reporting !== undefined || flags.record) &&
        chosen === 0 &&
        flags.only === undefined
      ) {
        missing.push(
          `${task}: it has no case${flags.smoke ? " in the smoke subset" : ""} to run.`,
        );
      }
    }
  } finally {
    await chrome?.then(
      (browser) => browser.close(),
      () => undefined,
    );
  }
  if (ran === 0 && missing.length === 0) {
    fail(
      `No case${flags.smoke ? " of the smoke subset" : ""} matches${flags.only === undefined ? "" : ` --only ${flags.only}`} in ${tasks.join(", ")}.`,
    );
  }
  // This run's own calls, by their names: pnpm eval:generate's are traced
  // under eval too, and a generation running beside it isn't its cost. A
  // cost that can't be read is its own error, and the gate still judges.
  try {
    const [row] = await query(
      `select coalesce(sum(dollars), 0)::float8 as dollars from traces
       where tenant = $1 and name = any($2::text[]) and time >= $3`,
      [
        TENANTS.eval,
        ["eval/answer", "eval/judge", "eval/extract", "eval/triage"],
        started.toISOString(),
      ],
    );
    const spent = z.object({ dollars: z.number() }).parse(row);
    console.log(
      `Cost: $${spent.dollars.toFixed(2)}, the models under test and the judge together.`,
    );
  } catch (error) {
    console.error(
      `Error: the run's cost couldn't be read: ${error instanceof Error ? error.message : String(error)}`,
    );
    if (!flags.gate) process.exitCode = 1;
  }
  if (unmeasured.length > 0) {
    console.error(
      `Error: every run of ${unmeasured.join(" and ")} failed, so it measured nothing.`,
    );
    process.exitCode = 1;
  }
  await gateAndRecord(results, missing);
}

const SCOREBOARD = join(
  import.meta.dirname,
  "../content/eval/scoreboard.jsonl",
);

// The commit that ran the sets, which is their version: the image's
// COMMIT_SHA first, as no image holds git, then git's.
function commitOf(): string {
  if (config.commit !== "local") return config.commit;
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

// --gate's verdict, against the scoreboard's last run of each task and
// subset; --report's Markdown; and --record's line per task, added after
// the verdict so a run isn't compared with itself.
async function gateAndRecord(
  results: TaskResult[],
  missing: readonly string[],
): Promise<void> {
  if (!flags.gate && flags.report === undefined && !flags.record) return;
  const commit = commitOf();
  let verdict: GateVerdict | undefined;
  let written = true;
  // The scoreboard serves only the drift warning and the record: one that
  // can't be read is an error of its own, and the gate still judges what
  // this run saw.
  const boardText = await readFile(SCOREBOARD, "utf8").catch(
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      console.error(
        `Error: content/eval/scoreboard.jsonl couldn't be read, so there is no drift comparison: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    },
  );
  let board: ScoreLine[] = [];
  // Whether the scoreboard read whole, which recording to it needs.
  let boardRead = boardText !== undefined;
  try {
    board = parseScoreboard(boardText ?? "");
  } catch (error) {
    boardRead = false;
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}, so there is no drift comparison.`,
    );
  }
  if (flags.gate || flags.report !== undefined) {
    // A run of a part of a set, under --only, has no recorded run to
    // compare with.
    const result = gate(
      results,
      (task, smoke) =>
        flags.only === undefined
          ? board
              .filter(
                (line) =>
                  line.task === task &&
                  line.smoke === smoke &&
                  line.scored > 0 &&
                  line.failedRuns === 0,
              )
              .at(-1)
          : undefined,
      missing,
    );
    console.log(`\nGate: ${result.verdict}.`);
    for (const line of result.reasons) console.log(`- ${line}`);
    for (const line of result.warnings) console.log(`Warning: ${line}`);
    verdict = result.verdict;
    if (reporting !== undefined) {
      const report = reporting;
      written = await artifact(`The report in ${report}`, () =>
        writeFile(
          report,
          reportOf(results, result, commit, {
            smoke: flags.smoke,
            only: flags.only,
          }),
        ),
      );
      if (written) console.log(`The report is in ${report}.`);
    }
  }
  if (flags.record) {
    const at = new Date().toISOString();
    // A task with failed runs measured only part of its set, whose mean
    // isn't the set's, for the scoreboard's line or a later run's
    // comparison: only complete runs are recorded.
    const measured = results.filter(
      (result) => result.scores.length > 0 && result.failedRuns === 0,
    );
    for (const { task, failedRuns } of results.filter(
      (result) => !measured.includes(result),
    )) {
      console.log(
        `Not recorded: ${task}, as ${failedRuns} of its runs failed, so it measured only part of its set.`,
      );
    }
    // A last line with no newline, which the file parses with, gets one
    // first, so the new lines don't join it.
    const separator =
      boardText !== undefined && boardText !== "" && !boardText.endsWith("\n")
        ? "\n"
        : "";
    // A scoreboard that didn't read whole would hide every line, new ones
    // too, on the page and from the gate: it is fixed first, by hand.
    const recorded = await artifact("The scoreboard's new lines", async () => {
      if (!boardRead) {
        throw new Error(
          "content/eval/scoreboard.jsonl didn't read whole, so nothing was added to it",
        );
      }
      await appendFile(
        SCOREBOARD,
        separator +
          measured
            .map((result) => `${JSON.stringify(lineOf(result, at, commit))}\n`)
            .join(""),
      );
    });
    written &&= recorded;
    // An ungated recording that left a task out says so with its exit
    // code, so a scheduled one doesn't pass for a whole baseline.
    if (
      !flags.gate &&
      (measured.length < results.length || missing.length > 0)
    ) {
      process.exitCode = 1;
    }
    if (recorded) {
      console.log(
        `Recorded ${measured.length} ${measured.length === 1 ? "line" : "lines"} in content/eval/scoreboard.jsonl.`,
      );
    }
  }
  // A file that couldn't be written is its own error, printed above, and
  // never changes the verdict: the exit code is the verdict's, as the
  // report says, and only an ungated run exits 1 for it, or for a task that
  // couldn't run.
  if (flags.gate && verdict !== undefined) {
    process.exitCode = EXIT_CODES[verdict];
  } else if (!written || missing.length > 0) {
    process.exitCode = 1;
  }
}

// Writes one of the run's files, and says so when it can't, rather than
// throwing past the verdict.
async function artifact(
  what: string,
  write: () => Promise<void>,
): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (error) {
    console.error(
      `Error: ${what} couldn't be written: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}

main()
  .catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  )
  .finally(() => closeDatabase());
