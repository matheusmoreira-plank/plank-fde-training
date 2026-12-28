// The fleet's pure parts, which scripts/fleet.mjs runs against git, GitHub and
// the agents: reading the task file, writing each agent's brief, reading a
// review's verdict, and the report's numbers. Nothing here touches a process,
// a file or the network, so scripts/fleet-lib.test.ts covers all of it.

// The fields of a task, in the order of the Task issue form (Day 21), plus the
// test to write first.
export const FIELDS = [
  "Goal",
  "Acceptance criteria",
  "Constraints",
  "Related code and docs",
  "Test",
];

/**
 * @typedef {object} Task
 * @property {string} id such as F-01
 * @property {string} title
 * @property {Record<string, string>} fields each field's text, by its name
 * @property {string[]} changes the files the task may change
 */

/**
 * Reads docs/fleet-tasks.md: one "## F-01 Title" section per task, each with
 * a "### <field>" heading per field. The "Related code and docs" field starts
 * with a line "Changes: `a`, `b`", the only files the task may change.
 *
 * @param {string} markdown
 * @returns {Task[]}
 */
export function parseTasks(markdown) {
  const sections = markdown.split(/^## /m).slice(1);
  return sections.map((section) => {
    const [heading = "", ...rest] = section.split("\n");
    const match = /^(F-\d{2}) (.+)$/.exec(heading.trim());
    if (match === null) {
      throw new Error(`"## ${heading}" isn't "## F-NN Title".`);
    }
    const [, id, title] = match;
    /** @type {Record<string, string>} */
    const fields = {};
    for (const part of rest.join("\n").split(/^### /m).slice(1)) {
      const [name = "", ...body] = part.split("\n");
      fields[name.trim()] = body.join("\n").trim();
    }
    for (const field of FIELDS) {
      if (!fields[field]) throw new Error(`${id} has no ${field}.`);
    }
    const changesLine = /^Changes: (.+)$/m.exec(
      fields["Related code and docs"],
    );
    if (changesLine === null) {
      throw new Error(`${id}'s Related code and docs has no "Changes:" line.`);
    }
    const changes = [...changesLine[1].matchAll(/`([^`]+)`/g)].map(
      (file) => file[1],
    );
    if (changes.length === 0) throw new Error(`${id} names no file to change.`);
    return { id, title, fields, changes };
  });
}

/**
 * The files 2 or more tasks would change, with the tasks that would.
 *
 * @param {Task[]} tasks
 * @returns {Map<string, string[]>}
 */
export function overlaps(tasks) {
  /** @type {Map<string, string[]>} */
  const byFile = new Map();
  for (const task of tasks) {
    for (const file of task.changes) {
      byFile.set(file, [...(byFile.get(file) ?? []), task.id]);
    }
  }
  return new Map([...byFile].filter(([, ids]) => ids.length > 1));
}

/**
 * A task's issue body, in the Task form's fields.
 *
 * @param {Task} task
 * @returns {string}
 */
export function issueBody(task) {
  return [
    ...FIELDS.map((field) => `### ${field}\n\n${task.fields[field]}`),
    "### Session link\n\n_The fleet's pull request names the session._",
    `<!-- fleet ${task.id} -->`,
  ].join("\n\n");
}

/**
 * The brief an agent gets: the task, its branch, the test first, the checks,
 * and one commit that closes the issue. A local agent opens its own pull
 * request, in the template's shape; a cloud agent only pushes, since its
 * session holds no GitHub token, and the dispatcher opens the pull request.
 *
 * @param {object} options
 * @param {Task} options.task
 * @param {number} options.issue
 * @param {string} options.branch the branch to push, such as fleet/106
 * @param {string} options.base the branch the pull request goes into
 * @param {"local" | "cloud"} options.lane
 * @param {string} [options.sessionId] a local session's id, for the PR body
 * @returns {string}
 */
export function brief({ task, issue, branch, base, lane, sessionId }) {
  const steps = [
    ...(lane === "cloud"
      ? [
          `Run \`git fetch origin ${base} && git switch -c ${branch} origin/${base}\`, then \`pnpm install --frozen-lockfile\`.`,
        ]
      : []),
    "Write the test named under Test first, run it, and see it fail for the reason the task describes.",
    "Make the change, changing only the files under Changes and their tests.",
    "Run every command in the foreground and wait for it: this session ends with your last message, and a command left running in the background is lost with it.",
    "Run the test again and see it pass, then `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm format:check`, and fix what they report. CI runs the build.",
    `Make one commit whose subject says what the change does, ends with (${task.id}), and whose body ends with "Closes #${issue}".`,
    `Push it: \`git push -u origin ${branch}\`. Push to ${branch} and no other branch.`,
    ...(lane === "local"
      ? [
          `Open the pull request with \`gh pr create --base ${base} --head ${branch}\`, titled like the commit, with a body in .github/pull_request_template.md's shape: Brief (Closes #${issue}), Plan, Session (Claude Code, the model, session ${sessionId ?? "unknown"}) and Checks, with each check's result.`,
        ]
      : ["Don't open a pull request: the dispatcher opens it."]),
  ];
  return [
    `You are one agent in a fleet, working on GitHub issue #${issue} (${task.id}): ${task.title}.`,
    "Other agents are changing other files at the same time, so change only the files this task names under Changes. Never change .claude/, .codex/, .opencode/, AGENTS.md, CLAUDE.md, package.json or pnpm-lock.yaml unless Changes names that file.",
    ...FIELDS.map((field) => `## ${field}\n\n${task.fields[field]}`),
    `## Steps\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`,
    "If the brief is wrong about the code, don't guess: stop, and say what you found in the pull request body, or in your last message.",
    'Don\'t add a "Generated with Claude Code" line to the pull request.',
  ].join("\n\n");
}

/**
 * The verdict a review ends with: its last line that isn't empty must be
 * exactly "Verdict: approve" or "Verdict: request changes", in any case and
 * formatting. Anything else, such as a review cut short, has no verdict, so a
 * person decides.
 *
 * @param {string} review
 * @returns {"approve" | "request changes" | undefined}
 */
export function verdictOf(review) {
  const last = review
    .split("\n")
    .map((line) => line.replace(/[*_`]/g, "").trim())
    .filter((line) => line !== "")
    .at(-1)
    ?.toLowerCase();
  const match = /^verdict:\s*(approve|request changes)\.?$/.exec(last ?? "");
  return match === null
    ? undefined
    : /** @type {"approve" | "request changes"} */ (match[1]);
}

/**
 * What the collector does with a task's branch that has no pull request into
 * the base. A task that merged is done ("merged"). One whose issue closed
 * before its pull request is done with too ("closed"): a cloud session can
 * push after its task closed, such as an earlier day's into that day's
 * branch, and that branch gets none, while the task leaves the queue and
 * frees its slot. Any other is collected ("collect"). The list of open
 * issues can leave one out, past its limit or with its label removed, so an
 * issue missing from it is closed only once isClosed confirms it.
 *
 * @param {{ issue: number, mergedAt?: string }} entry
 * @param {ReadonlySet<number>} openIssues the fleet's open issues, as listed
 * @param {(issue: number) => boolean} isClosed asks GitHub about one issue
 * @returns {"collect" | "merged" | "closed"}
 */
export function collectionOf(entry, openIssues, isClosed) {
  if (entry.mergedAt !== undefined) return "merged";
  if (openIssues.has(entry.issue)) return "collect";
  return isClosed(entry.issue) ? "closed" : "collect";
}

/**
 * What the eval gate (pnpm eval --gate, apps/web/src/lib/eval-gate.ts) says
 * of a batch. Only its own FAIL fails it: exit code 1 with its verdict line,
 * as any other failure, such as a missing key, gave no verdict. A pass needs
 * the PASS line too: an exit 0 with no verdict, such as a filter that
 * matched no workspace, checked nothing. Anything else, such as its 2 for a
 * run that failed, is inconclusive.
 *
 * @param {number | null} status the gate's exit code, null when it was killed
 * @param {string} output its stdout and stderr
 * @returns {"pass" | "fail" | "inconclusive"}
 */
export function gateOf(status, output) {
  if (status === 1 && /^Gate: FAIL\.$/m.test(output)) return "fail";
  if (status === 0 && /^Gate: PASS\.$/m.test(output)) return "pass";
  return "inconclusive";
}

/**
 * A value's percentile, by the nearest rank.
 *
 * @param {number[]} values
 * @param {number} percent such as 50 or 90
 * @returns {number | undefined}
 */
export function percentile(values, percent) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((percent / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/**
 * The fleet's numbers: merges per hour, from the first merge to the last;
 * reverts; and the time from brief (the issue's creation) to merge.
 *
 * @param {object} options
 * @param {Array<{ createdAt: string, mergedAt: string }>} options.merged
 * @param {number} options.reverts
 * @param {number} options.total the tasks in the fleet
 * @returns {{ merged: number, total: number, perHour: number | undefined, reverts: number, revertRate: number | undefined, medianMinutes: number | undefined, p90Minutes: number | undefined, spanMinutes: number | undefined }}
 */
export function report({ merged, reverts, total }) {
  const times = merged.map((task) => Date.parse(task.mergedAt));
  const minutes = merged.map(
    (task) => (Date.parse(task.mergedAt) - Date.parse(task.createdAt)) / 60_000,
  );
  const span =
    times.length > 1
      ? (Math.max(...times) - Math.min(...times)) / 60_000
      : undefined;
  return {
    merged: merged.length,
    total,
    // A rate needs a span to be one: 2 merges seconds apart, as a batch
    // of 2 merges, would read as thousands an hour.
    perHour:
      span === undefined || span < 1
        ? undefined
        : Math.round((merged.length / (span / 60)) * 10) / 10,
    reverts,
    // Every merge counts, reverted ones too: a reverted task's merge is no
    // longer in `merged`, and one merged again counts once more.
    revertRate:
      merged.length + reverts === 0
        ? undefined
        : Math.round((reverts / (merged.length + reverts)) * 1000) / 10,
    medianMinutes: round(percentile(minutes, 50)),
    p90Minutes: round(percentile(minutes, 90)),
    spanMinutes: round(span),
  };
}

/**
 * @param {number | undefined} value
 * @returns {number | undefined}
 */
function round(value) {
  return value === undefined ? undefined : Math.round(value);
}
