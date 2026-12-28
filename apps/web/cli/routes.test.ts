import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs the program with the test's empty model keys, so no route can be
// measured and no model is called.
function routesWith(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/routes.ts", ...args],
    { cwd: import.meta.dirname + "/..", encoding: "utf8", timeout: 25_000 },
  );
}

describe("pnpm routes", () => {
  it("refuses an unknown flag with an error and the usage", () => {
    const result = routesWith("--tasks", "chat");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error:/);
    expect(result.stderr).toContain("Usage: pnpm routes");
  });

  it.each([
    ["--task", "summarize", /^Error: --task is chat, extract, triage/],
    ["--provider", "google", /^Error: --provider is anthropic, openai/],
    ["--runs", "0", /^Error: --runs is a whole number from 1 to 10/],
  ])("refuses %s %s", (flag, value, error) => {
    const result = routesWith(flag, value);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(error);
  });

  it('prints "no key" for a provider whose key is missing, and exits 0', () => {
    const result = routesWith("--task", "triage", "--provider", "openai");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^\| triage \| openai\/small \| [\w.-]+ \| no key \|/m,
    );
    expect(result.stdout).toMatch(
      /^\| triage \| openai\/large \| [\w.-]+ \| no key \|/m,
    );
    expect(result.stdout).not.toContain("anthropic/");
    expect(result.stdout).not.toContain("The run cost");
  });
});
