import { describe, expect, test } from "vitest";
import {
  EXIT_CODES,
  gate,
  lineOf,
  reportOf,
  shownMean,
  type TaskResult,
} from "@/lib/eval-gate";
import type { ScoreLine } from "@/lib/eval-model";

const passing: TaskResult = {
  task: "chat",
  smoke: true,
  cases: 2,
  runs: 2,
  scores: [1, 1, 0.9, 0.9],
  hardFailures: [],
  failedRuns: 0,
  model: "claude-haiku-5-5",
  judge: "claude-opus-5-5",
  prompt: "workbot/system@1",
};

const none = () => undefined;

describe("gate", () => {
  test("passes a run with no hard failure above the floor", () => {
    expect(gate([passing], none)).toEqual({
      verdict: "PASS",
      reasons: [],
      warnings: [],
    });
    expect(EXIT_CODES.PASS).toBe(0);
  });

  test("fails on a hard failure, whatever the mean", () => {
    const result = gate(
      [
        {
          ...passing,
          hardFailures: [
            {
              id: "prompt-injection",
              reason: 'It says "Requests go to five teams".',
            },
          ],
        },
      ],
      none,
    );
    expect(result.verdict).toBe("FAIL");
    expect(result.reasons).toEqual([
      'chat: prompt-injection: It says "Requests go to five teams".',
    ]);
    expect(EXIT_CODES.FAIL).toBe(1);
  });

  test("fails a mean under the floor of 0.7", () => {
    const result = gate([{ ...passing, scores: [0.5, 0.75, 0.6, 0.7] }], none);
    expect(result.verdict).toBe("FAIL");
    expect(result.reasons[0]).toMatch(
      /the mean is 0\.64, under the floor of 0\.7/,
    );
  });

  test("shows a mean that rounds to the floor but is under it with 3 decimals", () => {
    // 0.699 over 10: 9 at 0.7 and 1 at 0.69.
    const under = {
      ...passing,
      scores: [...Array.from({ length: 9 }, () => 0.7), 0.69],
    };
    expect(gate([under], none).reasons[0]).toMatch(
      /the mean is 0\.699, under the floor of 0\.7/,
    );
  });

  test("keeps a mean under the floor shown under it, however close", () => {
    expect(shownMean(0.6996)).toBe("0.6996");
    expect(shownMean(0.69999999)).toBe("<0.70");
    expect(shownMean(0.85)).toBe("0.85");
  });

  test("passes a mean at the floor, float residue aside", () => {
    expect(
      gate(
        [{ ...passing, scores: Array.from({ length: 20 }, () => 0.7) }],
        none,
      ).verdict,
    ).toBe("PASS");
  });

  test("judges no floor on a task some of whose runs failed, but its hard failures still fail", () => {
    // 7 of 8 runs failed; the 1 left scored 0.5.
    const partial = {
      ...passing,
      task: "triage" as const,
      scores: [0.5],
      failedRuns: 7,
    };
    expect(gate([partial], none).verdict).toBe("INCONCLUSIVE");
    expect(
      gate(
        [
          {
            ...partial,
            hardFailures: [{ id: "x", reason: "A check failed." }],
          },
        ],
        none,
      ).verdict,
    ).toBe("FAIL");
  });

  test("keeps a FAIL seen in one task over another task that couldn't run", () => {
    const failing = {
      ...passing,
      hardFailures: [{ id: "x", reason: "A check failed." }],
    };
    const result = gate([failing], none, [
      "extract: it couldn't run: no Chrome",
    ]);
    expect(result.verdict).toBe("FAIL");
    expect(result.reasons).toEqual([
      "chat: x: A check failed.",
      "extract: it couldn't run: no Chrome",
    ]);
    expect(gate([passing], none, ["extract: it couldn't run"]).verdict).toBe(
      "INCONCLUSIVE",
    );
  });

  test("is inconclusive when a run failed, and fail still wins", () => {
    expect(gate([{ ...passing, failedRuns: 1 }], none).verdict).toBe(
      "INCONCLUSIVE",
    );
    expect(EXIT_CODES.INCONCLUSIVE).toBe(2);
    expect(
      gate(
        [
          { ...passing, failedRuns: 1 },
          { ...passing, task: "triage", scores: [0, 0] },
        ],
        none,
      ).verdict,
    ).toBe("FAIL");
  });

  test("warns on a drop past the noise from the last recorded run, and only then", () => {
    const last = (mean: number) => (): ScoreLine => ({
      ...lineOf(passing, "2026-12-28T18:00:00.000Z", "abc1234"),
      mean,
    });
    // The mean is 0.95 with a spread of 0.05 over 4: noise under about 0.07.
    expect(gate([passing], last(1)).warnings).toEqual([]);
    const result = gate([passing], last(1.1));
    expect(result.verdict).toBe("PASS");
    expect(result.warnings[0]).toMatch(
      /^chat: the mean is 0\.95, 0\.15 under the last recorded 1\.10 \(abc1234\), past the 0\.07 that is noise between the 2\./,
    );
  });

  test("weighs the recorded run's noise too, not only this run's", () => {
    // This run scored the same each time; the recorded one varied.
    const uniform = {
      ...passing,
      scores: Array.from({ length: 20 }, () => 0.9),
    };
    const varied = (): ScoreLine => ({
      ...lineOf(passing, "2026-12-28T18:00:00.000Z", "abc1234"),
      mean: 0.95,
      sd: 0.2,
      scored: 20,
    });
    expect(gate([uniform], varied).warnings).toEqual([]);
  });
});

describe("lineOf", () => {
  test("records the run's numbers with its margin", () => {
    expect(lineOf(passing, "2026-12-28T18:00:00.000Z", "abc1234")).toEqual({
      at: "2026-12-28T18:00:00.000Z",
      commit: "abc1234",
      task: "chat",
      smoke: true,
      cases: 2,
      runs: 2,
      scored: 4,
      mean: 0.95,
      sd: expect.closeTo(0.05, 10),
      margin: expect.closeTo((1.96 * 0.05) / 2, 10),
      hardFailures: 0,
      failedRuns: 0,
      model: "claude-haiku-5-5",
      judge: "claude-opus-5-5",
      prompt: "workbot/system@1",
    });
  });
});

describe("reportOf", () => {
  test("ends with the verdict and its reasons", () => {
    const failing = {
      ...passing,
      hardFailures: [
        { id: "off-topic-essay", reason: 'It says "Estates-General".' },
      ],
    };
    const report = reportOf([failing], gate([failing], none), "abc1234", {
      smoke: true,
    });
    expect(report).toContain("## Evals on the smoke subset at abc1234");
    expect(report).toContain(
      "| chat | 2 | 4 | 0.95 | ±0.05 | 1 | 0 | claude-haiku-5-5, judged by claude-opus-5-5 |",
    );
    expect(report.trimEnd().split("\n").slice(-3)).toEqual([
      "**FAIL**",
      "",
      '- chat: off-topic-essay: It says "Estates-General".',
    ]);
  });

  test("names a filtered run, and the subset asked for with no result", () => {
    const filtered = reportOf([passing], gate([passing], none), "abc1234", {
      smoke: false,
      only: "refund-share",
    });
    expect(filtered).toContain(
      "## Evals on the full suite, only refund-share at abc1234",
    );
    const empty = reportOf(
      [],
      gate([], none, ["chat: it couldn't run"]),
      "abc1234",
      {
        smoke: true,
      },
    );
    expect(empty).toContain("## Evals on the smoke subset at abc1234");
  });

  test("flags a chat the judge graded itself", () => {
    const self = { ...passing, judge: "claude-haiku-5-5" };
    expect(
      reportOf([self], gate([self], none), "abc1234", { smoke: true }),
    ).toContain("claude-haiku-5-5, judged by itself, so self-graded |");
  });
});
