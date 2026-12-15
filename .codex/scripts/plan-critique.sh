#!/usr/bin/env bash
#
# One deterministic adversarial CRITIQUE round over a spec/plan file, BEFORE
# any implementation starts. This script is ONLY the independent critic — it
# never revises the plan. Prints exactly one `VERDICT:` line on stdout and
# writes the tagged findings + VERDICT to --out; this is the deterministic
# path for /harden and /feature step 02.5 (the bounded LOOP — critique ->
# author revises -> re-critique, to convergence or HARDEN_MAX_ROUNDS — is
# driven by the caller). No GitHub coupling: the plan lives in a local
# --spec-file, not an issue.
#
# REVIEWER CHAIN. Codex is the primary critic. If its CLI is missing, the run
# fails, or the output carries no single parseable VERDICT, the next tool in the
# chain is tried — Antigravity (`agy`), DeepSeek, Gemini, then Claude. `claude`
# is last because the planner is usually a Claude session, so its verdict is a
# same-model critique and is stamped as one in --out. Exhausting the chain exits
# nonzero — escalate, do not proceed.
#
# Usage:
#   plan-critique.sh --spec-file <f> [--issue <N>] [--thread <f>] [--out <file>] [--reviewer <tool>]
#     --spec-file <f>  the spec/plan under review (required).
#     --issue <N>      optional; when set AND `gh` is on PATH, the issue body is
#                       appended as extra context (acceptance-criteria cross-check).
#                       Never required — the spec file is always the source of truth.
#     --thread <f>     prior critique rounds (transcript); empty/missing = round 1.
#     --reviewer <t>   the PRIMARY critic (codex|agy|deepseek|gemini|claude); the
#                       rest of the chain still follows it.
#
# Env (defaults shown):
#   REVIEWER       <tool>         (default: codex — the planner authors, Codex critiques)
#   REVIEWER_CHAIN <tool ...>     (default: unset; overrides the whole chain. Set it
#                                  to ONE tool to disable fallback entirely.)
#   CODEX_MODEL    <codex model>  (default: unset — inherits the codex CLI's own default)
#   CODEX_EFFORT   <effort tier>  (default: medium; a non-empty --thread escalates to high)
#
# Exit: 0 = a VERDICT line was produced (read it to branch) · 1 = every critic in
#       the chain failed (escalate, do not guess) · 2 = usage error
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE="$HERE/plan-reviewer.md"
. "$HERE/reviewer-chain.sh"

usage() {
  grep '^#' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

REVIEWER="${REVIEWER:-}"
SPEC_FILE=""
ISSUE=""
THREAD=""
OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --spec-file) SPEC_FILE="$2"; shift 2;;
    --issue)     ISSUE="$2"; shift 2;;
    --thread)    THREAD="$2"; shift 2;;
    --out)       OUT="$2"; shift 2;;
    --reviewer)  REVIEWER="$2"; shift 2;;
    -h|--help)   grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) echo "unknown arg: $1" >&2; usage;;
  esac
done

[ -n "$SPEC_FILE" ] || { echo "--spec-file is required" >&2; usage; }
[ -f "$SPEC_FILE" ] || { echo "no such spec file: $SPEC_FILE" >&2; exit 1; }
[ -z "$ISSUE" ] || case "$ISSUE" in ''|*[!0-9]*) echo "--issue must be a number" >&2; usage;; esac
[ -f "$TEMPLATE" ] || { echo "missing critic prompt: $TEMPLATE" >&2; exit 1; }

# Default primary: Codex — the planner authors the spec, so the COMPLEMENTARY
# tool critiques it. Pass --reviewer claude only when Codex authored the spec.
REVIEWER="${REVIEWER:-codex}"
reviewer_known "$REVIEWER" \
  || { echo "unknown reviewer '$REVIEWER' (expected codex|agy|deepseek|gemini|claude)" >&2; exit 2; }

OUT="${OUT:-$(mktemp -t plan-critique.XXXXXX).md}"

# Optional: append the issue body as extra cross-check context. Never required —
# the spec file, not the issue, is the source of truth for the plan.
ISSUE_CONTEXT=""
if [ -n "$ISSUE" ] && command -v gh >/dev/null; then
  ISSUE_CONTEXT="$(gh issue view "$ISSUE" 2>/dev/null || true)"
fi

PRIOR="(none — round 1)"
if [ -n "$THREAD" ] && [ -f "$THREAD" ] && [ -s "$THREAD" ]; then PRIOR="$(cat "$THREAD")"; fi

PROMPT="$(cat "$TEMPLATE")
================= SPEC/PLAN UNDER REVIEW =================
$(cat "$SPEC_FILE")
${ISSUE_CONTEXT:+================= LINKED ISSUE (context only, not the source of truth) =================
$ISSUE_CONTEXT
}================= PRIOR CRITIQUE THREAD (do NOT re-raise resolved items) =================
$PRIOR
=============================================================
Produce your tagged findings for THIS round only, then the final VERDICT line.
Do not re-raise items already resolved in the thread."

EFFORT=""
FAIL_REASON=""

# One attempt: run <tool>, then require exactly one parseable VERDICT from it.
# A tool that runs fine but returns an unusable verdict counts as a failure and
# hands off to the next tool, same as a crash.
attempt_reviewer() {
  tool="$1"
  if [ "$tool" = "codex" ]; then
    # CODEX_MODEL is unset by default — inherit whatever ~/.codex/config.toml
    # sets rather than pinning a model here (no hardcoded model in the scaffold).
    # Effort scales like the code reviewer: round 1 (empty --thread) runs at
    # CODEX_EFFORT (default medium); later rounds (non-empty --thread) escalate
    # to high, unless CODEX_EFFORT is set explicitly, which forces one tier.
    if [ -n "${CODEX_EFFORT:-}" ]; then EFFORT="$CODEX_EFFORT"
    elif [ "$PRIOR" = "(none — round 1)" ]; then EFFORT="medium"
    else EFFORT="high"; fi
    MODEL_ARGS=()
    [ -n "${CODEX_MODEL:-}" ] && MODEL_ARGS=(-m "$CODEX_MODEL")
    if ! codex exec ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} -c model_reasoning_effort="$EFFORT" -s read-only -o "$OUT" "$PROMPT" </dev/null >/dev/null 2>&1; then
      FAIL_REASON="codex critic command failed"; return 1
    fi
  else
    EFFORT=""
    if ! reviewer_run_prompt "$tool" "$PROMPT" "$OUT"; then
      FAIL_REASON="$tool critic command failed"; return 1
    fi
  fi
  reviewer_normalize_verdict "$OUT" 'APPROVED|CHANGES_REQUESTED'
  if ! VERDICT="$(reviewer_verdict "$OUT" 'APPROVED|CHANGES_REQUESTED')"; then
    FAIL_REASON="$tool produced no single parseable VERDICT line"; return 1
  fi
}

CHAIN="$(reviewer_resolve_chain "$REVIEWER")"
REVIEWER_USED=""
SKIPPED=""
VERDICT=""
for TOOL in $CHAIN; do
  if ! reviewer_known "$TOOL"; then
    SKIPPED="${SKIPPED}  - ${TOOL}: not a critic this script can drive
"; continue
  fi
  if ! command -v "$TOOL" >/dev/null 2>&1; then
    SKIPPED="${SKIPPED}  - ${TOOL}: CLI not on PATH
"; continue
  fi
  if attempt_reviewer "$TOOL"; then REVIEWER_USED="$TOOL"; break; fi
  SKIPPED="${SKIPPED}  - ${TOOL}: ${FAIL_REASON}
"; echo "critic '$TOOL' unusable (${FAIL_REASON}) — falling back" >&2
done

if [ -z "$REVIEWER_USED" ]; then
  echo "no critic in chain '$CHAIN' produced a usable verdict — escalate, do not proceed" >&2
  printf '%s' "$SKIPPED" >&2
  exit 1
fi

# Provenance goes in --out, which the caller DOES read: a fallback that isn't
# visible in the critique is a silent downgrade of the harden bar.
if [ -n "$SKIPPED" ]; then
  { echo; echo "(critic fallback: ran \`$REVIEWER_USED\` after skipping —"; printf '%s' "$SKIPPED"; echo ")"; } >>"$OUT"
fi
if reviewer_is_same_model "$REVIEWER_USED"; then
  { echo; echo "(SAME-MODEL CRITIQUE: \`$REVIEWER_USED\` critiqued a plan a Claude session most likely"; \
    echo "authored. This is NOT a cross-tool critique — declare it in the verdict.)"; } >>"$OUT"
fi

echo "reviewer=$REVIEWER_USED primary=$REVIEWER spec=$SPEC_FILE round=$([ "$PRIOR" = "(none — round 1)" ] && echo 1 || echo "2+") effort=${EFFORT:-inherited} out=$OUT" >&2

if [ -n "$THREAD" ]; then
  { echo "## Critique round — $REVIEWER_USED"; echo; cat "$OUT"; echo; } >> "$THREAD"
fi

echo "$VERDICT"
