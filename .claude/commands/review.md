---
description: Independent cross-tool review of the current branch — the *other* tool reviews the diff (Codex first, then Antigravity/DeepSeek/Gemini, else the reviewer subagent), one pass, severity-tagged verdict.
argument-hint: (optional) a focus area, e.g. "security" or "the migration"
---

Review the changes on the current branch with **a different tool than the one that wrote them**. Independence is the entire point: a same-model self-review shares the author's blind spots; a different model doesn't. Focus: ${ARGUMENTS:-everything that changed}.

## Deterministic path (preferred when the reviewer CLI is on PATH)
Prefer `bash .claude/scripts/run-review.sh --round <N>` over the interactive paths below whenever any reviewer CLI in the chain is available on PATH — it produces a **machine-checkable verdict** instead of relying on the transcript: it writes a COMPACT review (blocking findings + a single `VERDICT:` line) to `--out`, the reviewer's full prose to the sibling `<out>.full.md`, and prints exactly one `VERDICT:` line on stdout. Read `--out` into context; only `cat` the `.full.md` into a PR `<details>` for provenance — never read it into context.
- Reviewer defaults to `codex` (override with `--reviewer <tool>` or `REVIEWER=<tool>`); `--base` defaults to `origin/<default-branch>`.
- **Fallback chain — `codex → agy (Antigravity) → deepseek → gemini → claude`.** The primary only *heads* the chain. A tool is skipped and the next one reviews when its CLI isn't on PATH, when the run exits nonzero, or when the output carries no single parseable `VERDICT:` line — a reviewer that runs cleanly but answers unusably is a failure, not an approval. Set `REVIEWER_CHAIN=<one tool>` to disable fallback, or to any order you want.
- **A fallback is never silent.** `--out` names the reviewer that actually ran plus every tool it skipped and why, and `claude` — deliberately last, because the session usually authored the change — additionally gets a `SAME-MODEL REVIEW` stamp. Carry both into the verdict; never present a same-model review as cross-tool.
- **Fail-closed by exit code:** the script exits nonzero (and prints no usable `VERDICT:`) only once *every* reviewer in the chain is missing or unusable. Treat a nonzero exit exactly like `CHANGES_REQUESTED` — escalate, do not approve.
- Requires at least one chain CLI on PATH. If none is installed, fall back to the interactive paths below (the `/codex:review` plugin path works without a local CLI).

## Who reviews (whoever implemented does NOT review) — interactive/fallback paths
Use these when `run-review.sh` isn't applicable (no reviewer CLI on PATH, or you want the interactive transcript).
1. Show the diff scope first: `git diff --stat main...HEAD`.
2. **Prefer Codex as the independent reviewer.** If the `codex` plugin is installed, have Codex review the branch diff instead of Claude:
   - Confirm readiness (`/codex:setup`, or `codex-companion.mjs setup --json` → require `ready: true`).
   - Run the review (`/codex:review --base main`, or `codex-companion.mjs adversarial-review --wait --json --base main`). It returns a structured verdict — `approve` / `needs-attention` — with severity-tagged findings (`critical|high|medium|low`). This plugin path does **not** require the `codex` CLI on PATH.
3. **No cross-tool CLI at all → fall back to the `reviewer` subagent** (Claude reviewing Claude). This is allowed, but **say so explicitly** in the verdict — never present a same-model review as if it were cross-tool. Reach for it only after the chain above is exhausted; another *different* model is always worth more than a same-model second opinion.

## Severity is what makes the verdict meaningful
Tag every finding, because only the blocking ones matter for a merge decision. The canonical line is drawn once in `CLAUDE.md` → "BLOCKING vs. NIT" — this is that same definition, kept inline so this command works standalone:
- **BLOCKING** — a correctness bug, a security or data-loss risk, a broken public contract/API, a regression, or an unmet acceptance criterion from the spec. (Codex `critical`/`high` are candidates; the definition wins over the raw label.)
- **NIT** — style, naming, formatting, subjective preference, optional refactors, doc wording, speculative "could also." (Codex `medium`/`low`.) **Record these; they never block.**

## Output
Return one verdict line — `VERDICT: APPROVED` (no BLOCKING findings) or `VERDICT: CHANGES_REQUESTED` (≥1 BLOCKING) — plus:
- **Reviewer:** which tool actually reviewed (`codex` / `agy` / `deepseek` / `gemini` / `claude-fallback`), and — when the chain fell through — which tools were skipped and why.
- **Blocking:** each as `file:line — what's wrong — what "good" looks like`.
- **Nits:** recorded, non-blocking.
- **Evidence:** tests re-run and whether they fail without the change.

The change against any spec in the branch, the `CLAUDE.md` "do not touch" list, and the `MEMORY.md` failure log is in scope for the reviewer.

**Fail closed.** If the chosen reviewer can't run, or returns no parseable verdict → **escalate, do not approve.** With `run-review.sh`, this is enforced by exit code: nonzero exit means no valid verdict — treat it as `CHANGES_REQUESTED` and escalate. Never substitute a silent self-review for the cross-tool review. **An honest escalation is a terminal success for this stage, not a failure** — it satisfies the review bar exactly as a converged APPROVE does; never weaken a check or relabel a BLOCKING finding to dodge it.

Do not fix anything in this command — **review only**, one pass. The bounded fix → re-review → converge loop is driven by `/feature` (step 04). If you want fixes, run `/feature` or hand the findings to the implementer.
