import type { LanguageModel } from "ai";
import { z } from "zod";
import { type AgentLimits, runAgent, type StopReason } from "@/lib/agent";
import type { Usage } from "@/lib/providers";
import { quoted, type Sandbox, withSandbox } from "@/lib/sandbox";
import type { AskedQuery } from "@/lib/sheet-model";
import type { Sheet } from "@/lib/sheets";
import { type Tool, tool } from "@/lib/tool";

// Questions about a spreadsheet, answered in SQL (Day 31): an agent on the
// Day 11 loop with one tool, query, which runs in the sheet's sandbox
// (src/lib/sandbox.ts). The model is told the columns, their types and
// headers, and 3 sample rows, never the table, and every query it ran comes
// back with the answer and the rows each returned, a refused one too, so a
// reader can check an answer about money.

export const ASK_LIMITS: AgentLimits = { steps: 8, dollars: 0.25, seconds: 90 };

const MAX_ERROR = 600;

const SYSTEM = `You answer a question about a spreadsheet, loaded into DuckDB as the table sheet. You see only its columns and 3 sample rows, never the table, so every figure you give comes from a query you ran: never from the samples or a guess.

Run one SELECT at a time with the query tool. It returns at most 50 rows, so aggregate in SQL rather than reading rows. Quote a column whose name is a reserved word, as the column list shows it. Check what you can before you answer, such as the dates a question names against the dates in the data.

Then answer in one to three sentences: the figure as your query returned it, rounded only as the question asks, and what it covers.`;

// The sheet as the model is told it.
export function describeSheet(
  sheet: Pick<Sheet, "title" | "columns" | "rows">,
  reserved: ReadonlySet<string>,
): string {
  const shown = (name: string) => (reserved.has(name) ? quoted(name) : name);
  const samples = sheet.rows
    .slice(0, 3)
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          sheet.columns.map((column, index) => [column.name, row[index]]),
        ),
      ),
    );
  return [
    `The table sheet holds ${sheet.rows.length.toLocaleString("en-US")} rows${sheet.title ? `, from a sheet titled "${sheet.title}"` : ""}. Its columns:`,
    ...sheet.columns.map(
      (column) =>
        `- ${shown(column.name)} ${column.type}, headed "${column.header}"`,
    ),
    "3 sample rows:",
    ...samples,
  ].join("\n");
}

// The query tool on one sandbox, logging each query it is asked to run.
export function queryTool(sandbox: Sandbox, log: AskedQuery[]): Tool {
  return tool({
    name: "query",
    description:
      "Run one DuckDB SELECT on the table sheet and get back its columns and at most 50 rows, as JSON. Call it for every figure in your answer.",
    access: "viewer",
    input: z.object({
      sql: z.string().describe("Exactly one SELECT statement on sheet"),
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

export type Answer = {
  answer: string;
  queries: AskedQuery[];
  stopped: StopReason;
  steps: number;
  dollars: number;
  usage: Usage;
};

const STOPPED: Record<Exclude<StopReason, "answered">, string> = {
  steps: "WorkBot stopped before it answered: it ran out of steps.",
  dollars: "WorkBot stopped before it answered: it reached its spending limit.",
  time: "WorkBot stopped before it answered: it ran out of time.",
};

export async function ask(
  sheet: Sheet,
  question: string,
  model: LanguageModel,
  limits: AgentLimits = ASK_LIMITS,
): Promise<Answer> {
  return withSandbox(sheet, async (sandbox) => {
    const queries: AskedQuery[] = [];
    const run = await runAgent({
      model,
      system: SYSTEM,
      task: `${describeSheet(sheet, sandbox.reserved)}\n\nThe question: ${question}`,
      tools: [queryTool(sandbox, queries)],
      limits,
    });
    return {
      answer:
        run.stopped === "answered"
          ? run.text
          : run.text || STOPPED[run.stopped],
      queries,
      stopped: run.stopped,
      steps: run.steps,
      dollars: run.dollars,
      usage: run.usage,
    };
  });
}
