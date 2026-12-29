import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { closeDatabase } from "../src/lib/db";
import {
  detectable,
  type Golden,
  goldenSet,
  inPool,
  judge,
  stats,
} from "../src/lib/eval";
import {
  type Investigation,
  investigate,
  investigateAlone,
} from "../src/lib/investigate";
import { customerSections } from "../src/lib/knowledge-tools";
import { aiModel, modelFor, modelOf, type Route } from "../src/lib/routing";
import { TENANTS } from "../src/lib/trace-model";
import { withTrace } from "../src/lib/tracing";

// `pnpm compare:agents [--only id]`: does the research analyst's delegation
// to 2 specialists earn its cost? The golden set's answer cases go to 3
// designs: the analyst as it is, on the research route with its specialists
// on the read route, and one agent with the same tools, once on the large
// model and once on the small. Each design reads the sections a customer may
// read, as the request page's Investigate does. The judge task's model
// scores every report against its case's criteria, the same judge for all 3,
// and the table gives score, dollars and seconds per question, with each
// design's mean, its spread and the smallest change that isn't noise at this
// size. Run it on the production routes, with ROUTES= empty.

const USAGE = "Usage: pnpm compare:agents [--only id]";

// Each model alone, with no fallback, so a score is always the named
// model's.
function routeModel(route: Route) {
  const { provider, id } = modelOf(route);
  return aiModel(provider, id);
}

type Design = {
  name: string;
  label: string;
  run(question: string): Promise<Investigation>;
};

const DESIGNS: Design[] = [
  {
    name: "analyst",
    label: "Analyst and 2 specialists",
    run: (question) =>
      investigate(
        question,
        {
          analyst: modelFor("research", { fallback: false }),
          specialist: modelFor("read", { fallback: false }),
        },
        { sections: customerSections },
      ),
  },
  {
    name: "one-large",
    label: "One agent, large model",
    run: (question) =>
      investigateAlone(question, routeModel("anthropic/large"), {
        sections: customerSections,
      }),
  },
  {
    name: "one-small",
    label: "One agent, small model",
    run: (question) =>
      investigateAlone(question, routeModel("anthropic/small"), {
        sections: customerSections,
      }),
  },
];

type Outcome =
  | {
      ok: true;
      score: number;
      dollars: number;
      seconds: number;
      reason: string;
    }
  | { ok: false; error: string };

// One design on one case: the investigation, timed and priced, then judged.
// A run that fails is kept as failed, not scored, so one error doesn't end
// the comparison.
async function attempt(
  design: Design,
  golden: Golden,
  judgeModel: ReturnType<typeof modelFor>,
): Promise<Outcome> {
  try {
    const started = Date.now();
    const result = await withTrace(
      { tenant: TENANTS.eval, name: `compare-agents/${design.name}` },
      () => design.run(golden.question),
    );
    const seconds = (Date.now() - started) / 1000;
    const tools = result.log.flatMap((entry) =>
      entry.kind === "tool" && !entry.failed ? [entry.name] : [],
    );
    const verdict = await withTrace(
      { tenant: TENANTS.eval, name: "compare-agents/judge" },
      () => judge(golden, { text: result.report, tools }, judgeModel),
    );
    return {
      ok: true,
      score: verdict.score,
      dollars: result.total,
      seconds,
      reason: verdict.reason,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function cell(outcome: Outcome): string {
  return outcome.ok
    ? `${outcome.score.toFixed(2)} · $${outcome.dollars.toFixed(4)} · ${outcome.seconds.toFixed(0)} s`
    : "failed";
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { only: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const cases = goldenSet
    .parse(
      JSON.parse(
        await readFile(
          join(process.cwd(), "content", "eval", "golden.json"),
          "utf8",
        ),
      ),
    )
    .filter(
      (golden) =>
        golden.kind === "answer" && (!values.only || golden.id === values.only),
    );
  if (cases.length === 0) {
    throw new Error(`No answer case matches --only ${values.only}.\n${USAGE}`);
  }
  const judgeModel = modelFor("judge", { fallback: false });
  console.log(
    `Comparing ${DESIGNS.length} designs on ${cases.length} answer cases, judged on the judge task's model.`,
  );

  // Every case and design, a few at a time, each case's 3 designs side by
  // side.
  const outcomes = await inPool(
    cases.flatMap((golden) =>
      DESIGNS.map((design) => () => attempt(design, golden, judgeModel)),
    ),
    4,
  );
  const of = (caseIndex: number, designIndex: number) =>
    outcomes[caseIndex * DESIGNS.length + designIndex];

  console.log(
    `\n| Case | ${DESIGNS.map((design) => design.label).join(" | ")} |`,
  );
  console.log(`| --- | ${DESIGNS.map(() => "---").join(" | ")} |`);
  cases.forEach((golden, caseIndex) => {
    console.log(
      `| ${golden.id} | ${DESIGNS.map((_, designIndex) => cell(of(caseIndex, designIndex))).join(" | ")} |`,
    );
  });

  console.log(
    "\n| Design | Score | Spread | Dollars per question | Seconds per question | Noise at this size | Failed |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  DESIGNS.forEach((design, designIndex) => {
    const done = cases.flatMap((_, caseIndex) => {
      const outcome = of(caseIndex, designIndex);
      return outcome.ok ? [outcome] : [];
    });
    const score = stats(done.map((outcome) => outcome.score));
    const mean = (pick: (outcome: (typeof done)[number]) => number) =>
      done.length === 0
        ? 0
        : done.reduce((sum, outcome) => sum + pick(outcome), 0) / done.length;
    console.log(
      `| ${design.label} | ${score.mean.toFixed(2)} | ${score.spread.toFixed(2)} | $${mean((outcome) => outcome.dollars).toFixed(4)} | ${mean((outcome) => outcome.seconds).toFixed(0)} s | ${detectable(score.spread, done.length).toFixed(2)} | ${cases.length - done.length} |`,
    );
  });

  // A design's score against the analyst's on the same questions: the
  // paired difference, with its own 95% margin, is tighter than the noise
  // between 2 means.
  for (const [designIndex, design] of DESIGNS.entries()) {
    if (designIndex === 0) continue;
    const pairs = cases.flatMap((_, caseIndex) => {
      const base = of(caseIndex, 0);
      const other = of(caseIndex, designIndex);
      return base.ok && other.ok ? [other.score - base.score] : [];
    });
    const difference = stats(pairs);
    console.log(
      `${design.label} against the analyst, on the ${pairs.length} questions both answered: ${difference.mean >= 0 ? "+" : ""}${difference.mean.toFixed(2)} ±${(1.96 * difference.error).toFixed(2)}.`,
    );
  }
  for (const [index, outcome] of outcomes.entries()) {
    if (!outcome.ok) {
      const golden = cases[Math.floor(index / DESIGNS.length)];
      const design = DESIGNS[index % DESIGNS.length];
      console.log(`${design.label} failed on ${golden.id}: ${outcome.error}`);
    }
  }
}

// tsx runs this file as CommonJS, which has no top-level await.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
