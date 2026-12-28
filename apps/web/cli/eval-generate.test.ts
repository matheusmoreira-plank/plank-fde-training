import { spawnSync } from "node:child_process";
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

  it.each(["0", "41", "two"])("refuses --count %s", (count) => {
    const result = generateWith("--task", "chat", "--count", count);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --count is a whole number from 1 to 40/,
    );
  });
});
