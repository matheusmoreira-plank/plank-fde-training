import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs the program with arguments that it must refuse before it reads the
// labels, opens the database or calls a model.
function calibrateWith(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/eval-calibrate.ts", ...args],
    { cwd: import.meta.dirname + "/..", encoding: "utf8", timeout: 25_000 },
  );
}

describe("pnpm eval:calibrate's arguments", () => {
  it("refuses an unknown flag, with the usage", () => {
    const result = calibrateWith("--collected", "20");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error:/);
    expect(result.stderr).toContain("Usage: pnpm eval:calibrate");
  });

  it.each(["0", "51", "twenty"])("refuses --collect %s", (n) => {
    const result = calibrateWith("--collect", n);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --collect is a whole number from 1 to 50/,
    );
  });
});
