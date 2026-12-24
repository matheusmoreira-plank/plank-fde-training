import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Runs the real program; every case stops at the argument parser, before a
// model or Chrome is touched.
function browse(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/browse.ts", ...args],
    { cwd: resolve(__dirname, ".."), encoding: "utf8", timeout: 60_000 },
  );
}

describe("pnpm browse arguments", { timeout: 60_000 }, () => {
  it("refuses --start followed by a flag, naming it", () => {
    const run = browse("Find it", "--start", "--steps", "5");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--start takes");
  });

  it("refuses --start with no value", () => {
    const run = browse("Find it", "--start");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--start takes");
  });

  it("refuses --start before --allow-writes instead of opening it as a file", () => {
    const run = browse("--start", "--allow-writes", "Find it");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--start takes");
  });

  it("refuses --steps with no value or a flag", () => {
    for (const args of [
      ["--start", "x.html", "Find it", "--steps"],
      ["--start", "x.html", "--steps", "--allow-writes", "Find it"],
    ]) {
      const run = browse(...args);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("--steps takes");
    }
  });

  it("prints the usage for --help and exits 0", () => {
    const run = browse("--help");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Usage: pnpm browse");
  });
});
