---
description: Turn the current plan's slices into a stack of small, independently reviewable PRs using gh-stack. Falls back to a single PR whenever stacking isn't available or isn't worth it — never a gate.
argument-hint: (optional) the feature slug, or a stack/PR number to check out an existing stack
---

Drive "$ARGUMENTS" (or the current branch's feature) as a **stacked PR chain**: one plan slice per layer, each layer reviewable on its own diff. Implements `playbooks/stacked-prs.md` — read it for the rationale, exit-code table, and PR-body reconciliation rules. Only the operational steps are restated here.

**This command never blocks a change.** Every failure path degrades to a single PR and says so.

---

**1 · Preflight — check, then decide.** Run these and branch on the results:
```bash
gh --version                       # need >= 2.90
git --version                      # need >= 2.20
gh extension list | grep -q gh-stack || gh extension install github/gh-stack
gh auth status                     # not authenticated -> escalate; never touch credentials
```
Then confirm the repo has stacked PRs enabled by running any `gh stack` command and checking the exit code — **exit 9 means the feature isn't enabled on this repo: degrade to a single PR and stop here.** That is a normal outcome, not an escalation.

Set `git config rerere.enabled true` once so repeated conflicts across the cascade resolve themselves.

**2 · Decide whether to stack at all.** Honor `STACK_MODE` first — if it is `off`, open a single PR and stop. Otherwise (`auto`, the default) stack only when the planner's slice list has **≥ 2 independently reviewable slices** in a defensible merge order, and no more than `STACK_MAX_LAYERS` (default `5`) of them — a plan wanting a deeper tower should be split into separate features, so escalate for a re-slice instead of building it. Do NOT stack a single-slice plan, a hotfix, slices that aren't independently coherent, or work spread across forks. If you don't stack, say which condition failed in one line and hand back to the normal single-PR Release path.

**3 · Build the stack as you implement — never split a finished branch afterwards.**
```bash
gh stack init --base <trunk> feat/<slug>-01-<slice>
# implement slice 1
gh stack add -Am "feat: <slice 1 summary>" feat/<slug>-02-<slice>
# implement slice 2 ...
```
`-A` stages everything including untracked files; `-u` stages tracked files only; they're mutually exclusive and both require `-m`. Always pass the explicit branch argument — never rely on TTY detection.

**4 · Review each layer against its own base, not the cumulative diff.** For layer N, the diff that matters is `layer-N-1..layer-N`. Run the normal review path per layer with `BASE` pointed at the layer below (`BASE=<branch-below> bash .claude/scripts/run-review.sh --round <N>`). A BLOCKING finding blocks **that layer and everything above it** — the layers below stay mergeable, and that is the whole point of stacking.

**5 · Publish.**
```bash
gh stack submit --auto     # add --open for ready-for-review instead of draft
gh stack view --json       # read state as JSON; never parse the human output
```

**6 · Reconcile PR bodies — `--auto` writes its own titles and bodies, which is not the harness contract.** Do not drop `--auto` to fix this; fix it afterwards with `gh pr edit <pr-number> --body-file <file>` per layer, building each body the way `/feature` step 05 does (repo PR template as the skeleton, harness blocks appended in a trailing `<details>`). Split the content so nothing repeats N times:
- **Bottom PR** — the full spec, the complete Assumptions/decisions log, and the stack map (every layer in order, with links).
- **Every other PR** — its slice's DoD, what changed *in this layer only*, how it was verified, and one line pointing back to the bottom PR for the full spec.

**7 · Keep it in sync.** After anything merges or trunk moves:
```bash
gh stack sync --prune
gh stack view --json       # ALWAYS re-read: on divergence, sync changes nothing and still exits 0
```
To amend a published layer, check out the **owning** layer first (`gh stack checkout <branch>` or `gh stack down <n>`), commit, then `gh stack rebase --upstack` and `gh stack push`.

**8 · Merging is a human decision — ask in-conversation first.** `gh stack merge <pr-number> --yes` merges that PR **and every unmerged PR below it**; it is all-or-nothing, and a merge queue overrides any method flag. The `ask`-tier permission entry does **not** prompt under the shipped `"defaultMode": "bypassPermissions"`, so you must ask explicitly ("OK to merge PRs #A–#C as one stack merge?") and stop if declined. After merging, run `gh stack sync --prune` and re-read `gh stack view --json`.

---

**Never call `gh stack modify`** — it is TUI-only with no non-interactive path. If the stack needs reordering, folding, dropping, or renaming, **escalate to the human** and describe the restructure you'd want.

**Branch on exit codes, never on stderr text.** `0` continue · `2` re-checkout or fall back · `3` resolve then `gh stack rebase --continue` · `4` retry once then escalate · `5` fix your own invocation · `6` ambiguous branch, escalate (never guess) · `7` `--continue`/`--abort` · `8` locked by another process, wait or escalate but **never force** · `9` not enabled, degrade to a single PR · `10` escalate, recovery is interactive.

**Worktrees:** run every `gh stack` command from inside the feature worktree. Stack metadata is local and untracked, so removing the worktree drops it — the stack still exists on GitHub and `gh stack checkout <pr-number>` re-materializes it.

Report at the end: the layer→slice map, each layer's PR number and review verdict, and anything that made you fall back to a single PR.
