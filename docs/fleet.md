# The fleet, Day 22

50 tasks, each with its own coding agent, merged into `day-22` in 90 minutes
from the first merge to the last: 33.4 merges an hour, with 2 reverts, both of
innocent changes, which were reinstated. The tasks are in
[`fleet-tasks.md`](fleet-tasks.md) (F-01 to F-50, issues #106 to #155), the
fleet in [`scripts/fleet.mjs`](../scripts/fleet.mjs), and its pull requests
are #156 to #205.

## The numbers

`pnpm fleet report`, after the last merge:

| Measure                    | Value                                              |
| -------------------------- | -------------------------------------------------- |
| Merged                     | 50 of 50: 48 from worktrees, 2 from cloud sessions |
| Merges per hour            | 33.4, from 17:44 to 19:14 UTC                      |
| Reverts                    | 2 of the 50 merges (4%), both reinstated           |
| Brief to merge             | median 71 minutes, p90 91 minutes                  |
| Reviews                    | 50, every one approving on the first review        |
| Second sessions            | 0                                                  |
| Checks after a batch       | 13, of which 11 passed (the 2 failures were load)  |
| Smoke eval, 5 answer cases | 0.87 to 1.00 over the 11 passing checks            |

The review approving all 50 at once isn't the reviewers waving work through:
25 reviews found nothing, 19 found only Low issues, 6 found a Medium one
(below), and none found a High or Critical one. They marked 27 criteria "met
but untested", 4 of them in doc tasks, whose corrected claims no test checks, and none "not met".
The pull requests were small: 26 lines added at the median, 84 at most. The
report itself shows the reverts as 3.8%, as it counts the 2 reinstatements as
merges too.

## How the run went

- **The specification came first.** 3 read-only agents surveyed the code by
  area and cited 75 gaps; 48 were kept, no 2 changing the same file, and the
  2 follow-ups from #104's review were added as F-49 and F-50. A second
  model, Codex, reviewed them before any agent started and fixed 20: wrong
  claims about the code, fixtures that would fail for the wrong reason (F-12's
  span had no `text`), and doc tasks with no concrete assertion.
- **The local lane did nearly everything**: 6 worktrees at a time, each a
  `claude -p` session on Sonnet. From its start to its pull request, a task
  took a median of 6 minutes: 40 of the 48 within 10, the slowest 23.
- **The cloud lane lost its first 12 sessions.** Claude Code on the web had no
  GitHub connection, so each session worked on a copy with no remote, branched
  from `main` instead of `day-22`, and couldn't push. They were requeued to
  the local lane about 33 minutes after they started. With the Claude GitHub App installed on this
  one repository, the last 2 tasks, F-49 and F-50, ran in the cloud and pushed.
- **The dispatcher's session stepped in 4 times**: requeuing the 12 cloud
  tasks to the local lane (the fleet has no lane fallback, only a 90-minute
  timeout), finishing F-14, reinstating 2 reverts, and, with Matheus signing
  in, connecting GitHub. Everything else, from dispatch to merge, ran
  unattended.

## Task shapes that worked

- **A single module and its test, with the failing assertion named.** All 20
  library and route fixes (F-01 to F-20), such as F-01's trailing-dot hosts
  (#156) and F-06's clock that steps back (#159), merged on the first review.
- **A small fix to a component or a page's action** (F-36 to F-48): a date
  that doesn't parse, a Markdown heading, an empty state, an accessible name, a
  form value checked, such as PoliciesTable's empty state (#198) and the chat's
  speaker labels (#199).
- **A doc fixed against the code, with the sentence it must contain**
  (F-29 to F-34), such as D8's browser agent (#189). Reviewers passed most on
  the sentence itself; 2 (#171, #172) were marked "met but untested", which
  is expected for a doc.
- **A CLI's argument checks, tested by spawning the program** (F-21 to F-24
  and F-26). They merged, though #164's review couldn't confirm the spawn's
  working folder from the root: it works because
  [`apps/web/vitest.setup.ts`](../apps/web/vitest.setup.ts) reports `apps/web`
  as the working folder.

## What didn't work

- **A session that backgrounded its tests.** F-14's agent (#119) ran `pnpm
test` in the background and ended, as a print-mode session ends with its last
  message; its correct fix was committed by hand (#185). The brief now says to
  run every command in the foreground.
- **Batch checks under load.** With 6 agents running their own tests, PGlite
  tests that take under a second ran 30 to 115 seconds and hit Vitest's 30- and
  60-second limits, and the queue
  reverted F-10 (#162) and F-32 (#171), a doc-only change. Both were
  reinstated (`d2a3980`, `30cfeea`), and a failed `pnpm check` now runs once more
  before it reverts anything.
- **Cloud sessions without the GitHub app**, above: 12 sessions of work lost,
  which a one-session probe before dispatch would have caught.
- **7 squash subjects end in "…".** The queue took the subject from GitHub's
  commit headline, which cuts at about 72 characters and moves the rest into
  the body. It now reads the approved head's whole message with git.

## Follow-ups from the reviews

The 6 Medium findings, which the reviews allowed to merge:

1. #159: rate-limit eviction lets a client-chosen visitor id reset its bucket.
2. #186: `POST /api/documents` needs no sign-in and has no rate limit, though
   a successful upload normally makes 2 model calls, more when extraction
   retries.
3. #164: the CLI tests' spawns rely on the setup file's working folder.
4. #173: one `pnpm test` run failed in the agent's session, and it didn't say
   which test.
5. #193: CodeBlock's 2-second reset timer is never cleared.
6. #204: F-49's test shows a list-valued name is no longer read as a name,
   but not that the skill is rejected with a message naming it.

## The next 50

- Keep the shape: one module and its test, a named failing assertion, and a
  `Changes:` line no other task shares.
- Seed it from the 6 follow-ups above and the reviews' 39 Low findings, in 24
  reviews, which
  are briefs already.
- Give doc tasks a check a test can run, such as `scripts/doc-links.test.ts`
  from F-35, or keep them out of the fleet.
- Run the batch check where the agents' tests aren't competing with it, or with
  fewer local slots during a check.
- Probe the cloud lane with one session that reports `git remote -v` before
  dispatching to it.
- Put tasks that must change a shared file (`schema.ts`, `config.ts`,
  `tools.ts`) in a lane of their own that runs one at a time.
