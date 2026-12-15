---
description: Adversarially harden the planner's spec BEFORE implementation starts — bounded critique loop between the complementary tool (critic) and the planner (author), converging on VERDICT APPROVED or escalating to a human.
argument-hint: <path to the spec file, e.g. a scratch spec.md the planner just wrote>
---

Harden the spec/plan at `$ARGUMENTS` (step 02.5 of `/feature`, between Plan and Work). No code
has been written yet — this is a design-time adversarial pass, not a code review. The critic
tries to **refute the plan**: missing acceptance criteria, untestable Definitions of Done,
hidden one-way doors, scope creep, over-building. It never rewrites the plan — you (the
planner/author) do.

## Loop, bounded by `HARDEN_MAX_ROUNDS` (default 3)

```bash
bash .claude/scripts/plan-critique.sh --spec-file "$ARGUMENTS" --thread <scratch>/thread.md --out <scratch>/round.md
```

- Reviewer defaults to `codex` (override with `--reviewer claude`/`REVIEWER=claude` when Codex
  authored the spec). `--thread` carries prior rounds so resolved findings aren't re-raised; the
  critic's reasoning effort escalates from round 2 on automatically.
- **Fallback chain:** the primary only *heads* the chain — `codex → agy (Antigravity) → deepseek →
  gemini → claude`. A tool whose CLI is absent, that exits nonzero, or that returns no single
  parseable `VERDICT:` line is skipped and the next one critiques instead. Whatever ran is named in
  the stderr line and in `--out`; a `claude` critique is additionally stamped as **same-model** and
  must be declared as such. `REVIEWER_CHAIN=<one tool>` disables fallback.
- **Fail closed:** nonzero exit means *every* critic in the chain was missing or unusable — the
  critique call failed, or the output has no single parseable `VERDICT:` line. Treat any nonzero exit as `CHANGES_REQUESTED`
  and escalate — never guess a verdict.
- Read the compact `--out` (tagged findings + the `VERDICT:` line).

**`VERDICT: CHANGES_REQUESTED`** → address every `[BLOCKER]` and reasonable `[SHOULD]` by editing
the spec file directly, then re-run the loop (increment the round):
- **Keep the plan MINIMAL — think for yourself, don't let the critic ratchet up complexity.**
  Prefer the simplest resolution: often that means simplifying, narrowing scope, or declining a
  `[SHOULD]` with a one-line rationale — not adding a field, abstraction, or subsystem.
- Record every critic finding's disposition (accepted + how, or declined + why) as a line in the
  spec's **Assumptions** log — the trail a reviewer or PR reader can audit later.
- A finding that raises a genuine 🔴 one-way-door fork only a human can decide is not yours to
  resolve — surface it per the planner's escalation tiers instead of guessing.

**`VERDICT: APPROVED`** → converged. Proceed to Work (03) with the hardened spec.

**Cap hit (`HARDEN_MAX_ROUNDS` rounds without convergence)** → stop. This is a terminal, honest
stop, not a forced approval — per `CLAUDE.md`'s escalation-is-terminal-success rule, reporting
"capped, here's the open finding" satisfies this stage's bar. Surface the open
`[BLOCKER]`/`[SHOULD]` findings and the round history to the human and wait — do **not** proceed
to implementation on an unconverged spec, and never weaken the critique to force `APPROVED`.

Report at the end: rounds run, the final verdict, and every critic finding's disposition.
