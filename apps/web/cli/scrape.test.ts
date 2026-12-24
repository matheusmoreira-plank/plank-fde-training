import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs the CLI as `pnpm scrape` does, with the model keys removed, so a
// message about a key means the model was built before the arguments were read.
function run(...args: string[]) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.endsWith("_API_KEY")) delete env[name];
  }
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/scrape.ts", ...args],
    { cwd: `${__dirname}/..`, env, encoding: "utf8" },
  );
}

describe("pnpm scrape", { timeout: 60_000 }, () => {
  it("names a bad URL before it builds the model", () => {
    const result = run("example.com");
    expect(result.stderr).toContain(`"example.com" isn't a URL.`);
    expect(result.stderr).not.toMatch(/key/i);
    expect(result.status).toBe(1);
  });

  it("refuses a private address", () => {
    const result = run("http://localhost:3000");
    expect(result.stderr).toContain("private network");
    expect(result.status).toBe(1);
  });

  it("prints the usage for --help and exits 0", () => {
    const result = run("--help");
    expect(result.stdout).toContain("Usage: pnpm scrape <url> [--pages n]");
    expect(result.status).toBe(0);
  });

  it("keeps the --pages message", () => {
    const result = run("https://example.com", "--pages", "0");
    expect(result.stderr).toContain(
      "--pages takes a whole number from 1 to 20",
    );
    expect(result.status).toBe(1);
  });
});
