import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs the program as `pnpm knowledge:index` does, on the in-memory database
// and without the Voyage key, so nothing leaves the machine.
function run(...args: string[]) {
  // An undefined value leaves the name out of the child's environment.
  const env = {
    ...process.env,
    DATABASE_URL: "memory://",
    VOYAGE_API_KEY: undefined,
  };
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/index-knowledge.ts", ...args],
    { cwd: process.cwd(), env, encoding: "utf8", timeout: 60_000 },
  );
}

describe("knowledge:index", () => {
  it("prints usage for --help and indexes nothing", () => {
    const result = run("--help");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage");
    expect(result.stdout).not.toContain("Indexed");
  });

  it("exits 1 on any other argument", () => {
    const result = run("--force");
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("Indexed");
    expect(result.stderr).toContain("Usage");
  });

  it("indexes by words only on memory:// without a Voyage key", () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Indexed 52 documents .* by words only/);
  }, 60_000);
});
