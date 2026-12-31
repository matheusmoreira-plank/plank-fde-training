import type { LanguageModel } from "ai";
import { z } from "zod";
import { type AgentLimits, runAgent, type StopReason } from "@/lib/agent";
import { metrics, withDataset } from "@/lib/semantic-layer";
import type { Sandbox } from "@/lib/sandbox";
import type { AskedQuery } from "@/lib/sheet-model";
import { type Tool, tool } from "@/lib/tool";

// The analyst (Day 39): an agent on the Day 11 loop that answers a question
// about WorkBot's use in SQL it shows. It has one tool, query: a single
// SELECT on the dataset's locked sandbox (src/lib/semantic-layer.ts), at most 50
// rows back, stopped after 10 seconds, and a step, dollar and time limit
// per question. The team's metric definitions are in its instructions, so
// "retention" means what the team means. Every query it ran comes back
// with its answer, a refused one too, and a figure it gives without a
// query is no answer.

export const ANALYST_LIMITS: AgentLimits = {
  steps: 10,
  dollars: 0.25,
  seconds: 120,
};

const MAX_ERROR = 600;

const ANSWER =
  'Answer in 1 to 3 sentences, with the figure as your query returned it, and end with one line that is only "Answer: " and the figure, as a number, with no unit or comma.';

function instructions(answer = ANSWER): string {
  return `You answer a question about WorkBot's use from its analytics dataset, in DuckDB. Every figure you give comes from a query you ran with the query tool: never from memory, an estimate or the definitions' wording.

The tables:
- people(person VARCHAR, tenant VARCHAR, joined_on DATE): one row per person, an id, never a name. The tenants are fieldstone-supply and harbor-dental.
- activity(person VARCHAR, tenant VARCHAR, day DATE, kind VARCHAR, events DOUBLE, dollars DOUBLE): a person's events of one kind on one day, chat, request, document or voice, and the model's dollars they cost.

The team's metrics, which say what each word means. When a question uses one of these words, use its definition, with only the filter the question asks for:
${metrics()
  .map((metric) => `\n## ${metric.title}\n${metric.meaning}\n${metric.sql}`)
  .join("\n")}

Run one SELECT at a time. It returns at most 50 rows, so aggregate in SQL. Then: ${answer}`;
}

export function analystTool(sandbox: Sandbox, log: AskedQuery[]): Tool {
  return tool({
    name: "query",
    description:
      "Run one DuckDB SELECT on the tables people and activity and get back its columns and at most 50 rows, as JSON. Call it for every figure in your answer.",
    access: "viewer",
    input: z.object({
      sql: z.string().describe("Exactly one SELECT on people and activity"),
    }),
    run: async ({ sql }) => {
      try {
        const result = await sandbox.run(sql);
        log.push({ sql, ...result, error: null });
        return JSON.stringify(result);
      } catch (cause) {
        const message = (
          cause instanceof Error ? cause.message : String(cause)
        ).slice(0, MAX_ERROR);
        log.push({ sql, columns: [], rows: [], more: false, error: message });
        throw new Error(message);
      }
    },
  });
}

export type Analysis = {
  answer: string;
  // The figure on the answer's last line, or null when it gave none, or
  // ran no query that succeeded, as a figure with no query is no answer.
  figure: number | null;
  queries: AskedQuery[];
  stopped: StopReason;
  steps: number;
  dollars: number;
};

// The figure on the answer's last line, and only there, so a corrected
// answer is scored by its last figure.
export function figureOf(answer: string): number | null {
  const last = answer
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  const match = last ? /^Answer:\s*\$?(-?[\d,]*\.?\d+)$/i.exec(last) : null;
  return match ? Number(match[1].replace(/,/g, "")) : null;
}

// Whether a run gave an answer to present: it finished, ran a query that
// succeeded, and ended with its figure.
export function answered(analysis: Analysis): boolean {
  return analysis.stopped === "answered" && analysis.figure !== null;
}

export async function analyze(
  question: string,
  model: LanguageModel,
  limits: AgentLimits = ANALYST_LIMITS,
  answer = ANSWER,
): Promise<Analysis> {
  return withDataset(async (sandbox) => {
    const queries: AskedQuery[] = [];
    const run = await runAgent({
      model,
      system: instructions(answer),
      task: `The question: ${question}`,
      tools: [analystTool(sandbox, queries)],
      limits,
    });
    const answered = queries.some((query) => query.error === null);
    return {
      answer: run.text,
      figure: answered ? figureOf(run.text) : null,
      queries,
      stopped: run.stopped,
      steps: run.steps,
      dollars: run.dollars,
    };
  });
}

// A question whose answer is known from hand-written SQL
// (content/analytics/known.json).
export const knownAnswer = z.object({
  question: z.string(),
  sql: z.string(),
});
export type KnownAnswer = z.infer<typeof knownAnswer>;

// The known answer's figure: its hand-written query's one value.
export async function expectedOf(known: KnownAnswer): Promise<number> {
  return withDataset(async (sandbox) => {
    const result = await sandbox.run(known.sql);
    const value = result.rows[0]?.[0];
    if (typeof value !== "number" && typeof value !== "string") {
      throw new Error(`The known answer's query gave no figure: ${known.sql}`);
    }
    return Number(value);
  });
}

// A match within a hundredth of a dollar, or half a percent of a count.
export function matches(expected: number, figure: number | null): boolean {
  if (figure === null) return false;
  return (
    Math.abs(expected - figure) <= Math.max(0.005, Math.abs(expected) * 0.005)
  );
}

// The weekly report's summary: 4 sentences from fresh queries, for a person
// to read before it goes anywhere.
export async function summarize(
  model: LanguageModel,
  limits: AgentLimits = ANALYST_LIMITS,
): Promise<Analysis> {
  return analyze(
    "Summarize WorkBot's use for its weekly report: the latest week's active people by tenant against the week before, how retention holds for the newest cohorts, what people use most, and the model spend per active person in the latest month. Query each figure.",
    model,
    limits,
    'Write exactly 4 sentences, one for each of those, each figure as your query returned it, then end with one line that is only "Answer: " and the latest week\'s active people across both tenants, as a number.',
  );
}
