import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Runs the program with arguments that it must refuse before it opens the
// database or calls a model.
function generateWith(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/eval-generate.ts", ...args],
    { cwd: import.meta.dirname + "/..", encoding: "utf8", timeout: 25_000 },
  );
}

describe("pnpm eval:generate's arguments", () => {
  it("refuses a task that isn't one, with the usage", () => {
    const result = generateWith("--task", "summarize");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --task is chat, triage, extract, not "summarize"/,
    );
    expect(result.stderr).toContain("Usage: pnpm eval:generate");
  });

  it("refuses to write a task's cases on the model they will score", () => {
    // The judge routed to the chat's model. The test's keys are empty: the
    // check reads the routes, and makes no model.
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "cli/eval-generate.ts", "--task", "chat"],
      {
        cwd: import.meta.dirname + "/..",
        encoding: "utf8",
        env: { ...process.env, ROUTES: "judge=anthropic/small" },
        timeout: 25_000,
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: The judge task's route gives claude-haiku-5-5, which the chat task runs on too, so it would write its own exam/,
    );
  });

  it.each(["0", "41", "two"])("refuses --count %s", (count) => {
    const result = generateWith("--task", "chat", "--count", count);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --count is a whole number from 1 to 40/,
    );
  });

  it("refuses a second run of a task while one holds its lock", () => {
    const candidates = join(import.meta.dirname, "../content/eval/candidates");
    mkdirSync(candidates, { recursive: true });
    const lock = join(candidates, "triage.lock");
    // Taken only if free: a real run's lock is left alone, and refuses the
    // test's run just the same.
    let took = false;
    try {
      writeFileSync(lock, "", { flag: "wx" });
      took = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    try {
      const result = generateWith("--task", "triage");
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /^Error: Another pnpm eval:generate --task triage is running\. If none is, one died: remove content\/eval\/candidates\/triage\.lock\./,
      );
    } finally {
      if (took) rmSync(lock, { force: true });
    }
  });

  it("refuses a chat count past the customer-facing documents", () => {
    const result = generateWith("--task", "chat", "--count", "30");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --count for the chat is at most 18, one case per customer-facing document\./,
    );
  });
});
