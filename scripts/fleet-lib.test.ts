import { describe, expect, it } from "vitest";
import {
  brief,
  collectionOf,
  gateOf,
  issueBody,
  overlaps,
  parseTasks,
  percentile,
  report,
  verdictOf,
} from "./fleet-lib.mjs";

function section(id: string, title: string, changes: string): string {
  return [
    `## ${id} ${title}`,
    "### Goal",
    "The goal.",
    "### Acceptance criteria",
    "- [ ] One outcome.",
    "### Constraints",
    "Nothing else changes.",
    "### Related code and docs",
    `Changes: ${changes}`,
    "Reads: `apps/web/src/lib/requests.ts`",
    "### Test",
    "`a.test.ts`: expects the outcome.",
  ].join("\n\n");
}

const doc = [
  "# Fleet tasks",
  "The intro, which isn't a task.",
  section(
    "F-01",
    "Validate the input",
    "`apps/web/src/lib/a.ts`, `apps/web/src/lib/a.test.ts`",
  ),
  section("F-02", "Handle the empty list", "`apps/web/src/lib/b.ts`"),
].join("\n\n");

describe("parseTasks", () => {
  it("reads each section's id, title, fields and files to change", () => {
    const [first, second] = parseTasks(doc);
    expect(first.id).toBe("F-01");
    expect(first.title).toBe("Validate the input");
    expect(first.fields.Goal).toBe("The goal.");
    expect(first.changes).toEqual([
      "apps/web/src/lib/a.ts",
      "apps/web/src/lib/a.test.ts",
    ]);
    expect(second.changes).toEqual(["apps/web/src/lib/b.ts"]);
  });

  it("rejects a heading that isn't F-NN and a title", () => {
    expect(() => parseTasks("## Task one\n\n### Goal\n\nx")).toThrow(
      /isn't "## F-NN Title"/,
    );
  });

  it("rejects a task missing a field", () => {
    const missing = section("F-03", "No test", "`x.ts`").replace(
      /### Test[\s\S]*$/,
      "",
    );
    expect(() => parseTasks(missing)).toThrow("F-03 has no Test.");
  });

  it("rejects a task with no Changes line", () => {
    const noChanges = section("F-04", "Vague", "`x.ts`").replace(
      "Changes: `x.ts`",
      "Somewhere in lib.",
    );
    expect(() => parseTasks(noChanges)).toThrow(/no "Changes:" line/);
  });
});

describe("overlaps", () => {
  it("names a file 2 tasks would change, and ignores files only read", () => {
    const tasks = parseTasks(
      [doc, section("F-05", "Also a.ts", "`apps/web/src/lib/a.ts`")].join(
        "\n\n",
      ),
    );
    expect([...overlaps(tasks)]).toEqual([
      ["apps/web/src/lib/a.ts", ["F-01", "F-05"]],
    ]);
    expect(overlaps(parseTasks(doc)).size).toBe(0);
  });
});

describe("issueBody", () => {
  it("holds every field and the task's marker", () => {
    const body = issueBody(parseTasks(doc)[0]);
    for (const heading of [
      "### Goal",
      "### Acceptance criteria",
      "### Constraints",
      "### Related code and docs",
      "### Test",
      "### Session link",
    ]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("<!-- fleet F-01 -->");
  });
});

describe("brief", () => {
  const task = parseTasks(doc)[0];

  it("asks a local agent for the test first, one commit and its own PR", () => {
    const text = brief({
      task,
      issue: 106,
      branch: "fleet/106",
      base: "day-22",
      lane: "local",
      sessionId: "abc",
    });
    expect(text).toContain("issue #106 (F-01)");
    expect(text).toMatch(/Write the test named under Test first.*see it fail/);
    expect(text).toContain('ends with "Closes #106"');
    expect(text).toContain("git push -u origin fleet/106");
    expect(text).toContain("gh pr create --base day-22 --head fleet/106");
    expect(text).toContain("session abc");
  });

  it("has a cloud agent branch from the base, install, and not open a PR", () => {
    const text = brief({
      task,
      issue: 107,
      branch: "fleet/107",
      base: "day-22",
      lane: "cloud",
    });
    expect(text).toContain("git switch -c fleet/107 origin/day-22");
    expect(text).toContain("pnpm install --frozen-lockfile");
    expect(text).toContain("Don't open a pull request");
    expect(text).not.toContain("gh pr create");
  });
});

describe("verdictOf", () => {
  it("reads approve and request changes from the verdict line", () => {
    expect(verdictOf("Findings...\n\nVerdict: approve")).toBe("approve");
    expect(verdictOf("Verdict: request changes")).toBe("request changes");
    expect(verdictOf("**Verdict: Request changes**")).toBe("request changes");
  });

  it("reads only the last line, and only an exact verdict there", () => {
    expect(
      verdictOf("Verdict: approve was wrong.\nVerdict: request changes"),
    ).toBe("request changes");
    expect(verdictOf("Verdict: approve was wrong.")).toBeUndefined();
    expect(verdictOf("Verdict: approve\n\nOne more finding.")).toBeUndefined();
    expect(verdictOf("No verdict here.")).toBeUndefined();
    expect(verdictOf("Verdict: maybe")).toBeUndefined();
  });
});

describe("collectionOf", () => {
  const closed = new Set([150]);
  const isClosed = (issue: number) => closed.has(issue);

  it("collects only an open task that hasn't merged", () => {
    const open = new Set([210, 211]);
    expect(collectionOf({ issue: 210 }, open, isClosed)).toBe("collect");
    // An earlier day's task, its issue closed, whose branch a cloud session
    // pushed late: no pull request, and out of the queue.
    expect(collectionOf({ issue: 150 }, open, isClosed)).toBe("closed");
    // Merged, though its issue is still open until the day's branch lands.
    expect(
      collectionOf(
        { issue: 211, mergedAt: "2026-12-28T22:00:00Z" },
        open,
        isClosed,
      ),
    ).toBe("merged");
  });

  it("asks about an issue the list left out before taking it as closed", () => {
    // Past the list's limit, or with its fleet label removed: still open.
    const asked: number[] = [];
    const ask = (issue: number) => {
      asked.push(issue);
      return isClosed(issue);
    };
    expect(collectionOf({ issue: 230 }, new Set([210]), ask)).toBe("collect");
    expect(collectionOf({ issue: 210 }, new Set([210]), ask)).toBe("collect");
    expect(asked).toEqual([230]);
  });
});

describe("gateOf", () => {
  it("fails a batch only on the gate's own FAIL", () => {
    expect(gateOf(1, "chat: mean 0.62\nGate: FAIL.\n- chat: ...")).toBe("fail");
    // A 1 without the verdict, such as pnpm's own error, gave no verdict.
    expect(gateOf(1, "ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL")).toBe("inconclusive");
    expect(gateOf(1, "Gate: FAIL. was not printed")).toBe("inconclusive");
  });

  it("passes a batch only on the gate's own PASS", () => {
    expect(gateOf(0, "chat: mean 0.98\nGate: PASS.\n")).toBe("pass");
    // A 0 with no verdict, such as a filter that matched no workspace,
    // checked nothing.
    expect(gateOf(0, "No projects matched the filters")).toBe("inconclusive");
  });

  it("takes a run that failed, or a killed gate, as inconclusive", () => {
    expect(gateOf(2, "Gate: INCONCLUSIVE.\n- triage: 1 run failed")).toBe(
      "inconclusive",
    );
    expect(gateOf(null, "")).toBe("inconclusive");
    // A verdict that disagrees with the exit code says nothing either.
    expect(gateOf(2, "Gate: FAIL.")).toBe("inconclusive");
    expect(gateOf(1, "Gate: PASS.")).toBe("inconclusive");
  });
});

describe("percentile and report", () => {
  it("takes a percentile by the nearest rank", () => {
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([], 50)).toBeUndefined();
  });

  it("counts a reverted merge in the revert rate's merges", () => {
    const one = [
      { createdAt: "2026-12-24T10:00:00Z", mergedAt: "2026-12-24T11:00:00Z" },
    ];
    expect(report({ merged: one, reverts: 2, total: 3 }).revertRate).toBe(66.7);
    expect(report({ merged: [], reverts: 1, total: 1 }).revertRate).toBe(100);
  });

  it("measures merges per hour, reverts and brief to merge", () => {
    const merged = [
      { createdAt: "2026-12-24T10:00:00Z", mergedAt: "2026-12-24T11:00:00Z" },
      { createdAt: "2026-12-24T10:00:00Z", mergedAt: "2026-12-24T11:30:00Z" },
      { createdAt: "2026-12-24T10:00:00Z", mergedAt: "2026-12-24T12:00:00Z" },
    ];
    expect(report({ merged, reverts: 1, total: 4 })).toEqual({
      merged: 3,
      total: 4,
      perHour: 3,
      reverts: 1,
      revertRate: 25,
      medianMinutes: 90,
      p90Minutes: 120,
      spanMinutes: 60,
    });
  });

  it("gives no rate for merges less than a minute apart", () => {
    // Day 25's batch of 2, merged 4 seconds apart, read as 1800 an hour.
    const merged = [
      { createdAt: "2026-12-28T21:52:00Z", mergedAt: "2026-12-28T22:07:01Z" },
      { createdAt: "2026-12-28T21:52:00Z", mergedAt: "2026-12-28T22:07:05Z" },
    ];
    expect(report({ merged, reverts: 0, total: 2 }).perHour).toBeUndefined();
  });
});
