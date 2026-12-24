import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function run(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "cli/extract.ts", ...args],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, INIT_CWD: "" },
    },
  );
}

describe("pnpm extract", () => {
  it.each(["--help", "-h"])("%s prints the usage and exits 0", (flag) => {
    const result = run(flag);
    expect(result.stdout).toMatch(/^Usage: pnpm extract/);
    expect(result.status).toBe(0);
  });

  it("names a missing file", () => {
    const result = run("no-such-file.pdf", "--as", "invoice");
    expect(result.stderr).toContain("There is no file at ");
    expect(result.stderr).toContain("no-such-file.pdf.");
    expect(result.stderr).not.toContain("ENOENT");
    expect(result.status).toBe(1);
  });

  it("leaves the --as error unchanged", () => {
    const result = run("a.pdf", "--as", "memo");
    expect(result.stderr).toContain("--as takes");
    expect(result.status).toBe(1);
  });
});
