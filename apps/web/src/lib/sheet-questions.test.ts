import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { actingAs } from "@/lib/acting";
import { ask, describeSheet } from "@/lib/sheet-questions";
import type { Sheet } from "@/lib/sheets";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const usage = {
  inputTokens: {
    total: 100,
    noCache: 100,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

function step(text: string, sql?: string): GenerateResult {
  return {
    content: [
      ...(text ? [{ type: "text" as const, text }] : []),
      ...(sql
        ? [
            {
              type: "tool-call" as const,
              toolCallId: `call-${sql.length}`,
              toolName: "query",
              input: JSON.stringify({ sql }),
            },
          ]
        : []),
    ],
    finishReason: { unified: sql ? "tool-calls" : "stop", raw: undefined },
    usage,
    warnings: [],
  };
}

const sheet: Sheet = {
  worksheet: "Orders",
  title: "Orders, 2026",
  columns: [
    { name: "order", header: "Order", type: "VARCHAR" },
    { name: "sales_rep", header: "Sales rep", type: "VARCHAR" },
    { name: "revenue", header: "Revenue", type: "DOUBLE" },
  ],
  rows: [
    ["SO-1", "Ana Ribeiro", 120],
    ["SO-2", "Bruno Costa", 80],
    ["SO-3", "Ana Ribeiro", 30.5],
    ["SO-4", "Bruno Costa", 10],
  ],
  totals: [],
};

describe("describeSheet", () => {
  test("names the columns, quotes a reserved word, and shows 3 rows, never the table", () => {
    const text = describeSheet(sheet, new Set(["order"]));

    expect(text).toContain('- "order" VARCHAR, headed "Order"');
    expect(text).toContain('- sales_rep VARCHAR, headed "Sales rep"');
    expect(text).toContain(
      '{"order":"SO-3","sales_rep":"Ana Ribeiro","revenue":30.5}',
    );
    expect(text).not.toContain("SO-4");
  });
});

describe("ask", () => {
  test("answers with every query it ran and its rows, a refused one beside the one that answered", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        step("", "delete from sheet"),
        step(
          "Only reads, then.",
          `select sales_rep, sum(revenue) as revenue from sheet group by 1 order by 2 desc limit 1`,
        ),
        step("Ana Ribeiro brought in the most revenue, $150.50."),
      ],
    });

    const answer = await actingAs("viewer", () =>
      ask(sheet, "Which rep brought in the most revenue?", model),
    );

    expect(answer.answer).toBe(
      "Ana Ribeiro brought in the most revenue, $150.50.",
    );
    expect(answer.queries).toEqual([
      {
        sql: "delete from sheet",
        columns: [],
        rows: [],
        more: false,
        error: "Only a SELECT runs here: the sheet can be read, never changed.",
      },
      {
        sql: expect.stringContaining("group by 1"),
        columns: ["sales_rep", "revenue"],
        rows: [["Ana Ribeiro", 150.5]],
        more: false,
        error: null,
      },
    ]);
    // The model was told the columns, never the table.
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).not.toContain(
      "SO-4",
    );
  });

  test("runs no query for a caller below the viewer role", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [step("", "select 1"), step("I can't read the sheet.")],
    });

    const answer = await actingAs("public", () =>
      ask(sheet, "How many rows?", model),
    );

    expect(answer.queries).toEqual([]);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(
      "query needs the viewer role",
    );
  });
});
