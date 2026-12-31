import { readFileSync } from "node:fs";
import { z } from "zod";
import { asOperator } from "../src/lib/acting";
import {
  type Analysis,
  analyze,
  answered,
  expectedOf,
  knownAnswer,
  matches,
  summarize,
} from "../src/lib/analysis";
import {
  markdown,
  runDataTests,
  runMetrics,
  withDataset,
} from "../src/lib/semantic-layer";
import { closeDatabase } from "../src/lib/db";
import { modelFor } from "../src/lib/routing";
import { TENANTS } from "../src/lib/trace-model";
import { withTrace } from "../src/lib/tracing";

// `pnpm analytics report [--summary] | test | check | ask "<question>"`
// (Day 39): the semantic layer over WorkBot's analytics dataset, in the
// locked DuckDB sandbox (src/lib/semantic-layer.ts).
// - report: every metric's table, then, with --summary, the analyst's 4
//   sentences, marked a draft for a person to review before it goes
//   anywhere.
// - test: the data tests, each a query that must return no rows.
// - check: the analyst on the 3 questions whose answers are known from
//   hand-written SQL (content/analytics/known.json), each with its SQL.
// - ask: one question to the analyst, with every query it ran.
// The analyst runs on the analyze route; a question costs about a cent.
// It runs as the operator, as its tool takes a viewer's role.

asOperator();

const [command, ...rest] = process.argv.slice(2);

const model = () => modelFor("analyze");
const traced = <T>(name: string, fn: () => Promise<T>) =>
  withTrace({ tenant: TENANTS.analytics, name }, fn);

function printQueries(
  queries: { sql: string; error: string | null; rows: unknown[][] }[],
) {
  for (const [index, query] of queries.entries()) {
    console.log(
      `\nQuery ${index + 1}${query.error ? ` (refused: ${query.error})` : `, ${query.rows.length} rows`}:\n${query.sql}`,
    );
  }
}

// A run that stopped at a limit, or gave no figure from a query that
// succeeded, is no answer: it says so, keeps its queries, and fails.
function present(analysis: Analysis) {
  if (answered(analysis)) {
    console.log(analysis.answer);
  } else {
    console.log(
      `No answer: the analyst ${analysis.stopped === "answered" ? "gave no figure from a query that succeeded" : `stopped at its ${analysis.stopped} limit`}.${analysis.answer ? `\nIts text, not to be used: ${analysis.answer}` : ""}`,
    );
    process.exitCode = 1;
  }
  printQueries(analysis.queries);
}

async function report(summary: boolean) {
  await withDataset(
    async (sandbox) => {
      for (const metric of await runMetrics(sandbox)) {
        console.log(`\n## ${metric.title}\n\n${markdown(metric.result)}`);
      }
    },
    { maxRows: 500 },
  );
  if (summary) {
    const analysis = await traced("analytics/summary", () =>
      summarize(model()),
    );
    console.log(
      "\n## The week in 4 sentences: a draft, for a person to review before it goes anywhere\n",
    );
    present(analysis);
  }
}

async function test() {
  const results = await withDataset((sandbox) => runDataTests(sandbox));
  for (const result of results) {
    const failing = result.failing.rows.length;
    console.log(
      `${failing === 0 ? "pass" : `FAIL (${failing}${result.failing.more ? "+" : ""} rows)`}  ${result.title}`,
    );
  }
  if (results.some((result) => result.failing.rows.length > 0))
    process.exitCode = 1;
}

async function check() {
  const known = z
    .array(knownAnswer)
    .parse(JSON.parse(readFileSync("content/analytics/known.json", "utf8")));
  let matched = 0;
  for (const each of known) {
    const expected = await expectedOf(each);
    const analysis = await traced("analytics/check", () =>
      analyze(each.question, model()),
    );
    const ok = matches(expected, analysis.figure);
    if (ok) matched++;
    console.log(
      `\n## ${each.question}\nKnown: ${expected}, from: ${each.sql}\nThe analyst: ${analysis.figure ?? "no figure"}, ${ok ? "matches" : "DOESN'T MATCH"} (${analysis.steps} steps, $${analysis.dollars.toFixed(4)})\n\n${analysis.answer}`,
    );
    printQueries(analysis.queries);
  }
  console.log(`\n${matched} of ${known.length} known answers matched.`);
  if (matched < known.length) process.exitCode = 1;
}

async function ask(question: string) {
  const analysis = await traced("analytics/ask", () =>
    analyze(question, model()),
  );
  present(analysis);
}

const commands: Record<string, () => Promise<void>> = {
  report: () => report(rest.includes("--summary")),
  test,
  check,
  ask: () => {
    if (!rest[0]) throw new Error('Usage: pnpm analytics ask "<question>"');
    return ask(rest.join(" "));
  },
};

const run = command ? commands[command] : undefined;
if (!run) {
  console.error(
    'Usage: pnpm analytics report [--summary] | test | check | ask "<question>"',
  );
  process.exitCode = 2;
} else {
  run()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => closeDatabase());
}
