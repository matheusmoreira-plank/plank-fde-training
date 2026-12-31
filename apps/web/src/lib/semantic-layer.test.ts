import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { actingAs } from "@/lib/acting";
import {
  analyze,
  expectedOf,
  figureOf,
  knownAnswer,
  matches,
} from "@/lib/analysis";
import {
  dataTests,
  expand,
  metrics,
  runDataTests,
  runMetrics,
  withDataset,
} from "@/lib/semantic-layer";
import { dataset, hash, PEOPLE } from "@/lib/analytics-data";

const CONTENT = join(import.meta.dirname, "../../content/analytics");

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

function scripted(steps: GenerateResult[]) {
  let index = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => steps[Math.min(index++, steps.length - 1)],
  });
}

describe("the dataset", () => {
  test("is the same on every run, as a hash of person and day decides each row", () => {
    expect(dataset()).toEqual(dataset());
    expect(hash("person-001:20700:active")).toBe(
      hash("person-001:20700:active"),
    );
    expect(dataset().people.rows).toHaveLength(PEOPLE);
    // People are ids, never names.
    for (const [person] of dataset().people.rows) {
      expect(String(person)).toMatch(/^person-\d{3}$/);
    }
  });
});

describe("the semantic layer", () => {
  test("reads 5 metrics, each titled by its first line, with its meaning", () => {
    const defined = metrics();
    expect(defined.map((metric) => metric.name)).toEqual([
      "new-people",
      "retention-by-weekly-cohort",
      "spend-per-person",
      "use-by-kind",
      "weekly-active-people",
    ]);
    for (const metric of defined) {
      expect(metric.sql.startsWith(`-- ${metric.title}`)).toBe(true);
      expect(metric.meaning.length).toBeGreaterThan(20);
    }
  });

  test("puts a metric's own query into a test that names it, and refuses an unknown name", () => {
    expect(expand("select * from {{new-people}}")).toContain(
      "count(*) as new_people",
    );
    expect(() => expand("select * from {{nothing}}")).toThrow(
      "No metric is named nothing.",
    );
    expect(dataTests().length).toBeGreaterThanOrEqual(5);
  });

  test("passes every data test: each returns no rows", async () => {
    const results = await withDataset((sandbox) => runDataTests(sandbox));
    for (const result of results) {
      expect(result.failing.rows, result.title).toEqual([]);
    }
  });

  test("fails a data test when the data breaks it", async () => {
    // Joined after the day it was active: the test returns that row.
    const broken = expand(
      readFileSync(
        join(CONTENT, "tests/nobody-active-before-joining.sql"),
        "utf8",
      ),
    ).replace(
      "from activity a",
      "from (select person, day - interval 400 day as day from activity) a",
    );
    const failing = await withDataset((sandbox) => sandbox.run(broken));
    expect(failing.rows.length).toBeGreaterThan(0);
  });

  test("gives every metric a table for the report", async () => {
    const results = await withDataset((sandbox) => runMetrics(sandbox), {
      maxRows: 500,
    });
    for (const metric of results) {
      expect(metric.result.rows.length, metric.title).toBeGreaterThan(0);
      expect(metric.result.more, metric.title).toBe(false);
    }
  });
});

describe("the known answers", () => {
  test("come from hand-written SQL on the dataset", async () => {
    const known = knownAnswer
      .array()
      .parse(JSON.parse(readFileSync(join(CONTENT, "known.json"), "utf8")));
    expect(known).toHaveLength(3);
    expect(await expectedOf(known[0])).toBe(300);
    for (const each of known) {
      expect(Number.isFinite(await expectedOf(each))).toBe(true);
    }
  });

  test("match within a cent or half a percent, and never without a figure", () => {
    expect(matches(300, 300)).toBe(true);
    expect(matches(0.4213, 0.42)).toBe(true);
    expect(matches(0.4213, 0.45)).toBe(false);
    expect(matches(1000, 1004)).toBe(true);
    expect(matches(1000, 1010)).toBe(false);
    expect(matches(300, null)).toBe(false);
    expect(figureOf("There are 300 people.\nAnswer: 300")).toBe(300);
    expect(figureOf("It was $0.42 each.\nAnswer: $0.42")).toBe(0.42);
    expect(figureOf("Answer: 1,234")).toBe(1234);
    expect(figureOf("No line here.")).toBeNull();
    // A corrected answer is scored by its last line alone.
    expect(
      figureOf("Answer: 300\nCorrection: I miscounted.\nAnswer: 301"),
    ).toBe(301);
    expect(figureOf("Answer: 300\nThen something else.")).toBeNull();
  });
});

describe("the analyst", () => {
  test("answers with the SQL it ran and the rows it got back", async () => {
    const model = scripted([
      step("", "select count(*) as people from people"),
      step("The data holds 300 people across both tenants.\nAnswer: 300"),
    ]);
    const analysis = await actingAs("viewer", () =>
      analyze("How many people are in the data?", model),
    );
    expect(analysis.figure).toBe(300);
    expect(analysis.queries).toEqual([
      expect.objectContaining({
        sql: "select count(*) as people from people",
        // DuckDB gives a count as a BIGINT, which reads back as text.
        rows: [["300"]],
        error: null,
      }),
    ]);
  });

  test("can only read: a write is refused, and a figure with no query that ran is no answer", async () => {
    const model = scripted([
      step("", "delete from people"),
      step("There are 300 people.\nAnswer: 300"),
    ]);
    const analysis = await actingAs("viewer", () =>
      analyze("How many people are in the data?", model),
    );
    expect(analysis.queries[0].error).toMatch(/Only a SELECT runs here/);
    expect(analysis.figure).toBeNull();
  });

  test("runs only for a viewer or above: the public's call is refused before the query", async () => {
    const model = scripted([
      step("", "select count(*) from people"),
      step("Answer: 300"),
    ]);
    const analysis = await actingAs("public", () =>
      analyze("How many people?", model),
    );
    expect(analysis.queries).toEqual([]);
    expect(analysis.figure).toBeNull();
  });
});
