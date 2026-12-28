// The fleet: many coding agents at once, each on one task from
// docs/fleet-tasks.md, in a git worktree on this machine (local) or a Claude
// Code session on the web (cloud), and a merge queue that reviews, merges in
// batches and checks the branch after each one.
//
//   node scripts/fleet.mjs file docs/fleet-tasks.md   one issue per task
//   node scripts/fleet.mjs dispatch --local 6 --cloud 12
//   node scripts/fleet.mjs status                     a row per task
//   node scripts/fleet.mjs merge --batch 6            review, merge, check
//   node scripts/fleet.mjs run                        all 3, every 2 minutes
//   node scripts/fleet.mjs report                     merges per hour, ...
//
// The state lives in the issues and pull requests on GitHub, plus .fleet.json
// at the root (git ignores it): each task's issue, lane, process or cloud
// session, and the head commit the queue last reviewed. The pull requests go
// into --base (day-22 by default), which the root checkout must have checked
// out: a cloud session clones the remote at the current branch, and the queue
// checks the branch there after each batch.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  brief,
  collectionOf,
  gateOf,
  issueBody,
  overlaps,
  parseTasks,
  report,
  verdictOf,
} from "./fleet-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const STATE_FILE = path.join(ROOT, ".fleet.json");
const FLEET_DIR = path.join(ROOT, "..", "workbot-fleet");
const LOGS = path.join(FLEET_DIR, "logs");
const TASKS_FILE = path.join(ROOT, "docs", "fleet-tasks.md");
const MODEL = "sonnet";
// The Claude Code that runs every session, for the pull requests' Session lines.
const CLAUDE_VERSION = (() => {
  try {
    return execFileSync("claude", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return "(version unknown)";
  }
})();
// A cloud session with no branch after this long has failed.
const CLOUD_TIMEOUT_MINUTES = 90;

// What a local agent may run without asking. Edits are allowed by
// --permission-mode acceptEdits; a force push is never allowed.
const AGENT_TOOLS = [
  "Read",
  "Glob",
  "Grep",
  "Edit",
  "Write",
  "Bash(pnpm *)",
  "Bash(git *)",
  "Bash(gh pr create *)",
  "Bash(gh pr view *)",
  "Bash(gh issue view *)",
  "Bash(ls *)",
];
const AGENT_DENIED = ["Bash(git push --force*)", "Bash(git push -f*)"];
// The reviewers only read: the skill fans out to its 4 agents, which read the
// diff, the issue and the code.
const REVIEW_TOOLS = [
  "Agent",
  "Read",
  "Glob",
  "Grep",
  "Bash(gh pr diff *)",
  "Bash(gh pr view *)",
  "Bash(gh issue view *)",
  "Bash(git diff *)",
  "Bash(git log *)",
  "Bash(git show *)",
  "Bash(ls *)",
];

/**
 * @typedef {object} TaskState
 * @property {number} issue
 * @property {string} title
 * @property {string} createdAt
 * @property {"local" | "cloud" | undefined} [lane]
 * @property {string} [startedAt]
 * @property {number} [pid]
 * @property {string} [sessionId]
 * @property {string} [cloudUrl]
 * @property {number} [pr]
 * @property {string} [reviewedHead]
 * @property {string} [approvedHead] the head an approving review saw, until it merges
 * @property {string} [pendingFix] a fix's brief, kept while its session hasn't started
 * @property {string} [fixSessionId]
 * @property {number} [bodyCheckedPr] the pull request whose "Generated with" line was checked
 * @property {number} [reviews]
 * @property {number} [fixes]
 * @property {number} [fixPid]
 * @property {number} [startFailures]
 * @property {string} [failed]
 * @property {string} [needsPerson]
 * @property {string} [mergedAt]
 * @property {string} [mergeCommit]
 * @property {boolean} [reverted]
 * @property {string} [revertedAt]
 *
 * @typedef {object} State
 * @property {string} base
 * @property {string} [tasksFile] the task file the issues were filed from
 * @property {string[]} [pendingBatch] merged tasks whose batch check hasn't passed
 * @property {Record<string, TaskState>} tasks by task id, such as F-01
 * @property {Array<{ at: string, prs: number[], passed: boolean, eval?: number, log: string }>} checks
 * @property {Array<{ at: string, pr: number, commit: string }>} reverts
 */

/** @returns {State} */
function load() {
  if (!existsSync(STATE_FILE))
    return { base: "day-22", tasks: {}, checks: [], reverts: [] };
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}

/** @param {State} state */
function save(state) {
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * Runs a command and returns its output, or throws with its error output.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, input?: string, env?: NodeJS.ProcessEnv, timeout?: number, stdinFile?: string }} [options]
 * @returns {string}
 */
function run(command, args, options = {}) {
  const stdin =
    options.stdinFile === undefined
      ? undefined
      : openSync(options.stdinFile, "r");
  try {
    return execFileSync(command, args, {
      cwd: options.cwd ?? ROOT,
      input: options.input,
      env: options.env,
      timeout: options.timeout,
      encoding: "utf8",
      stdio: [stdin ?? "pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    if (stdin !== undefined) closeSync(stdin);
  }
}

/**
 * @param {string[]} args
 * @returns {unknown}
 */
function ghJson(args) {
  return JSON.parse(run("gh", args));
}

// The calling Claude Code session's variables, which a nested claude would
// read as its own.
function agentEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (name === "CLAUDECODE") continue;
    if (name.startsWith("CLAUDE_") && name !== "CLAUDE_CONFIG_DIR") continue;
    env[name] = value;
  }
  return env;
}

/**
 * @param {string[]} argv
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
function flag(argv, name, fallback) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(argv[index + 1]);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `--${name} takes a whole number, not "${argv[index + 1]}".`,
    );
  }
  return value;
}

/** @param {number} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// One process changes the state at a time: dispatch, merge and run take a
// lock file, which a process that died leaves for the next to take over.
const LOCK_FILE = path.join(ROOT, ".fleet.lock");
let locked = false;
function holdLock() {
  if (locked) return;
  if (existsSync(LOCK_FILE)) {
    const holder = Number(readFileSync(LOCK_FILE, "utf8"));
    if (Number.isInteger(holder) && holder !== process.pid && alive(holder)) {
      throw new Error(
        `Another fleet process (${holder}) is changing the state.`,
      );
    }
  }
  writeFileSync(LOCK_FILE, String(process.pid));
  locked = true;
  process.once("exit", () => {
    if (
      existsSync(LOCK_FILE) &&
      readFileSync(LOCK_FILE, "utf8") === String(process.pid)
    ) {
      rmSync(LOCK_FILE);
    }
  });
}

function now() {
  return new Date().toISOString();
}

/** @param {string | undefined} since */
function minutesSince(since) {
  return since === undefined
    ? 0
    : Math.round((Date.now() - Date.parse(since)) / 60_000);
}

/** @param {number} issue */
function branchOf(issue) {
  return `fleet/${issue}`;
}

/**
 * The root checkout the queue merges and checks in: on the base branch, with
 * nothing uncommitted, and not ahead of the remote, so a check tests only
 * what was merged and a revert pushes only itself.
 *
 * @param {State} state
 */
function assertRoot(state) {
  const current = run("git", ["branch", "--show-current"]).trim();
  if (current !== state.base) {
    throw new Error(`The root checkout is on ${current}, not ${state.base}.`);
  }
  if (run("git", ["status", "--porcelain"]).trim() !== "") {
    throw new Error("The root checkout has uncommitted changes.");
  }
  run("git", ["fetch", "-q", "origin", state.base]);
  try {
    run("git", ["merge-base", "--is-ancestor", "HEAD", `origin/${state.base}`]);
  } catch {
    throw new Error(
      `The root checkout has commits that origin/${state.base} doesn't.`,
    );
  }
  run("git", ["merge", "-q", "--ff-only", `origin/${state.base}`]);
}

/** @param {State} state */
function tasksById(state) {
  const file = path.resolve(ROOT, state.tasksFile ?? TASKS_FILE);
  return new Map(
    parseTasks(readFileSync(file, "utf8")).map((task) => [task.id, task]),
  );
}

// The logs folder and the empty MCP config every session uses, whichever
// lane starts first.
function ensureFleetDir() {
  mkdirSync(LOGS, { recursive: true });
  writeFileSync(path.join(FLEET_DIR, "no-mcp.json"), '{"mcpServers":{}}\n');
}

/**
 * Starts a detached claude session, and resolves once it has started, or
 * rejects when the program can't start at all.
 *
 * @param {string[]} args
 * @param {string} cwd
 * @param {string} logFile
 * @returns {Promise<number>} its process id
 */
function spawnSession(args, cwd, logFile) {
  return new Promise((resolve, reject) => {
    const log = openSync(logFile, "a");
    const child = spawn("claude", args, {
      cwd,
      env: agentEnv(),
      detached: true,
      stdio: ["ignore", log, log],
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve(/** @type {number} */ (child.pid));
    });
  });
}

// ---- file ---------------------------------------------------------------

/**
 * @param {State} state
 * @param {string} file
 */
function fileIssues(state, file) {
  const tasks = parseTasks(readFileSync(path.resolve(ROOT, file), "utf8"));
  const clashes = overlaps(tasks);
  if (clashes.size > 0) {
    const lines = [...clashes].map(
      ([changed, ids]) => `${changed}: ${ids.join(", ")}`,
    );
    throw new Error(
      `These files are changed by more than one task:\n${lines.join("\n")}`,
    );
  }
  run("gh", [
    "label",
    "create",
    "fleet",
    "--color",
    "5319e7",
    "--description",
    "A task for the agent fleet",
    "--force",
  ]);
  holdLock();
  state.tasksFile = path.relative(ROOT, path.resolve(ROOT, file));
  // An issue filed by an earlier run carries its task's marker, so a rerun
  // files only the missing ones.
  const existing =
    /** @type {Array<{ number: number, body: string, createdAt: string, title: string }>} */ (
      ghJson([
        "issue",
        "list",
        "--label",
        "fleet",
        "--state",
        "all",
        "--limit",
        "200",
        "--json",
        "number,body,createdAt,title",
      ])
    );
  for (const task of tasks) {
    const found = existing.find((issue) =>
      issue.body.includes(`<!-- fleet ${task.id} -->`),
    );
    if (found !== undefined) {
      state.tasks[task.id] ??= {
        issue: found.number,
        title: found.title,
        createdAt: found.createdAt,
      };
      continue;
    }
    const url = run(
      "gh",
      [
        "issue",
        "create",
        "--title",
        `${task.id} ${task.title}`,
        "--label",
        "fleet",
        "--body-file",
        "-",
      ],
      {
        input: issueBody(task),
      },
    ).trim();
    const number = Number(url.split("/").at(-1));
    state.tasks[task.id] = {
      issue: number,
      title: `${task.id} ${task.title}`,
      createdAt: now(),
    };
    save(state);
    console.log(`${task.id} #${number}`);
  }
  save(state);
  console.log(`${Object.keys(state.tasks).length} tasks filed.`);
}

// ---- dispatch -----------------------------------------------------------

/**
 * @param {State} state
 * @param {string} id
 * @param {import("./fleet-lib.mjs").Task} task
 */
async function startLocal(state, id, task) {
  const entry = state.tasks[id];
  const branch = branchOf(entry.issue);
  const tree = path.join(FLEET_DIR, String(entry.issue));
  run("git", ["fetch", "-q", "origin", state.base]);
  if (!existsSync(tree)) {
    run("git", [
      "worktree",
      "add",
      "-q",
      "-B",
      branch,
      tree,
      `origin/${state.base}`,
    ]);
  }
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
    cwd: tree,
    timeout: 600_000,
  });
  const sessionId = randomUUID();
  const pid = await spawnSession(
    [
      "-p",
      brief({
        task,
        issue: entry.issue,
        branch,
        base: state.base,
        lane: "local",
        sessionId,
      }),
      "--model",
      MODEL,
      "--session-id",
      sessionId,
      "--permission-mode",
      "acceptEdits",
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--mcp-config",
      path.join(FLEET_DIR, "no-mcp.json"),
      "--allowedTools",
      ...AGENT_TOOLS,
      "--disallowedTools",
      ...AGENT_DENIED,
    ],
    tree,
    path.join(LOGS, `${entry.issue}.log`),
  );
  Object.assign(entry, { lane: "local", startedAt: now(), pid, sessionId });
}

/**
 * @param {State} state
 * @param {string} id
 * @param {import("./fleet-lib.mjs").Task} task
 */
function startCloud(state, id, task) {
  const entry = state.tasks[id];
  // A cloud session clones the remote at the current branch.
  assertRoot(state);
  // claude --cloud wants a terminal, which script provides.
  const output = run(
    "script",
    [
      "-q",
      "/dev/null",
      "claude",
      "--cloud",
      brief({
        task,
        issue: entry.issue,
        branch: branchOf(entry.issue),
        base: state.base,
        lane: "cloud",
      }),
      "--model",
      MODEL,
    ],
    // script needs a file for its input: from a pipe it fails with
    // "tcgetattr/ioctl: Operation not supported on socket".
    { env: agentEnv(), timeout: 180_000, stdinFile: "/dev/null" },
  );
  const url = /https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/.exec(
    output,
  )?.[0];
  if (url === undefined) {
    throw new Error(
      `claude --cloud printed no session: ${output.replace(new RegExp(String.fromCharCode(27) + "\\[[0-9;?<>]*[a-zA-Z]", "g"), "").slice(-300)}`,
    );
  }
  Object.assign(entry, { lane: "cloud", startedAt: now(), cloudUrl: url });
}

/**
 * The open and merged pull requests into the base, by head branch.
 *
 * @param {State} state
 */
function pullRequests(state) {
  const prs =
    /** @type {Array<{ number: number, headRefName: string, headRefOid: string, state: string, mergedAt: string | null, statusCheckRollup: Array<{ name?: string, context?: string, conclusion?: string, state?: string, status?: string }> }>} */ (
      ghJson([
        "pr",
        "list",
        "--base",
        state.base,
        "--state",
        "all",
        "--limit",
        "200",
        "--json",
        "number,headRefName,headRefOid,state,mergedAt,statusCheckRollup",
      ])
    );
  // A branch can carry more than one pull request, such as a closed one and
  // its successor: the open one counts first, then a merged one.
  const rank = (/** @type {string} */ prState) =>
    prState === "OPEN" ? 0 : prState === "MERGED" ? 1 : 2;
  const byBranch = new Map();
  for (const pr of [...prs].sort((a, b) => rank(b.state) - rank(a.state))) {
    byBranch.set(pr.headRefName, pr);
  }
  return /** @type {Map<string, (typeof prs)[number]>} */ (byBranch);
}

/** @param {string} branch */
function remoteHasBranch(branch) {
  return run("git", ["ls-remote", "--heads", "origin", branch]).trim() !== "";
}

/**
 * Opens the pull request for a branch an agent pushed without one.
 *
 * @param {State} state
 * @param {TaskState} entry
 */
function openPullRequest(state, entry) {
  const branch = branchOf(entry.issue);
  const session =
    entry.lane === "cloud"
      ? `- Claude Code on the web, ${MODEL}: ${entry.cloudUrl}`
      : `- Claude Code ${CLAUDE_VERSION} (local, claude -p), ${MODEL}: session ${entry.sessionId}`;
  const log =
    entry.lane === "cloud"
      ? `the session's page, ${entry.cloudUrl}`
      : `its log, ../workbot-fleet/logs/${entry.issue}.log`;
  const body = [
    `## Brief\n\nCloses #${entry.issue}`,
    "## Plan\n\nThe agent's commit describes the change; the issue holds the criteria.",
    `## Session\n\n${session}`,
    `## Checks\n\nUnverified here: the dispatcher opened this pull request when the branch appeared. The brief asked the agent for the test first, then lint, typecheck, tests and the format check; what it ran is in ${log}. CI and the fleet's review check it next.`,
  ].join("\n\n");
  const subject = run("git", [
    "log",
    "-1",
    "--format=%s",
    `origin/${branch}`,
  ]).trim();
  const url = run(
    "gh",
    [
      "pr",
      "create",
      "--base",
      state.base,
      "--head",
      branch,
      "--title",
      subject || entry.title,
      "--body-file",
      "-",
    ],
    { input: body },
  ).trim();
  entry.pr = Number(url.split("/").at(-1));
}

// Claude Code's own line, which this repository's pull requests leave out.
// Only the footer that ends the body, so a body that mentions or quotes it
// elsewhere, as in a code example, stays as it is.
const GENERATED_LINE =
  /(?:^|\r?\n)[ \t]*🤖 Generated with \[Claude Code\]\(https:\/\/claude\.com\/claude-code\)\s*$/;

/**
 * Removes Claude Code's "Generated with" line from an agent's pull request,
 * once per pull request.
 *
 * @param {number} pr
 * @param {TaskState} entry
 */
function cleanBody(pr, entry) {
  try {
    const { body } = /** @type {{ body: string }} */ (
      ghJson(["pr", "view", String(pr), "--json", "body"])
    );
    if (GENERATED_LINE.test(body)) {
      run("gh", ["pr", "edit", String(pr), "--body-file", "-"], {
        input: body.replace(GENERATED_LINE, "").trimEnd() + "\n",
      });
    }
    entry.bodyCheckedPr = pr;
  } catch (error) {
    console.log(
      `#${pr}: its body couldn't be checked: ${error instanceof Error ? error.message : error}`,
    );
  }
}

/**
 * Whether a task's issue is closed, asked of GitHub now: a closed issue
 * calls its task off, whatever the queue last saw.
 *
 * @param {number} issue
 */
function isClosed(issue) {
  return (
    run("gh", [
      "issue",
      "view",
      String(issue),
      "--json",
      "state",
      "--jq",
      ".state",
    ]).trim() === "CLOSED"
  );
}

/**
 * Brings each task's state up to date with its process and GitHub.
 *
 * @param {State} state
 */
function refresh(state) {
  holdLock();
  run("git", ["fetch", "-q", "origin", "--prune"]);
  const prs = pullRequests(state);
  const openIssues = new Set(
    /** @type {Array<{ number: number }>} */ (
      ghJson([
        "issue",
        "list",
        "--label",
        "fleet",
        "--state",
        "open",
        "--limit",
        "200",
        "--json",
        "number",
      ])
    ).map((issue) => issue.number),
  );
  for (const entry of Object.values(state.tasks)) {
    const branch = branchOf(entry.issue);
    const pr = prs.get(branch);
    if (pr !== undefined) {
      entry.pr = pr.number;
      // Per pull request, as a branch can get a new one.
      if (pr.state === "OPEN" && entry.bodyCheckedPr !== pr.number)
        cleanBody(pr.number, entry);
      // A reverted task stays reverted, though its pull request is merged.
      if (pr.mergedAt !== null && !entry.reverted)
        entry.mergedAt ??= pr.mergedAt;
      if (pr.state === "CLOSED") {
        entry.needsPerson ??= `#${pr.number} was closed without merging`;
      }
      // An open pull request whose issue closed, as when its agent opened it
      // after the task was called off, is left for a person, never merged.
      if (
        pr.state === "OPEN" &&
        !entry.mergedAt &&
        entry.needsPerson === undefined &&
        collectionOf(entry, openIssues, isClosed) === "closed"
      ) {
        entry.needsPerson = `#${entry.issue} is closed, so #${pr.number} is left for a person`;
      }
      continue;
    }
    // A task that failed is done, so its issue isn't asked about again.
    if (entry.failed !== undefined) continue;
    // A task that merged, or whose issue closed, is done: a branch pushed
    // after it gets no pull request. A closed one fails, so it frees its
    // slot and the loop can end, and the board shows it for a person.
    const collection = collectionOf(entry, openIssues, isClosed);
    if (collection === "closed") {
      // Failed, so it frees its slot, and for a person, so a pull request
      // its agent opens late is never reviewed or merged by the queue.
      const reason = `#${entry.issue} was closed before its pull request`;
      entry.failed ??= reason;
      entry.needsPerson ??= reason;
    }
    if (collection !== "collect") continue;
    if (entry.lane === undefined) continue;
    const running =
      entry.lane === "local"
        ? entry.pid !== undefined && alive(entry.pid)
        : minutesSince(entry.startedAt) < CLOUD_TIMEOUT_MINUTES;
    if (remoteHasBranch(branch) && (!running || entry.lane === "cloud")) {
      // Asked again now: the open issues are a snapshot from the start of
      // refresh(), and an issue can close while the tasks before it run.
      if (isClosed(entry.issue)) {
        const reason = `#${entry.issue} was closed before its pull request`;
        entry.failed ??= reason;
        entry.needsPerson ??= reason;
      } else openPullRequest(state, entry);
    } else if (!running) {
      entry.failed =
        entry.lane === "local"
          ? `the session ended without pushing ${branch} (log: ../workbot-fleet/logs/${entry.issue}.log)`
          : `no ${branch} after ${CLOUD_TIMEOUT_MINUTES} minutes (${entry.cloudUrl})`;
    }
  }
  save(state);
  return prs;
}

/**
 * @param {State} state
 * @param {number} localSlots
 * @param {number} cloudSlots
 */
async function dispatch(state, localSlots, cloudSlots) {
  refresh(state);
  const tasks = tasksById(state);
  const active = (/** @type {"local" | "cloud"} */ lane) =>
    Object.values(state.tasks).filter(
      (entry) =>
        entry.lane === lane &&
        entry.pr === undefined &&
        entry.failed === undefined,
    ).length;
  // Only a task with nothing started: no lane, no pull request (as after
  // .fleet.json is filed again), and nothing left for a person.
  const queued = Object.entries(state.tasks).filter(
    ([, entry]) =>
      entry.lane === undefined &&
      entry.pr === undefined &&
      !entry.mergedAt &&
      !entry.failed &&
      !entry.needsPerson,
  );
  for (const [id, entry] of queued) {
    const lane =
      active("local") < localSlots
        ? "local"
        : active("cloud") < cloudSlots
          ? "cloud"
          : undefined;
    if (lane === undefined) break;
    const task = tasks.get(id);
    if (task === undefined) continue;
    try {
      if (lane === "local") await startLocal(state, id, task);
      else startCloud(state, id, task);
      console.log(`${id} #${entry.issue}: started ${lane}`);
    } catch (error) {
      entry.startFailures = (entry.startFailures ?? 0) + 1;
      console.log(
        `${id} #${entry.issue}: ${lane} start failed (${entry.startFailures}): ${String(error instanceof Error ? error.message : error).slice(0, 300)}`,
      );
      if (entry.startFailures >= 3)
        entry.failed = `${lane} start failed 3 times`;
      save(state);
      break; // A failed start is retried in the next round.
    }
    save(state);
  }
}

// ---- status -------------------------------------------------------------

/**
 * @param {Array<{ name?: string, context?: string, conclusion?: string, state?: string, status?: string }>} rollup
 */
function ciState(rollup) {
  const checks = rollup.filter(
    (check) => (check.name ?? check.context) === "check",
  );
  if (checks.length === 0) return "waiting";
  const check = checks[checks.length - 1];
  const result = (check.conclusion ?? check.state ?? "").toUpperCase();
  if (result === "SUCCESS") return "passed";
  if (["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT"].includes(result))
    return "failed";
  return "running";
}

/**
 * Prints the board. It only reads: it saves nothing and opens no pull
 * request, so it can run beside the queue.
 *
 * @param {State} state
 */
function status(state) {
  const prs = pullRequests(state);
  const byPr = new Map([...prs.values()].map((pr) => [pr.number, pr]));
  const rows = Object.entries(state.tasks).map(([id, entry]) => {
    const pr = entry.pr === undefined ? undefined : byPr.get(entry.pr);
    const where =
      entry.lane === undefined
        ? "queued"
        : `${entry.lane} ${minutesSince(entry.startedAt)}m`;
    const stateText = entry.mergedAt
      ? "merged"
      : entry.reverted
        ? `reverted: ${entry.needsPerson ?? ""}`
        : entry.needsPerson
          ? `needs a person: ${entry.needsPerson}`
          : entry.failed
            ? `failed: ${entry.failed}`
            : pr === undefined
              ? entry.lane === undefined
                ? ""
                : "working"
              : `PR #${pr.number}, CI ${ciState(pr.statusCheckRollup)}${entry.reviews ? `, reviewed ${entry.reviews}x` : ""}`;
    return `${id}  #${entry.issue}  ${where.padEnd(10)}  ${stateText}`;
  });
  console.log(rows.join("\n"));
  const counts = (/** @type {(entry: TaskState) => boolean} */ test) =>
    Object.values(state.tasks).filter(test).length;
  console.log(
    `\n${counts((e) => e.lane === undefined && !e.failed)} queued, ${counts((e) => e.lane !== undefined && e.pr === undefined && !e.failed)} working, ${counts((e) => e.pr !== undefined && !e.mergedAt)} in review, ${counts((e) => Boolean(e.mergedAt))} merged, ${counts((e) => Boolean(e.failed) || Boolean(e.needsPerson))} for a person.`,
  );
}

// ---- merge --------------------------------------------------------------

/**
 * Reviews a pull request with the /pr-review skill and its 4 reviewers.
 *
 * @param {number} pr
 * @returns {Promise<{ text: string, verdict: "approve" | "request changes" | undefined }>}
 */
function review(pr) {
  return new Promise((resolve) => {
    const child = spawn(
      "claude",
      [
        "-p",
        `/pr-review ${pr}`,
        "--model",
        MODEL,
        "--setting-sources",
        "project",
        "--output-format",
        "json",
        "--allowedTools",
        ...REVIEW_TOOLS,
      ],
      { cwd: ROOT, env: agentEnv(), stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    child.once("error", (error) =>
      resolve({
        text: `The review couldn't start: ${error.message}`,
        verdict: undefined,
      }),
    );
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", () => {
      let text = out;
      try {
        text = String(JSON.parse(out).result ?? out);
      } catch {
        // Not JSON: keep the raw output as the review.
      }
      resolve({ text, verdict: verdictOf(text) });
    });
  });
}

/**
 * Starts one more session on a pull request's branch, with the review or the
 * failing check as its brief.
 *
 * @param {State} state
 * @param {TaskState} entry
 * @param {string} feedback
 */
async function startFix(state, entry, feedback) {
  const branch = branchOf(entry.issue);
  const tree = path.join(FLEET_DIR, String(entry.issue));
  run("git", ["fetch", "-q", "origin", branch]);
  if (!existsSync(tree)) {
    run("git", [
      "worktree",
      "add",
      "-q",
      "-B",
      branch,
      tree,
      `origin/${branch}`,
    ]);
    run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
      cwd: tree,
      timeout: 600_000,
    });
  } else {
    run("git", ["reset", "-q", "--keep", `origin/${branch}`], { cwd: tree });
  }
  const sessionId = randomUUID();
  const prompt = [
    `You are fixing pull request #${entry.pr} (issue #${entry.issue}, ${entry.title}) on branch ${branch}, which is checked out here.`,
    `Read the issue with \`gh issue view ${entry.issue}\` and the pull request with \`gh pr view ${entry.pr}\`. This is what stopped it:`,
    feedback.slice(0, 12_000),
    `Fix what it found within the issue's files, with a test for each fix, run \`pnpm lint\`, \`pnpm typecheck\`, \`pnpm test\` and \`pnpm format:check\`, then make one commit whose body ends with "Closes #${entry.issue}" and push it to ${branch} (never force). If a finding is outside the brief, or the brief is wrong, say so in your last message instead.`,
  ].join("\n\n");
  const pid = await spawnSession(
    [
      "-p",
      prompt,
      "--model",
      MODEL,
      "--session-id",
      sessionId,
      "--permission-mode",
      "acceptEdits",
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--mcp-config",
      path.join(FLEET_DIR, "no-mcp.json"),
      "--allowedTools",
      ...AGENT_TOOLS,
      "--disallowedTools",
      ...AGENT_DENIED,
    ],
    tree,
    path.join(LOGS, `${entry.issue}.fix.log`),
  );
  entry.fixes = (entry.fixes ?? 0) + 1;
  entry.fixPid = pid;
  entry.fixSessionId = sessionId;
}

/**
 * The failing CI job's last lines, for a fix session, which may not run gh
 * run itself: from the CI workflow's run on the head that failed, as ciState
 * reads CI's check, and the eval workflow runs on the same branch.
 *
 * @param {TaskState} entry
 * @param {string} head the pull request's head commit
 * @returns {string}
 */
function ciFeedback(entry, head) {
  let log;
  try {
    const runs = /** @type {Array<{ databaseId: number }>} */ (
      ghJson([
        "run",
        "list",
        "--branch",
        branchOf(entry.issue),
        "--workflow",
        "ci.yml",
        "--commit",
        head,
        "--limit",
        "1",
        "--json",
        "databaseId",
      ])
    );
    const id = runs[0]?.databaseId;
    log =
      id === undefined
        ? "(no CI run found)"
        : run("gh", ["run", "view", String(id), "--log-failed"])
            .split("\n")
            .slice(-150)
            .join("\n");
  } catch (error) {
    log = `(the log couldn't be read: ${error instanceof Error ? error.message : error})`;
  }
  return `CI failed on #${entry.pr}. The failing job's last lines:\n\n\`\`\`\n${log}\n\`\`\``;
}

/**
 * Starts a fix, and keeps its brief on the entry when the session can't
 * start, for the next round to try again.
 *
 * @param {State} state
 * @param {TaskState} entry
 * @param {string} feedback
 * @returns {Promise<boolean>} whether it started
 */
async function tryFix(state, entry, feedback) {
  try {
    // A task called off since its review or its CI run gets no new session,
    // whichever asked for the fix: it is left for a person. Inside the try,
    // so a lookup that fails keeps the feedback for the next round.
    if (isClosed(entry.issue)) {
      entry.needsPerson = `#${entry.issue} was closed, so #${entry.pr} gets no fix`;
      entry.pendingFix = undefined;
      return false;
    }
    await startFix(state, entry, feedback);
    entry.pendingFix = undefined;
    try {
      run("gh", ["pr", "comment", String(entry.pr), "--body-file", "-"], {
        input: `The fleet started a second session on this branch: Claude Code (local, claude -p) ${CLAUDE_VERSION}, ${MODEL}, session ${entry.fixSessionId}.`,
      });
    } catch {
      // The session runs whether or not the note lands.
    }
    return true;
  } catch (error) {
    entry.pendingFix = feedback;
    console.log(
      `#${entry.pr}: the fix couldn't start: ${error instanceof Error ? error.message : error}`,
    );
    return false;
  }
}

/**
 * Runs the full check and the eval smoke subset on the base branch.
 *
 * @param {State} state
 * @returns {{ passed: boolean, inconclusive?: boolean, eval?: number, log: string }}
 */
function checkBranch(state) {
  run("git", ["pull", "-q", "--ff-only", "origin", state.base]);
  const logFile = path.join(LOGS, `check-${Date.now()}.log`);
  let passed = true;
  let output = "";
  // A check can fail under the load of the agents' own test runs, as PGlite
  // tests time out at 40 s and more, so a failure is run once more before
  // it counts against the batch.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      output += run("pnpm", ["check"], { timeout: 1_200_000 });
      passed = true;
      break;
    } catch (error) {
      passed = false;
      output += `\n== pnpm check failed (attempt ${attempt} of 2)\n`;
      output +=
        String(
          /** @type {{ stdout?: string, stderr?: string }} */ (error).stdout ??
            "",
        ) + String(/** @type {{ stderr?: string }} */ (error).stderr ?? "");
    }
  }
  /** @type {number | undefined} */
  let score;
  // A gate that couldn't run or finish says nothing about the batch: a
  // provider outage or a missing key isn't a regression to revert.
  let inconclusive = false;
  if (passed) {
    // The same gate CI and a terminal run (pnpm eval --gate): the smoke
    // subset of every task, with a hard failure or a mean under 0.7 failing
    // the batch.
    /** @type {string} */
    let evalOut;
    /** @type {number | null} */
    let status = 0;
    try {
      evalOut = run("pnpm", ["eval", "--task", "all", "--smoke", "--gate"], {
        timeout: 1_200_000,
      });
    } catch (error) {
      const failed =
        /** @type {{ status?: number | null, stdout?: string, stderr?: string }} */ (
          error
        );
      status = failed.status ?? null;
      evalOut = String(failed.stdout ?? "") + String(failed.stderr ?? "");
    }
    output += evalOut;
    score = Number(/^chat: mean (\d+(?:\.\d+)?) /m.exec(evalOut)?.[1]);
    // Only the gate's own FAIL reverts, and only its own PASS passes.
    const gate = gateOf(status, evalOut);
    if (gate === "fail") passed = false;
    else if (gate === "inconclusive") {
      inconclusive = true;
      output += `\nThe eval gate ended with ${status ?? "no exit code"}: inconclusive.\n`;
    }
  }
  writeFileSync(logFile, output);
  return {
    passed: passed && !inconclusive,
    inconclusive,
    eval: score,
    log: logFile,
  };
}

/**
 * @param {State} state
 * @param {number} batch
 */
async function merge(state, batch) {
  assertRoot(state);
  // A batch merged before an interruption is checked before another starts.
  if ((state.pendingBatch ?? []).length > 0) {
    verifyBatch(state);
    return;
  }
  const prs = refresh(state);
  const byPr = new Map([...prs.values()].map((pr) => [pr.number, pr]));
  const openPr = (/** @type {TaskState} */ entry) => {
    const pr = entry.pr === undefined ? undefined : byPr.get(entry.pr);
    return pr?.state === "OPEN" ? pr : undefined;
  };
  // A review's fix that couldn't start is tried again first.
  for (const entry of Object.values(state.tasks)) {
    if (entry.pendingFix !== undefined && !entry.needsPerson && openPr(entry)) {
      await tryFix(state, entry, entry.pendingFix);
    }
  }
  // Approvals an interruption left unmerged, still on the head they approved
  // and with CI still passing there; one whose CI failed since goes back
  // through the queue.
  const approved = Object.values(state.tasks).filter((entry) => {
    if (entry.mergedAt || entry.needsPerson || entry.approvedHead === undefined)
      return false;
    const pr = openPr(entry);
    if (pr?.headRefOid !== entry.approvedHead) return false;
    if (ciState(pr.statusCheckRollup) === "passed") return true;
    entry.approvedHead = undefined;
    entry.reviewedHead = undefined;
    return false;
  });
  /** @type {Array<[TaskState, string]>} */
  const ciFixes = [];
  const ready = Object.values(state.tasks)
    .filter((entry) => {
      if (entry.mergedAt || entry.needsPerson || approved.includes(entry))
        return false;
      const pr = openPr(entry);
      if (pr === undefined) return false;
      if (entry.fixPid !== undefined && alive(entry.fixPid)) return false;
      // A second session that ended without pushing leaves the head where the
      // queue last saw it.
      if ((entry.fixes ?? 0) >= 1 && pr.headRefOid === entry.reviewedHead) {
        entry.needsPerson ??= `the second session on #${entry.pr} pushed nothing`;
        return false;
      }
      const ci = ciState(pr.statusCheckRollup);
      if (ci === "failed" && pr.headRefOid !== entry.reviewedHead) {
        if ((entry.fixes ?? 0) >= 1) {
          entry.reviewedHead = pr.headRefOid;
          entry.needsPerson = `CI failed again on #${entry.pr}`;
        } else ciFixes.push([entry, ciFeedback(entry, pr.headRefOid)]);
        return false;
      }
      return ci === "passed" && pr.headRefOid !== entry.reviewedHead;
    })
    .slice(0, Math.max(0, batch - approved.length));
  // The head counts as seen only once its fix has started, so a fix that
  // can't start is tried again next round.
  for (const [entry, feedback] of ciFixes) {
    const head = openPr(entry)?.headRefOid;
    if (await tryFix(state, entry, feedback)) entry.reviewedHead = head;
  }
  save(state);

  const reviews = await Promise.all(
    ready.map((entry) => review(/** @type {number} */ (entry.pr))),
  );
  /** @type {Array<[TaskState, string]>} */
  const reviewFixes = [];
  ready.forEach((entry, index) => {
    const { text, verdict } = reviews[index];
    const pr = /** @type {number} */ (entry.pr);
    entry.reviewedHead = byPr.get(pr)?.headRefOid;
    entry.reviews = (entry.reviews ?? 0) + 1;
    try {
      run("gh", ["pr", "comment", String(pr), "--body-file", "-"], {
        input: `## Fleet review\n\n${text}`,
      });
    } catch (error) {
      console.log(
        `#${pr}: the review's comment failed: ${error instanceof Error ? error.message : error}`,
      );
    }
    if (verdict === "approve") {
      // Saved with the head it approved, so an interruption before the merge
      // doesn't lose it.
      entry.approvedHead = entry.reviewedHead;
      approved.push(entry);
    } else if (verdict === undefined)
      entry.needsPerson = `the review of #${pr} ended without a verdict`;
    else if ((entry.fixes ?? 0) >= 1)
      entry.needsPerson = `a second review requested changes on #${pr}`;
    else reviewFixes.push([entry, text]);
  });
  for (const [entry, feedback] of reviewFixes) {
    await tryFix(state, entry, feedback);
  }
  save(state);
  if (approved.length === 0) return;

  state.pendingBatch = [];
  for (const entry of approved) {
    const pr = String(entry.pr);
    const id = /** @type {string} */ (
      Object.keys(state.tasks).find((key) => state.tasks[key] === entry)
    );
    // An issue closed while its pull request was under review calls the
    // task off: it is left for a person, not merged.
    if (isClosed(entry.issue)) {
      entry.needsPerson = `#${entry.issue} was closed during #${pr}'s review`;
      save(state);
      continue;
    }
    // Counted in the batch before the merge, so a merge whose bookkeeping
    // fails is still checked, and reverted if it breaks the branch.
    state.pendingBatch.push(id);
    save(state);
    try {
      // The approved head's whole message, from git: GitHub's headline cuts
      // a subject at about 72 characters and moves the rest into the body.
      run("git", ["fetch", "-q", "origin", branchOf(entry.issue)]);
      const [subject, ...body] = run("git", [
        "log",
        "-1",
        "--format=%B",
        /** @type {string} */ (entry.approvedHead),
      ])
        .trim()
        .split("\n");
      run("gh", [
        "pr",
        "merge",
        pr,
        "--squash",
        // Only the commit that passed CI and the review.
        "--match-head-commit",
        /** @type {string} */ (entry.approvedHead),
        "--subject",
        subject || entry.title,
        "--body",
        body.join("\n").trim() || `Closes #${entry.issue}`,
      ]);
      console.log(`merged #${pr} (${entry.title})`);
    } catch (error) {
      if (mergeOf(entry.pr) === undefined) {
        state.pendingBatch = state.pendingBatch.filter((key) => key !== id);
        const head = /** @type {{ headRefOid: string }} */ (
          ghJson(["pr", "view", pr, "--json", "headRefOid"])
        ).headRefOid;
        // A new push since the review: the next round reviews the new head.
        if (head !== entry.approvedHead) {
          entry.approvedHead = undefined;
          console.log(`#${pr} moved; it waits for a new review`);
        } else {
          entry.needsPerson = `the merge of #${pr} failed: ${String(error instanceof Error ? error.message : error).slice(0, 200)}`;
        }
      }
    }
    save(state);
  }
  verifyBatch(state);
}

/**
 * A pull request's merge time and commit, from GitHub, or undefined while it
 * isn't merged.
 *
 * @param {number | undefined} pr
 * @returns {{ mergedAt: string, mergeCommit: string } | undefined}
 */
function mergeOf(pr) {
  if (pr === undefined) return undefined;
  const view =
    /** @type {{ mergedAt: string | null, mergeCommit: { oid: string } | null }} */ (
      ghJson(["pr", "view", String(pr), "--json", "mergedAt,mergeCommit"])
    );
  return view.mergedAt === null || view.mergeCommit === null
    ? undefined
    : { mergedAt: view.mergedAt, mergeCommit: view.mergeCommit.oid };
}

/**
 * Checks the branch after a batch, and while the check fails, reverts the
 * batch's last merge and checks again. The batch is kept in .fleet.json
 * until its check passes, so an interrupted check resumes.
 *
 * @param {State} state
 */
function verifyBatch(state) {
  // Each merge's commit comes from GitHub, as the merge's own bookkeeping
  // may have been cut short; a pull request that didn't merge leaves.
  /** @type {string[]} */
  const batch = [];
  for (const id of state.pendingBatch ?? []) {
    const entry = state.tasks[id];
    const merged = mergeOf(entry.pr);
    if (merged === undefined) continue;
    Object.assign(entry, merged);
    batch.push(id);
  }
  state.pendingBatch = batch;
  save(state);
  if (batch.length === 0) return;

  let check = checkBranch(state);
  state.checks.push({
    at: now(),
    prs: batch.map((id) => /** @type {number} */ (state.tasks[id].pr)),
    ...check,
  });
  save(state);
  while (!check.passed && state.pendingBatch.length > 0) {
    // The batch stays pending, and the next round checks it again.
    if (check.inconclusive) {
      console.log(
        `The batch's check was inconclusive (${check.log}); it runs again next round.`,
      );
      return;
    }
    const id = /** @type {string} */ (state.pendingBatch.at(-1));
    const last = state.tasks[id];
    run("git", [
      "revert",
      "--no-edit",
      /** @type {string} */ (last.mergeCommit),
    ]);
    run("git", ["push", "-q", "origin", `HEAD:${state.base}`]);
    // Saved as soon as the revert is pushed, so a restart can't revert it
    // again or count the task as merged.
    state.reverts.push({
      at: now(),
      pr: /** @type {number} */ (last.pr),
      commit: /** @type {string} */ (last.mergeCommit),
    });
    state.pendingBatch = state.pendingBatch.slice(0, -1);
    Object.assign(last, {
      reverted: true,
      revertedAt: now(),
      mergedAt: undefined,
      approvedHead: undefined,
      needsPerson: `reverted after the batch check failed (${check.log})`,
    });
    save(state);
    const failing = readFileSync(check.log, "utf8")
      .split("\n")
      .filter((line) => /FAIL|Error|error|✗|×/.test(line))
      .slice(0, 40)
      .join("\n");
    try {
      run("gh", ["issue", "reopen", String(last.issue)]);
      run("gh", ["issue", "comment", String(last.issue), "--body-file", "-"], {
        input: `The fleet's check failed after #${last.pr} merged in a batch, so the queue reverted it (${last.mergeCommit?.slice(0, 7)}). The failing lines:\n\n\`\`\`\n${failing}\n\`\`\``,
      });
    } catch (error) {
      console.log(
        `#${last.issue}: the revert's note failed: ${error instanceof Error ? error.message : error}`,
      );
    }
    if (state.pendingBatch.length === 0) break;
    check = checkBranch(state);
    if (check.inconclusive) {
      save(state);
      console.log(
        `The check after a revert was inconclusive (${check.log}); it runs again next round.`,
      );
      return;
    }
    state.checks.push({
      at: now(),
      prs: state.pendingBatch.map(
        (key) => /** @type {number} */ (state.tasks[key].pr),
      ),
      ...check,
    });
    save(state);
  }
  state.pendingBatch = [];
  save(state);
}

// ---- report -------------------------------------------------------------

// Where report --json writes the numbers, for /admin/evals.
const FLEET_JSON = path.join(
  ROOT,
  "apps",
  "web",
  "content",
  "eval",
  "fleet.json",
);

/**
 * @param {State} state
 * @param {boolean} [json] Also write the numbers to apps/web/content/eval/fleet.json.
 */
function printReport(state, json = false) {
  const issues = /** @type {Array<{ number: number, createdAt: string }>} */ (
    ghJson([
      "issue",
      "list",
      "--label",
      "fleet",
      "--state",
      "all",
      "--limit",
      "200",
      "--json",
      "number,createdAt",
    ])
  );
  const created = new Map(
    issues.map((issue) => [issue.number, issue.createdAt]),
  );
  const merged = Object.values(state.tasks)
    .filter((entry) => entry.mergedAt)
    .map((entry) => ({
      createdAt: created.get(entry.issue) ?? entry.createdAt,
      mergedAt: /** @type {string} */ (entry.mergedAt),
    }));
  const numbers = report({
    merged,
    reverts: state.reverts.length,
    total: Object.keys(state.tasks).length,
  });
  const lanes = (/** @type {"local" | "cloud"} */ lane) =>
    Object.values(state.tasks).filter(
      (entry) => entry.mergedAt && entry.lane === lane,
    ).length;
  const reviews = Object.values(state.tasks).reduce(
    (sum, entry) => sum + (entry.reviews ?? 0),
    0,
  );
  const fixes = Object.values(state.tasks).reduce(
    (sum, entry) => sum + (entry.fixes ?? 0),
    0,
  );
  if (json) {
    writeFileSync(
      FLEET_JSON,
      `${JSON.stringify(
        {
          at: now(),
          merged: numbers.merged,
          total: numbers.total,
          local: lanes("local"),
          cloud: lanes("cloud"),
          perHour: numbers.perHour ?? null,
          spanMinutes: numbers.spanMinutes ?? null,
          reverts: numbers.reverts,
          revertRate: numbers.revertRate ?? null,
          medianMinutes: numbers.medianMinutes ?? null,
          p90Minutes: numbers.p90Minutes ?? null,
          reviews,
          fixes,
          checks: state.checks.length,
          checksPassed: state.checks.filter((check) => check.passed).length,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`Wrote ${path.relative(ROOT, FLEET_JSON)}.`);
  }
  console.log(
    [
      `Merged: ${numbers.merged} of ${numbers.total} (${lanes("local")} local, ${lanes("cloud")} cloud)`,
      `Merges per hour: ${numbers.perHour ?? "n/a"}, over ${numbers.spanMinutes ?? 0} minutes from the first merge to the last`,
      `Reverts: ${numbers.reverts} (${numbers.revertRate ?? 0}% of merges)`,
      `Brief to merge: median ${numbers.medianMinutes ?? "n/a"} min, p90 ${numbers.p90Minutes ?? "n/a"} min`,
      `Reviews: ${reviews}, second sessions: ${fixes}`,
      `Checks after a batch: ${state.checks.length}, passed ${state.checks.filter((check) => check.passed).length}`,
    ].join("\n"),
  );
}

// ---- run ----------------------------------------------------------------

/**
 * @param {State} state
 * @param {{ local: number, cloud: number, batch: number, every: number }} options
 */
async function loop(state, options) {
  for (let round = 1; ; round++) {
    console.log(`\n== round ${round}, ${now()}`);
    try {
      await dispatch(state, options.local, options.cloud);
      await merge(state, options.batch);
      status(state);
    } catch (error) {
      console.log(
        `round ${round} failed: ${error instanceof Error ? error.message : error}`,
      );
    }
    const open = Object.values(state.tasks).filter(
      (entry) => !entry.mergedAt && !entry.failed && !entry.needsPerson,
    );
    // Not done while a batch's check is still owed.
    if (open.length === 0 && (state.pendingBatch ?? []).length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, options.every * 1000));
  }
  printReport(state);
}

const [command, ...argv] = process.argv.slice(2);
const state = load();
ensureFleetDir();
const base = argv.indexOf("--base");
if (base !== -1) state.base = argv[base + 1];

switch (command) {
  case "file":
    fileIssues(
      state,
      argv[0] && !argv[0].startsWith("--") ? argv[0] : "docs/fleet-tasks.md",
    );
    break;
  case "dispatch":
    await dispatch(state, flag(argv, "local", 6), flag(argv, "cloud", 12));
    break;
  case "status":
    status(state);
    break;
  case "merge":
    await merge(state, flag(argv, "batch", 6));
    break;
  case "run":
    await loop(state, {
      local: flag(argv, "local", 6),
      cloud: flag(argv, "cloud", 12),
      batch: flag(argv, "batch", 6),
      every: flag(argv, "every", 120),
    });
    break;
  case "report":
    printReport(state, argv.includes("--json"));
    break;
  default:
    console.log(
      "Usage: node scripts/fleet.mjs file|dispatch|status|merge|run|report (see the top of scripts/fleet.mjs)",
    );
    process.exitCode = command === undefined ? 0 : 1;
}
