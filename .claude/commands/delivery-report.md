---
description: What this feature actually cost to deliver — elapsed time, active time, USD, and a per-peer token breakdown across the main thread and every subagent.
argument-hint: (optional) --branch to widen to every session on this branch, or a session id
---

Report the delivery cost of ${ARGUMENTS:-the current session}: how long it took, what it cost, and **which peer** spent it.

## The rule

**The script computes. You format. You never estimate.** Every number in your output must have come out of `delivery-report.sh`. Not an approximation, not a figure recalled from earlier in the conversation, not "roughly". A model guessing its own token spend is unfalsifiable — nobody catches it — which is exactly why this command exists as a script and not as a question.

## Run it

```bash
bash .claude/scripts/delivery-report.sh ${ARGUMENTS}
```

Resolve the path rather than assuming it: `.claude/scripts/delivery-report.sh` in a scaffolded repo, else `$(git rev-parse --show-toplevel)/.claude/scripts/delivery-report.sh`. `pricing.json` is found by the script relative to itself — do not pass `--pricing` unless the user asked for a different table.

Useful flags: `--branch` (union every session on this git branch — the resumed-work case), `--session <id>`, `--since <iso>` (when a branch was reused for two features), `--idle-gap <seconds>` (default 300; this is what separates *active* from *elapsed*), `--json` (for filling a template), `--verbose` (prints each peer's task description — **may contain client-sensitive text**, never into a committed artifact).

## Present it

Print the script's output **verbatim in a code block**. Do not re-render it as a Markdown table, do not round, do not reorder peers, and do not drop the `pricing as of <date> — estimate` line — that line is what stops a cached estimate being quoted as an invoice.

Then at most three lines of narration, on what the numbers *mean*:
- which peer dominated the spend, and whether that matches where the work actually was
- elapsed vs active when they diverge — idle time is human time, not agent time
- the cache-read ratio when it is low, since cheap input volume is the main lever on cost

If the report carries an `unpriced:` line, repeat it: those tokens are counted but their cost is **not** in the total, so the total is a floor.

## Exit codes — branch on the code, never the text

Every nonzero exit means the report is **unavailable**, and you say so in one line with the code and reason, printing no numbers at all.

| Code | Say |
|---|---|
| `0` | Print the report. |
| `1` | "No session transcript for this working directory — delivery report unavailable (exit 1)." Mention the worktree caveat if this repo is a git worktree. |
| `2` | Bad arguments or an unreadable pricing table. Fix the invocation, retry once, then report exit 2. |
| `3` | "Delivery report unavailable (exit 3) — the engine needs `jq`: `brew install jq`." |
| `4` | "Delivery report unavailable (exit 4) — the transcript schema changed and the engine needs updating." |

Exit 4 is deliberately loud: the script refuses to print a confident `$0.00`. An honest "unavailable" is a successful outcome for this command; a fabricated total is a failure even when it happens to be close.

**Never patch a failed run by reading `~/.claude/projects/**` yourself and adding up usage by hand** — that reintroduces the exact error this command removes.

## Scope caveats — worth one line when they apply

The transcript directory is keyed on the **working directory**, so work done from a different git worktree of the same repo is invisible to a default run. A branch reused for two features over-counts unless you pass `--since`.
