---
description: Run a feature autonomously through Spec → Plan → Work → Review → Release, escalating only genuine one-way-door decisions. Human review happens on the PR, not mid-flight.
argument-hint: <short description of the feature or the Linear/Jira ticket id>
---

Drive the change "$ARGUMENTS" through Plank's harness loop **autonomously**. The goal is a reviewable PR, not a series of approval prompts. Do not stop for human sign-off except on 🔴 one-way-door decisions (see the planner's escalation tiers).

**00 · Worktree — MANDATORY. Never run a feature in the primary checkout.** Before any Spec/Plan/Work, create a dedicated git worktree for this change so the main working directory is never mutated:
```bash
git worktree add ../<repo>-<slug> -b feat/<slug>
```
Do all work inside that worktree. This keeps the harness **local and isolated** — the primary checkout's tracked files are never touched until the PR merges. If a worktree can't be created (not a git repo, dirty index that blocks it), **stop and escalate** — do not fall back to working in the primary checkout. After the PR merges, clean up with `git worktree remove`.

**01–02 · Spec + Plan.** Delegate to the `planner` subagent. It resolves unknowns from `MEMORY.md`/`CLAUDE.md`, then codebase precedent, then staff-level judgment — recording 🟡 decisions as assumptions. If the code is unfamiliar, send the `explorer` first.
- **If the planner raises 🔴 escalations:** surface ONLY those to me, each with a recommended option and the default you'll take otherwise. Proceed on every non-blocked slice meanwhile. An honest 🔴 escalation is the loop working as designed, not a stall — it's the terminal, successful outcome for a genuine one-way door.
- **If there are no 🔴 escalations:** proceed directly to Harden. Do not ask me to approve the plan.

**02.5 · Harden — adversarial pass on the spec, before any code is written.** Run `/harden <spec-file>` (or `bash .claude/scripts/plan-critique.sh --spec-file <spec-file>`) over the planner's spec. This is a bounded critique loop — the complementary tool tries to refute the plan (missing acceptance criteria, untestable DoD, hidden one-way doors, scope creep, over-building), the planner revises, re-critique, converge or hit `HARDEN_MAX_ROUNDS` (default 3). Record every critic finding's disposition in the spec's Assumptions log. Converges (`VERDICT: APPROVED`) → proceed to Work. Cap hit without convergence → **escalate to me** with the open findings; do not proceed to implementation on an unconverged spec.

**02.6 · Stack decision — read it off the plan, don't re-derive it.** The planner's spec carries a `## Stack` block (`Stackable: yes|no` + the bottom-first layer list). `STACK_MODE=off` overrides it to a single PR. Otherwise, if it says **yes**, run `/stack` now to preflight (`gh` ≥ 2.90, `git` ≥ 2.20, the `gh-stack` extension, auth, and whether the repo has stacked PRs enabled) and to `gh stack init` the bottom layer before Work starts. If preflight fails for any reason — including exit code `9`, "stacked pull requests not enabled on this repo" — **degrade to the single-PR path and say so in one line.** A stack is an optimization on reviewability; it is never a gate and never an escalation. See `playbooks/stacked-prs.md`.

**03 · Work.** For each slice, delegate to the `implementer`. One slice at a time, TDD on critical paths. The post-tool hook self-verifies each edit; fix what it flags. Don't expand scope — note adjacent work back to the plan.
- **Stacked runs:** close each slice with `gh stack add -Am "<slice summary>" feat/<slug>-NN-<slice>`, which commits the finished slice and opens the next layer in one step. Build the stack **as you go** — never accumulate every slice on one branch and try to split it afterwards.
- **OPTIONAL:** if this change alters user-visible UI and `/proof` is installed, capture the before-state now — step 00's mandatory worktree means the tree is still at the base branch, the only honest before-moment. See `playbooks/browser-e2e-testing.md` § "Proof of change (visual evidence)".

**04 · Review — cross-tool by default.** Whoever authored the change does **not** review it. Prefer the deterministic runner: `bash .claude/scripts/run-review.sh --round <N>` (`<N>` = this round's counter). It routes the diff to the complementary tool (`codex` by default; `--reviewer claude` when Codex authored), writes a COMPACT review (blocking findings + a single `VERDICT:` line) to `--out`, and the reviewer's full prose to the sibling `<out>.full.md`. Read **only the compact `--out`** into context to drive the loop; the full prose is for provenance only — `cat` it straight into the PR `<details>` in Release, never `Read` it into context. If neither `codex` nor `claude` is on PATH, fall back to `/review` (the `/codex:review` plugin path, or the `reviewer` subagent) and note the review was same-model if so.

- **Stacked runs — review each layer against its own base, not the cumulative diff.** For layer N, run the review with `BASE` pointed at the layer below (`BASE=<branch-below> bash .claude/scripts/run-review.sh --round <N>`). A BLOCKING finding blocks **that layer and every layer above it**; the layers below stay mergeable. That containment is the reason to stack in the first place — don't collapse the stack to make one review easier.

Drive the loop — **converge by severity, not zero findings** (BLOCKING vs. NIT is defined once in `CLAUDE.md` → "BLOCKING vs. NIT"; this loop just applies it):
- Fix **only BLOCKING** findings. Record NITs; never loop on them.
- After each fix, re-run the green-light (tests + lint + typecheck), then re-review (increment `--round`).
- Bound the loop at **`REVIEW_MAX_ROUNDS`** (default 3): converged within the cap → proceed to Release; cap hit still blocking → **escalate, do not merge.** A capped, honestly-reported escalation is a terminal success for this stage — it is not a failure, and it is never a reason to weaken a check or wave through a BLOCKING finding.
- **Fallback chain, not a single reviewer:** `codex` heads the chain, then `agy` (Antigravity), `deepseek`, `gemini`, and finally `claude`. A tool that isn't on PATH, exits nonzero, or returns no single parseable `VERDICT:` line is skipped in favour of the next. The reviewer that actually ran is named in `--out`, together with every tool it skipped and why — and a `claude` verdict is stamped **same-model**, which you must declare rather than pass off as cross-tool.
- **Fail closed:** `run-review.sh` exits nonzero only once *every* reviewer in the chain is missing or unusable — treat any nonzero exit as `CHANGES_REQUESTED` and escalate. Never substitute a silent self-review.

**Optional concept pass — advisory, once, after review round 1.** After the first adversarial review round converges (or in parallel with fixing its findings), you may run `bash .claude/scripts/concept-check.sh` once to audit the realized diff for over-building (concepts/abstractions/config/indirection the change adds beyond what the goal requires). This is **advisory and never a merge gate** — it does not loop and does not block Release regardless of its verdict. Record each finding's disposition (adopt + what changed, or decline + one-line reason) in the PR body's Concepts section. Skip it entirely if `concept-check.sh` exits nonzero (checker unavailable) — that is not a blocker either.

**05 · Release.** Once the reviewer approves:
- Run the full test + lint + typecheck suite from `CLAUDE.md`.
- Generate a walkthrough with `/walkthrough`.
- Append any 🟡 decisions and lessons to `MEMORY.md`.
- Open the PR(s) (this is the one human touchpoint — permissions reserve `git push`/`gh pr create`/`gh stack submit` for an OK).
- **Stacked runs:** replace `gh pr create` with `gh stack submit --auto` (add `--open` for ready-for-review instead of draft), then `gh stack view --json` to read the resulting PR numbers as data. `--auto` generates its own titles and bodies — **do not drop `--auto` to fix that**; reconcile afterwards with `gh pr edit <pr-number> --body-file <file>` per layer, using the same template-detection and reconciliation rules below. Put the full spec + the complete Assumptions/decisions log + the stack map on the **bottom** PR; every other layer carries only its own slice DoD, its own diff summary, its own verification, and one line pointing back to the bottom PR. **Never merge the stack unattended** — `gh stack merge` is all-or-nothing for everything below the target, and its `ask`-tier entry does not prompt under the shipped `bypassPermissions` default, so ask in-conversation first. Full mechanics + exit-code handling: `playbooks/stacked-prs.md`.
- **First, detect a repo PR template** — check (case-insensitive) `.github/pull_request_template.md`, `.github/PULL_REQUEST_TEMPLATE.md`, the repo root, and `docs/`:
  - **Single template found** → use it, ask nothing.
  - **`.github/PULL_REQUEST_TEMPLATE/` directory found** (multiple templates) → prefer `default.md`; else pick by filename matching the change type; else ask the human which applies. Either way, pass the **repo-relative file path** to `--template` (`gh` resolves it as a file, not a bare name — `gh pr create --template default.md` from the repo root can fail; `gh pr create --template .github/PULL_REQUEST_TEMPLATE/default.md` is unambiguous).
  - **Nothing found** → compose the body from scratch, as below.
  - **Reconciliation — the template is the skeleton, harness content is additive.** Fill every template section on its own terms; never delete, reorder, or blank one — if a section genuinely doesn't apply, write `n/a — <reason>`. Append whichever harness-mandated blocks the template lacks inside a single trailing `<details><summary>Harness evidence</summary>` block, so the template's own shape stays visually dominant. If a template section already covers a harness block (e.g. its own `## Testing`), fill the template's section and drop the duplicate — never say the same thing twice.
  - Either way, the PR body must end up including: the spec, the **Assumptions/decisions log**, what changed, and how it was verified — so a human reviews the *outcome* asynchronously in minutes.
- **OPTIONAL:** after `gh pr create`, run `/proof` to capture the after-state and post the evidence comment. Non-blocking — absence of proof never delays or gates the PR. See `playbooks/browser-e2e-testing.md` § "Proof of change (visual evidence)".

Report at the end: what shipped, every 🟡 decision made, and any 🔴 item still awaiting my input.
