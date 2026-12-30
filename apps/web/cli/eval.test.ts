import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      /^Error: --task is chat, extract, triage, security or all, not "summarize"/,
    );
  });

  it("refuses --prompt when --task leaves out the chat", () => {
    const result = evalWith("--task", "triage", "--prompt", "workbot/system@1");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error: --prompt scores the chat/);
  });

  it("refuses --prompt when the choice keeps no chat case", () => {
    const result = evalWith(
      "--task",
      "all",
      "--only",
      "invoice",
      "--prompt",
      "workbot/system@1",
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --prompt scores the chat, and the choice keeps no chat case\./,
    );
  });

  it("chooses the cases before it makes a model, so an empty choice needs no key", () => {
    // The test's model keys are empty: making any model would fail first.
    const result = evalWith("--task", "all", "--only", "no-such-case");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: No case matches --only no-such-case in chat, extract, triage, security\./,
    );
  });

  it("exits 1 when every run of a task failed, as it measured nothing", () => {
    // A rehearsed outage fails each call before the network, so the key is
    // never sent.
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "cli/eval.ts",
        "--task",
        "triage",
        "--only",
        "it-low",
        "--runs",
        "1",
      ],
      {
        cwd: import.meta.dirname + "/..",
        encoding: "utf8",
        env: {
          ...process.env,
          ANTHROPIC_API_KEY: "never-sent",
          OUTAGE: "anthropic",
        },
        timeout: 60_000,
      },
    );
    expect(result.stdout).toContain("Failed runs: 1.");
    expect(result.stderr).toContain(
      "Error: every run of triage failed, so it measured nothing.",
    );
    expect(result.status).toBe(1);
  }, 60_000);

  it("ends a gated run whose runs failed with 2, inconclusive, not a fail", () => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "cli/eval.ts",
        "--task",
        "triage",
        "--only",
        "it-low",
        "--runs",
        "1",
        "--gate",
      ],
      {
        cwd: import.meta.dirname + "/..",
        encoding: "utf8",
        env: {
          ...process.env,
          ANTHROPIC_API_KEY: "never-sent",
          OUTAGE: "anthropic",
        },
        timeout: 60_000,
      },
    );
    expect(result.stdout).toContain("Gate: INCONCLUSIVE.");
    expect(result.stdout).toContain(
      "- triage: 1 run failed, so the gate couldn't check it: run it again.",
    );
    expect(result.status).toBe(2);
  }, 60_000);

  it("ends a gated run that couldn't set up with 2, as it gave no verdict", () => {
    // The test's model keys are empty, so the triage model can't be made.
    const result = evalWith("--task", "triage", "--only", "it-low", "--gate");
    expect(result.stdout).toMatch(/^- triage: it couldn't run: .*isn't set/m);
    expect(result.status).toBe(2);
  });

  it("refuses to record a part of a set with --only", () => {
    const result = evalWith("--only", "refund-share", "--record");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Error: --record keeps the full suite or the smoke subset whole/,
    );
  });

  it("writes an inconclusive report when a gated run couldn't set up", () => {
    const report = join(
      mkdtempSync(join(tmpdir(), "eval-report-")),
      "report.md",
    );
    const result = evalWith(
      "--task",
      "triage",
      "--only",
      "it-low",
      "--gate",
      "--report",
      report,
    );
    expect(result.status).toBe(2);
    const text = readFileSync(report, "utf8");
    expect(text).toContain("**INCONCLUSIVE**");
    expect(text).toMatch(/- .*isn't set/);
  });

  it("gives the gate's verdict, inconclusive, when no task could run", () => {
    // The test's model keys are empty, so no task's model can be made.
    const result = evalWith("--task", "all", "--smoke", "--gate");
    expect(result.status).toBe(2);
    expect(result.stdout).toContain("Gate: INCONCLUSIVE.");
    for (const task of ["chat", "extract", "triage"]) {
      expect(result.stdout).toMatch(
        new RegExp(`^- ${task}: it couldn't run: `, "m"),
      );
    }
  });

  it("exits 2 with its report on a flag error under --gate", () => {
    const report = join(
      mkdtempSync(join(tmpdir(), "eval-report-")),
      "report.md",
    );
    const result = evalWith("--gate", "--report", report, "--unknown");
    expect(result.status).toBe(2);
    expect(readFileSync(report, "utf8")).toContain("**INCONCLUSIVE**");
  });

  it("writes the inconclusive report without --gate too", () => {
    const report = join(
      mkdtempSync(join(tmpdir(), "eval-report-")),
      "report.md",
    );
    const result = evalWith("--report", report, "--unknown");
    expect(result.status).toBe(1);
    expect(readFileSync(report, "utf8")).toContain("**INCONCLUSIVE**");
  });

  it.each(["--gate", "-h"])(
    "writes no file named after a flag, %s, given as the report's path",
    (flag) => {
      const dir = mkdtempSync(join(tmpdir(), "eval-report-"));
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          join(import.meta.dirname, "eval.ts"),
          "--report",
          flag,
        ],
        {
          cwd: import.meta.dirname + "/..",
          encoding: "utf8",
          env: { ...process.env, INIT_CWD: dir },
          timeout: 25_000,
        },
      );
      expect(result.status).not.toBe(0);
      expect(readdirSync(dir)).toEqual([]);
    },
  );

  it("still writes a report named after a dash with --report=", () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-report-"));
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(import.meta.dirname, "eval.ts"),
        "--report=-h",
        "--unknown",
      ],
      {
        cwd: import.meta.dirname + "/..",
        encoding: "utf8",
        env: { ...process.env, INIT_CWD: dir },
        timeout: 25_000,
      },
    );
    expect(result.status).toBe(1);
    expect(readFileSync(join(dir, "-h"), "utf8")).toContain("**INCONCLUSIVE**");
  });

  it("keeps the gate's exit code 2 through the root's pnpm eval", () => {
    // pnpm's --filter turns a script's exit code into 1; the root's script
    // runs in the app's folder instead, so 2 reaches the caller.
    const result = spawnSync("pnpm", ["eval", "--gate", "--unknown"], {
      cwd: join(import.meta.dirname, "..", "..", ".."),
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.status).toBe(2);
  }, 60_000);
});
