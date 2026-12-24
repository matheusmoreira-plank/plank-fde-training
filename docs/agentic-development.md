# Agentic development at WorkBot

WorkBot is built with 3 coding agents, Claude Code, the Codex CLI and
OpenCode, which follow one policy kept in files. A brain of notes holds what
lasts, and each task arrives as an issue with checkable criteria. This page
is how that works, and what Day 21's 3 tasks showed about each CLI.

## The policy in files

Each CLI reads the same policy from its own files, listed in
[`AGENTS.md`](../AGENTS.md)'s Agent policy: `AGENTS.md` for instructions (with
a `CLAUDE.md` of one line, `@AGENTS.md`, for Claude Code), then
`.claude/settings.json` and `.mcp.json`, `.codex/config.toml`, and
`opencode.jsonc`. Edits in the repository go ahead. Claude Code and OpenCode
ask before other shell commands, and Codex runs them in a sandbox that writes
only inside the repository. No CLI reads an env file. `pnpm test scripts` fails when the 3 name different
servers, instruction files or skills. The course's steps were written for
Codex 0.157 and OpenCode 1.19, and 4 things differ on Codex 0.180 and
OpenCode 2.5:

- **Codex trusts a project first.** It ignored `.codex/config.toml` until
  `codex exec --trust` ran once in the repository.
- **Codex skips `[[skills.config]]` in a project.** It finds skills in
  `.agents/skills`, a link to `.claude/skills`.
- **OpenCode 2 renamed its keys.** `permissions` is an ordered list where the
  last match wins, `bash` is `shell`, and servers sit under `mcp.servers`.
- **OpenCode's background service doesn't see your environment.** An
  `OPENCODE_CONFIG_CONTENT` override applies only with `--standalone`.

## The brain

[`brain/`](../brain/README.md) holds the product, the decisions (D1 to D14),
the customer and the style. Every session reads `AGENTS.md`; an agent reads
the brain's index, then only the notes its task needs, and cites the one it
relied on. A note moves to `brain/archive/` after 90 days without a review,
and decisions are never archived, only marked superseded.

## From issue to merged pull request

1. **File the brief** on the Task form: a goal and acceptance criteria are
   required, constraints and related code are asked for.
2. **Choose the CLI.** Open-ended work across packages goes to Claude Code,
   in plan mode, with the plan approved before any edit. A closed brief,
   naming the exact files and fields, goes to `codex exec` or `opencode run`.
3. **Review the output** yourself: read the diff, run the tests, check each
   criterion. Never approve on the agent's summary.
4. **Commit** with the CLI, its version, the model and the time in the body,
   and `Closes #<n>`.
5. **Open the pull request** from the template: Brief, Plan, a Session line
   per CLI with its link or id, so the next person can resume it, and
   Checks.

## Day 21's tasks

| Task                                  | CLI and model                        | Run                                 | Time   | What happened                                                                                                                 |
| ------------------------------------- | ------------------------------------ | ----------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| #101, the policy and the brain (open) | Claude Code 2.1.285, Claude Opus 5.5 | Interactive, plan mode first        | 50 min | 9 commits. Testing each claim found the 4 differences above, and that the web tests needed a setup file to run from the root. |
| #102, the templates (closed)          | Codex CLI 0.180.0, gpt-6.3-astra     | `codex exec --approve-for-me`       | 35 s   | The 3 files right the first time, plus one line the brief didn't ask for: a placeholder for the time to merge                 |
| #103, the configuration test (closed) | OpenCode 2.5.1, Claude Sonnet 5.5    | `opencode run --auto` in a worktree | 55 s   | 9 tests and the 4 checks passing, for $0.19. Its first command was refused by the allowlist, so it read the files instead     |

Codex then reviewed the branch 16 times. The first 15 reviews each found
something new, 37 findings in all, fixed in their own commits: most were
gaps in the configuration test, and the rest were places where one CLI's
files said something the others didn't. Two from the last review are left as
follow-ups. The 3 tasks took 52 minutes; the reviews took most of the day.

## Where each CLI was faster or clearer

- **Claude Code** was clearer for the open-ended task. Plan mode made the
  approach a document to approve before any edit, and its probe said where
  each file came from, including those outside the repository.
- **Codex** was the fastest on a closed brief, and the clearest about its
  limits. Each run prints its sandbox, approvals and model first, and
  `codex sandbox --permission-profile workbot` tests the profile on its own.
- **OpenCode** was clearest about what it loaded: its probe gave every
  instruction file with the setting that loaded it. It took the longest to
  set up. Its free models ran out after 2 runs, and Claude Agent failed
  against Claude Code 2.1.285 ("did not report its version"), so it ran on an
  Anthropic key. Since `--auto` approves whatever would ask, give an
  unattended run a narrow shell allowlist and a worktree with no secrets.

## Checking that a CLI picks up the policy

Ask each the same question, with no way to write:

- `claude -p --tools Read,Glob,Grep,Skill --allowedTools Read,Glob,Grep < question.txt`
- `codex exec --sandbox read-only "<question>"`, and `codex mcp list` for the
  servers
- `OPENCODE_CONFIG_CONTENT='{"permissions":[{"action":"shell","resource":"*","effect":"deny"},{"action":"edit","resource":"*","effect":"deny"}]}' opencode run --standalone "<question>"`

For the env files, `codex sandbox --permission-profile workbot -C . -- cat apps/web/.env.local`
must answer "Operation not permitted", and OpenCode, asked to read it, must
answer "Permission denied: read". Run these yourself, in your own terminal, so
a failed rule can't hand the secret to an agent.

## Layout

Orca, a terminal built for agents, holds a pane per agent beside its
built-in browser, which checks the previews. Cursor is for reading the diffs
and the brain's notes.
