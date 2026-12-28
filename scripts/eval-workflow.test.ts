import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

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
const jobs = Object.values(workflow.jobs);
const prJob = jobs.find((job) => job.if?.includes("pull_request"));
const nightly = jobs.find((job) => job !== prJob);
const runs = (job: Job | undefined) =>
  (job?.steps ?? []).map((step) => step.run ?? "").join("\n");

describe("eval workflow", () => {
  it("watches the prompt, tool, model, knowledge and eval paths", () => {
    expect(paths).toContain("apps/web/src/lib/system-prompt.ts");
    for (const p of [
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
    const comment = (prJob?.steps ?? []).find((s) =>
      s.run?.includes("<!-- workbot-eval -->"),
    );
    expect(comment?.if).toBe("always()");
    expect(comment?.run).toContain("gh ");
    expect(comment?.run).toContain("eval-report.md");
    expect(comment?.run).toMatch(/PATCH/);
    expect(comment?.env?.GH_TOKEN).toBe("${{ github.token }}");
    // The comment is the last step, so the eval's failure is the job's result.
    expect(prJob?.steps.at(-1)).toBe(comment);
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
    // A run queued behind another would otherwise check out the event's
    // commit, and its line would conflict with the first run's.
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
    // main can move during the suite: the line is rebased onto it and
    // pushed again, a bounded number of times, never forced.
    expect(commit?.run).toContain("for attempt in 1 2 3; do");
    expect(commit?.run).toContain("git rebase origin/main");
    expect(commit?.run).not.toMatch(/push[^\n]*(--force|-f\b)/);
    // The eval step comes first and is the last to fail the job.
    const names = nightly?.steps.map((s) => s.run ?? "") ?? [];
    expect(names.findIndex((r) => r.includes("pnpm eval"))).toBeLessThan(
      names.findIndex((r) => r.includes("scoreboard.jsonl")),
    );
  });

  it("gives each job the least permissions and its concurrency group", () => {
    expect(prJob?.permissions).toEqual({
      contents: "read",
      "pull-requests": "write",
    });
    expect(nightly?.permissions).toEqual({ contents: "write" });
    expect(prJob?.concurrency?.group).toContain(
      "github.event.pull_request.number",
    );
    expect(prJob?.concurrency?.["cancel-in-progress"]).toBe(true);
    expect(nightly?.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(nightly?.concurrency?.group).not.toBe(prJob?.concurrency?.group);
  });
});
