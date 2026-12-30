import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it, onTestFinished } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = ".github/workflows/eval.yml";

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  if?: string;
  needs?: string;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  concurrency?: { group: string; "cancel-in-progress": boolean | string };
  steps: Step[];
};
type Workflow = {
  on: {
    pull_request: { types: string[]; paths: string[] };
    schedule: { cron: string }[];
    workflow_dispatch: unknown;
  };
  jobs: Record<string, Job>;
};

const workflow = parse(readFileSync(path.join(ROOT, FILE), "utf8")) as Workflow;
const paths = workflow.on.pull_request.paths;
const prJob = workflow.jobs["pull-request"];
const commentJob = workflow.jobs.comment;
const nightly = workflow.jobs.nightly;
const runs = (job: Job | undefined) =>
  (job?.steps ?? []).map((step) => step.run ?? "").join("\n");

describe("eval workflow", () => {
  it("watches the prompt, tool, model, knowledge and eval paths", () => {
    expect(paths).toContain("apps/web/src/lib/system-prompt.ts");
    for (const p of [
      "apps/web/content/customers/**",
      "apps/web/content/defaults.json",
      "apps/web/src/lib/settings.ts",
      "apps/web/src/lib/customer.ts",
      "apps/web/src/lib/prompts.ts",
      "apps/web/src/lib/chat.ts",
      "apps/web/src/lib/intake.ts",
      "apps/web/src/lib/extract.ts",
      "apps/web/src/lib/documents.ts",
      "apps/web/src/lib/document-model.ts",
      "apps/web/src/lib/tools.ts",
      "apps/web/src/lib/tool.ts",
      "apps/web/src/lib/calculator.ts",
      "apps/web/src/lib/knowledge-tools.ts",
      "apps/web/src/lib/notes.ts",
      "apps/web/src/lib/web.ts",
      "apps/web/src/lib/github.ts",
      "apps/web/src/lib/ticket-tools.ts",
      "apps/web/src/lib/tickets.ts",
      "apps/web/src/lib/routing.ts",
      "apps/web/src/lib/providers.ts",
      "apps/web/content/knowledge/**",
      "apps/web/content/eval/**",
      "apps/web/src/lib/eval*.ts",
      "apps/web/cli/eval*.ts",
      ".github/workflows/eval.yml",
    ]) {
      expect(paths).toContain(p);
    }
  });

  it("names a file that exists for every path without a wildcard", () => {
    for (const p of paths.filter((p) => !p.includes("*"))) {
      expect(existsSync(path.join(ROOT, p)), p).toBe(true);
    }
  });

  it("runs the pull request job on this repository's branches only", () => {
    expect(workflow.on.pull_request.types).toEqual([
      "opened",
      "synchronize",
      "reopened",
    ]);
    expect(prJob?.if).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
  });

  it("lets a new push cancel the run before it, and no rerun cancel any", () => {
    // A first attempt joins the pull request's group; a rerun, of the run
    // or of the job alone, joins its own commit's, outside that group.
    const group = prJob?.concurrency?.group ?? "";
    expect(group).toMatch(
      /^eval-pr-\$\{\{ github\.event\.pull_request\.number \}\}/,
    );
    expect(group).toContain("github.run_attempt != '1'");
    expect(group).toContain(
      "format('-rerun-{0}', github.event.pull_request.head.sha)",
    );
    expect(prJob?.concurrency?.["cancel-in-progress"]).toBe(true);
  });

  it("sets up as ci.yml does and runs the smoke gate", () => {
    const steps = prJob?.steps ?? [];
    const uses = steps.map((s) => s.uses ?? "");
    expect(uses.some((u) => u.startsWith("actions/checkout@"))).toBe(true);
    expect(uses.some((u) => u.startsWith("pnpm/action-setup@"))).toBe(true);
    const node = steps.find((s) => s.uses?.startsWith("actions/setup-node@"));
    expect(node?.with).toMatchObject({ "node-version": 24, cache: "pnpm" });
    expect(runs(prJob)).toContain("pnpm install --frozen-lockfile");
    const evalStep = steps.find((s) => s.run?.includes("pnpm eval"));
    expect(evalStep?.run).toContain(
      'pnpm eval --task all --smoke --gate --report "$RUNNER_TEMP/eval-report.md"',
    );
    expect(evalStep?.env?.ANTHROPIC_API_KEY).toBe(
      "${{ secrets.ANTHROPIC_API_KEY }}",
    );
    expect(evalStep?.env?.DATABASE_URL).toBe("memory://");
  });

  it("posts the report in one updated comment, whatever the result", () => {
    // The eval job keeps the report, whatever the gate said, and its
    // failure stays the job's result.
    const steps = prJob?.steps ?? [];
    const report = steps.find((s) => s.run?.includes("WORKBOT_EVAL_REPORT"));
    expect(report?.if).toBe("always()");
    expect(report?.run).toContain("eval-report.md");
    expect(report?.run).toContain("$GITHUB_OUTPUT");
    expect(prJob?.outputs?.report).toBe("${{ steps.report.outputs.report }}");
    // No step after the eval can fail the job but by its own error: each
    // runs always, and the eval's failure stays the job's result.
    const evalAt = steps.findIndex((s) => s.run?.includes("pnpm eval"));
    for (const step of steps.slice(evalAt + 1))
      expect(step.if).toBe("always()");
    // The comment job posts it, after the eval whatever its result, only
    // while the run's commit is the head: a fork's eval job is skipped, and
    // a stale rerun's comment job never joins the comment group.
    expect(commentJob?.needs).toBe("pull-request");
    expect(commentJob?.if).toBe(
      "always() && needs.pull-request.outputs.current == 'true'",
    );
    expect(prJob?.outputs?.current).toBe("${{ steps.head.outputs.current }}");
    const head = steps.at(-1);
    expect(head?.run).toContain('pulls/$PR" --jq .head.sha');
    expect(head?.run).toContain('echo "current=true" >> "$GITHUB_OUTPUT"');
    const comment = commentJob?.steps.find((s) =>
      s.run?.includes("<!-- workbot-eval -->"),
    );
    expect(comment?.env?.REPORT).toBe(
      "${{ needs.pull-request.outputs.report }}",
    );
    expect(comment?.run).toContain("gh ");
    expect(comment?.run).toMatch(/PATCH/);
    // The lookup stands alone, so a failed one stops the step under bash -e
    // instead of reading as no comment, through a pipe, and posting another.
    expect(comment?.run).toMatch(/^\s*ids=\$\(gh api --paginate /m);
    expect(comment?.run).not.toMatch(/gh api --paginate[^)]*\|\s*head/);
    // Only the Actions bot's own comment: anyone can type the marker.
    expect(comment?.run).toContain('.user.login == "github-actions[bot]"');
    expect(comment?.env?.GH_TOKEN).toBe("${{ github.token }}");
    // A run started again after a newer push posts nothing over the
    // current head's verdict.
    expect(comment?.env?.HEAD_SHA).toBe(
      "${{ github.event.pull_request.head.sha }}",
    );
    expect(comment?.run).toContain('pulls/$PR" --jq .head.sha');
    expect(comment?.run?.indexOf("HEAD_SHA")).toBeLessThan(
      comment?.run?.indexOf("PATCH") ?? -1,
    );
  });

  it("posts one pull request's reports one at a time", () => {
    // A first attempt and a rerun of the same head can run at once, in
    // different eval groups: their lookups and posts must not interleave.
    expect(commentJob?.concurrency?.group).toBe(
      "eval-comment-${{ github.event.pull_request.number }}",
    );
    expect(commentJob?.concurrency?.["cancel-in-progress"]).toBe(false);
  });

  it("runs the nightly job on a schedule and by hand", () => {
    expect(workflow.on.schedule).toEqual([{ cron: "0 3 * * *" }]);
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(runs(nightly)).toContain("pnpm eval --task all --gate --record");
    const evalStep = nightly?.steps.find((s) => s.run?.includes("pnpm eval"));
    expect(evalStep?.env?.ANTHROPIC_API_KEY).toBe(
      "${{ secrets.ANTHROPIC_API_KEY }}",
    );
    expect(evalStep?.env?.DATABASE_URL).toBe("memory://");
  });

  it("checks out main's tip when the nightly job starts", () => {
    const checkout = nightly?.steps.find((s) =>
      s.uses?.startsWith("actions/checkout"),
    );
    expect(checkout?.with?.ref).toBe("main");
  });

  it("commits the scoreboard to main as the bot, whatever the gate said", () => {
    const commit = nightly?.steps.find((s) =>
      s.run?.includes("scoreboard.jsonl"),
    );
    expect(commit?.if).toBe("always()");
    expect(commit?.run).toContain("github-actions[bot]");
    expect(commit?.run).toContain("Record the nightly evals at");
    expect(commit?.run).toContain("git push origin HEAD:main");
    // A bounded number of attempts, never forced.
    expect(commit?.run).toContain("for attempt in 1 2 3; do");
    expect(commit?.run).not.toMatch(/push[^\n]*(--force|-f\b)/);
    // The eval step comes first and is the last to fail the job.
    const names = nightly?.steps.map((s) => s.run ?? "") ?? [];
    expect(names.findIndex((r) => r.includes("pnpm eval"))).toBeLessThan(
      names.findIndex((r) => r.includes("scoreboard.jsonl")),
    );
  });

  describe("the nightly commit step, run against a local remote", () => {
    const BOARD = "apps/web/content/eval/scoreboard.jsonl";
    // Lines as pnpm eval --record writes them, each with the time it was
    // recorded, which orders the board.
    const BASE = '{"at":"2026-12-29T03:00:00.000Z","a":1}';
    const OTHER = '{"at":"2026-12-29T03:10:00.000Z","run":"other"}';
    const MINE = '{"at":"2026-12-29T03:20:00.000Z","run":"mine"}';
    const NEWER = '{"at":"2026-12-29T03:30:00.000Z","run":"newer"}';
    const step = nightly?.steps.find((s) => s.run?.includes(BOARD))?.run ?? "";
    // No global or system Git config, so a developer's commit signing or
    // hooks can't reach the fixture's commits or the step's.
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        { cwd, encoding: "utf8", env: gitEnv },
      );

    // A remote whose main holds the board, a shallow clone of it as
    // actions/checkout makes, and a commit that lands on main while the
    // suite runs. The clone's board then gets this run's line, and the step
    // runs as Actions runs it, under bash -e.
    function rehearse(board: string, meanwhile: (seed: string) => void) {
      const dir = mkdtempSync(path.join(tmpdir(), "eval-nightly-"));
      // The remote and its 2 clones go with the test, passed or failed.
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
      const remote = path.join(dir, "remote.git");
      git(dir, "init", "-q", "--bare", "-b", "main", remote);
      const seed = path.join(dir, "seed");
      git(dir, "clone", "-q", remote, seed);
      mkdirSync(path.dirname(path.join(seed, BOARD)), { recursive: true });
      writeFileSync(path.join(seed, BOARD), board);
      git(seed, "add", "-A");
      git(seed, "commit", "-qm", "base");
      git(seed, "push", "-q", "origin", "main");
      const ci = path.join(dir, "ci");
      git(dir, "clone", "-q", "--depth", "1", `file://${remote}`, ci);
      meanwhile(seed);
      git(seed, "push", "-q", "origin", "main");
      const file = path.join(ci, BOARD);
      const text = readFileSync(file, "utf8");
      writeFileSync(
        file,
        `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${MINE}\n`,
      );
      const result = spawnSync("bash", ["-e", "-c", step], {
        cwd: ci,
        encoding: "utf8",
        env: gitEnv,
      });
      return {
        status: result.status,
        board: git(dir, "--git-dir", remote, "show", `main:${BOARD}`),
        subject: git(
          dir,
          "--git-dir",
          remote,
          "log",
          "-1",
          "--format=%s",
          "main",
        ),
      };
    }

    it("appends after a line another run pushed meanwhile", () => {
      const result = rehearse(`${BASE}\n`, (seed) => {
        writeFileSync(path.join(seed, BOARD), `${BASE}\n${OTHER}\n`);
        git(seed, "commit", "-qam", "another run");
      });
      expect(result.status).toBe(0);
      expect(result.board).toBe(`${BASE}\n${OTHER}\n${MINE}\n`);
      expect(result.subject).toMatch(
        /^Record the nightly evals at [0-9a-f]{7}/,
      );
    });

    it("adds no line twice when the board had no final newline", () => {
      const result = rehearse(BASE, (seed) => {
        writeFileSync(path.join(seed, "other.txt"), "x\n");
        git(seed, "add", "other.txt");
        git(seed, "commit", "-qm", "main moved");
      });
      expect(result.status).toBe(0);
      expect(result.board).toBe(`${BASE}\n${MINE}\n`);
    });

    it("puts its line before a newer run's that was pushed first", () => {
      // The gate compares with the last line, which must be the latest run.
      const result = rehearse(`${BASE}\n`, (seed) => {
        writeFileSync(path.join(seed, BOARD), `${BASE}\n${NEWER}\n`);
        git(seed, "commit", "-qam", "a newer run");
      });
      expect(result.status).toBe(0);
      expect(result.board).toBe(`${BASE}\n${MINE}\n${NEWER}\n`);
    });
  });

  it("gives each job the least permissions and its concurrency group", () => {
    expect(prJob?.permissions).toEqual({
      contents: "read",
      "pull-requests": "read",
    });
    expect(commentJob?.permissions).toEqual({ "pull-requests": "write" });
    expect(nightly?.permissions).toEqual({ contents: "write" });
    expect(prJob?.concurrency?.group).toContain(
      "github.event.pull_request.number",
    );
    expect(prJob?.concurrency?.["cancel-in-progress"]).toBe(true);
    // A concurrency group keeps one pending run and replaces it with the
    // next, so the nightly job has none: its runs each replay their lines.
    expect(nightly?.concurrency).toBeUndefined();
  });
});
