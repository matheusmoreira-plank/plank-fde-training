import { describe, expect, test } from "vitest";
import { marginOf, parseScoreboard, tableOf } from "@/lib/eval-model";

const line = {
  at: "2026-12-28T18:00:00.000Z",
  commit: "abc1234",
  task: "chat",
  smoke: true,
  cases: 10,
  runs: 2,
  scored: 20,
  mean: 0.94,
  sd: 0.15,
  margin: 0.066,
  hardFailures: 0,
  failedRuns: 0,
  model: "claude-haiku-5-5",
};

describe("parseScoreboard", () => {
  test("reads a line a run, skipping blank lines", () => {
    const text = `${JSON.stringify(line)}\n\n${JSON.stringify({ ...line, task: "triage" })}\n`;
    expect(parseScoreboard(text).map(({ task }) => task)).toEqual([
      "chat",
      "triage",
    ]);
    expect(parseScoreboard("")).toEqual([]);
  });

  test("names the line that doesn't parse", () => {
    const text = `${JSON.stringify(line)}\n${JSON.stringify({ ...line, task: "judge" })}`;
    expect(() => parseScoreboard(text)).toThrow(/scoreboard\.jsonl line 2:/);
  });

  test("names the line that isn't JSON, such as a merge's marker", () => {
    const text = `${JSON.stringify(line)}\n<<<<<<< HEAD\n`;
    expect(() => parseScoreboard(text)).toThrow(
      /scoreboard\.jsonl line 2 isn't JSON/,
    );
  });
});

describe("marginOf", () => {
  test("is 1.96 · sd / √n, and none under 2 answers", () => {
    expect(marginOf(0.15, 20)).toBeCloseTo(0.0657, 4);
    expect(marginOf(0.15, 1)).toBeNull();
  });
});

describe("tableOf", () => {
  const markdown = [
    "# Frameworks",
    "",
    "| Framework | Topic | Seconds |",
    "| --- | --- | --- |",
    "| LangGraph.js | refunds | 15.8 |",
    "",
    "| Framework | Seconds a run | Dollars |",
    "| --------- | ------------- | ------- |",
    "| LangGraph.js | 19 | 0.0262 |",
    "| Claude Agent SDK | 15 | 0.0131 |",
    "",
    "After.",
  ].join("\n");

  test("finds the table whose header starts with the cells given", () => {
    expect(tableOf(markdown, ["Framework", "Seconds a run"])).toEqual({
      header: ["Framework", "Seconds a run", "Dollars"],
      rows: [
        ["LangGraph.js", "19", "0.0262"],
        ["Claude Agent SDK", "15", "0.0131"],
      ],
    });
    expect(tableOf(markdown, ["Model"])).toBeUndefined();
  });
});
