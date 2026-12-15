# Day 1 retro: timing the loop

The last 5 PRs of Day 1, each timed from creating the branch to merging it,
with the Codex review, CI and the Vercel preview check included. Times are
local (UTC-3), on 2026-12-15.

| PR  | Change                     | Branch to merge     |
| --- | -------------------------- | ------------------- |
| #10 | Page title and description | 2 min (15:33–15:35) |
| #11 | 404 page                   | 2 min (15:36–15:39) |
| #12 | Footer                     | 3 min (15:41–15:44) |
| #13 | Favicon                    | 4 min (15:47–15:51) |
| #14 | robots.txt                 | 2 min (15:55–15:57) |

The 5 PRs took 24.0 minutes from the first branch to the last merge: 12.5
PRs an hour, above the course's target of 10. Of those 24 minutes, 13.4
were inside the PRs and 10.6 were between them.

## Where the time went

The Claude Code session transcript timestamps every tool call, so each
PR's time can be split by step. The model's time before a call counts
toward that call. For each PR, the steps add up to the recorded time
within 2 seconds.

Inside the PRs (all 5 together):

| Step                                                 | Seconds | Share |
| ---------------------------------------------------- | ------: | ----: |
| Build the change: read docs, write code, local check |     227 |   28% |
| Browser checks in Orca: local 128s, preview 67s      |     195 |   24% |
| Commit, push, PR description, evidence, merge        |     180 |   23% |
| Codex review                                         |     110 |   14% |
| Wait for CI and the Vercel preview                   |      87 |   11% |

Between the PRs (4 gaps):

| Step                                          | Seconds |
| --------------------------------------------- | ------: |
| Production check and summary after each merge |     150 |
| Waiting for the next brief                    |     435 |
| From the brief to the new branch              |      52 |

## Slowest step: waiting for the next brief

After each merge, Claude checked production, summarized the PR and asked
whether to start the next change. The next branch started only after a
reply like "yes, start the footer". That wait took 435 seconds, 30% of the
24 minutes and more than any step inside the PRs.

CI and the preview were not the bottleneck: 87 seconds in total. The Codex
review already runs while CI does. When it finished, CI needed about 17
more seconds on average, so moving the review would save little.

## The change: brief changes in batches

Out of the guide's three options (the brief, the check, or when the review
runs), this changes the brief. Changes are now briefed in batches, each in 2
or 3 sentences: the file, the behavior, and the check that proves it.
Claude runs a batch back to back and checks production once after the last
merge. It stops early only when a check fails, a review finds an issue or a
brief needs a decision. The rule is in the Workflow section of `AGENTS.md`.

Without the 435 seconds of waiting, and with one production check instead
of four, the same 5 PRs would have taken about 15 minutes instead of 24.
The first batch on Day 2 will show whether that holds.

## Next candidate

Visual changes get two browser checks: one locally before the PR and one
on the preview after it. The local one is the largest single check (128
seconds). It stays for now because it caught a blurry 16px favicon in #13
before the PR was opened.
