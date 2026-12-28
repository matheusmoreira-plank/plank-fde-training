import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs the program with arguments that it must refuse before it opens the
// database or calls a model.
function evalWith(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/eval.ts", ...args],
    { cwd: import.meta.dirname + "/..", encoding: "utf8", timeout: 25_000 },
  );
}

describe("pnpm eval's arguments", () => {
  it("refuses an unknown flag with an error and the usage", () => {
    const result = evalWith("--run", "3");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error:/);
    expect(result.stderr).toContain("Usage: pnpm eval");
    expect(result.stderr).not.toContain("ERR_PARSE_ARGS");
  });

  it("refuses a positional", () => {
    const result = evalWith("workbot/system@1");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error:/);
    expect(result.stderr).toContain("Usage: pnpm eval");
  });

  it.each(["workbot/system@", "workbot/system@x", "workbot/system@1.5"])(
    "refuses --prompt %s before the database",
    (prompt) => {
      const result = evalWith("--prompt", prompt);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^Error: --prompt is a name and a version/);
    },
  );

  it("refuses a task that isn't one", () => {
    const result = evalWith("--task", "summarize");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --task is chat, extract, triage or all, not "summarize"/,
    );
  });

  it("refuses --prompt when --task leaves out the chat", () => {
    const result = evalWith("--task", "triage", "--prompt", "workbot/system@1");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error: --prompt scores the chat/);
  });

  it("chooses the cases before it makes a model, so an empty choice needs no key", () => {
    // The test's model keys are empty: making any model would fail first.
    const result = evalWith("--task", "all", "--only", "no-such-case");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: No case matches --only no-such-case in chat, extract, triage\./,
    );
  });
});
