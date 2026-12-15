#!/usr/bin/env bash
#
# ADVISORY. One CONCEPT-MINIMALISM pass over the realized branch diff, by the
# COMPLEMENTARY tool. This never gates a merge — it hunts over-building
# (concepts, abstractions, config, or indirection the diff adds beyond what
# the goal requires) and proposes deletions/simplifications; the CALLER
# dispositions every finding (adopt or decline-with-rationale) and records
# that in the PR body. A nonzero exit is a checker FAILURE to surface in the
# PR, never an implicit MINIMAL.
#
# REVIEWER CHAIN. Codex is the primary checker. If its CLI is missing, the run
# fails, or the output carries no single parseable VERDICT as its final line,
# the next tool in the chain is tried — Antigravity (`agy`), DeepSeek, Gemini,
# then Claude. `claude` is last because the session usually authored the diff,
# so its verdict is a same-model check and is stamped as one in --out.
#
# Usage:
#   concept-check.sh [--reviewer codex|agy|deepseek|gemini|claude] [--base <ref>] [--out <file>]
#     --reviewer <t>  the PRIMARY checker; the rest of the chain still follows it.
#
# Env (defaults shown):
#   REVIEWER       <tool>         (default: codex — the session authors, Codex checks)
#   REVIEWER_CHAIN <tool ...>     (default: unset; overrides the whole chain. Set it
#                                  to ONE tool to disable fallback entirely.)
#   CODEX_MODEL    <codex model>  (default: unset — inherits the codex CLI's own default)
#   CODEX_EFFORT   <effort tier>  (default: medium)
#   BASE           <git ref>      (default: origin/<default-branch>, else origin/main)
#
# Exit: 0 = a VERDICT line was produced (read it — MINIMAL vs SIMPLIFY are
#       both success, this never blocks) · 1 = every checker in the chain failed
#       (surface in the PR, do not guess) · 2 = usage error
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE="$HERE/concept-reviewer.md"
. "$HERE/reviewer-chain.sh"

REVIEWER="${REVIEWER:-}"
BASE="${BASE:-}"
OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --reviewer) REVIEWER="$2"; shift 2;;
    --base)     BASE="$2"; shift 2;;
    --out)      OUT="$2"; shift 2;;
    -h|--help)  grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) echo "unknown arg: $1" >&2; exit 2;;
  esac
done

[ -f "$TEMPLATE" ] || { echo "missing $TEMPLATE" >&2; exit 1; }

# Default primary: Codex — the interactive session (Claude) authors, so the
# COMPLEMENTARY tool checks. Pass --reviewer claude only when Codex authored.
REVIEWER="${REVIEWER:-codex}"
reviewer_known "$REVIEWER" \
  || { echo "unknown reviewer '$REVIEWER' (expected codex|agy|deepseek|gemini|claude)" >&2; exit 2; }

# Default BASE to origin/<default-branch>.
if [ -z "$BASE" ]; then
  # `|| DEF=""`: a clone without origin/HEAD must reach the fallback, not trip set -e.
  DEF="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')" || DEF=""
  BASE="origin/${DEF:-main}"
fi

OUT="${OUT:-$(mktemp -t concept-check.XXXXXX).md}"
DIFF_RANGE="${BASE}...HEAD"   # three-dot: branch changes since the merge-base

# Lockfiles are never concepts — exclude them so a regenerated lockfile can't
# drown the signal.
DIFFSTAT="$(git --no-pager diff --stat "$DIFF_RANGE" -- ':(exclude)package-lock.json' ':(exclude)*.lock' 2>/dev/null || true)"
DIFF="$(git --no-pager diff "$DIFF_RANGE" -- ':(exclude)package-lock.json' ':(exclude)*.lock')" \
  || { echo "git diff against $BASE failed — unknown ref? fetch origin?" >&2; exit 1; }
[ -n "$DIFF" ] || { echo "empty diff vs $BASE — nothing to check" >&2; exit 1; }

PROMPT="$(cat "$TEMPLATE")
================= BRANCH DIFF (vs merge-base with $BASE; lockfiles excluded) =================
$DIFFSTAT

$DIFF
==============================================================
Produce the CONCEPT LEDGER, the per-concept verdicts, then the final VERDICT line."

EFFORT=""
FAIL_REASON=""

# One attempt: run <tool>, then enforce EXACTLY ONE verdict as the FINAL line —
# same contract as run-review.sh/plan-critique.sh, plus the trailing-content
# rule. Zero, multiple, malformed, or trailing content = this tool failed, and
# the next one in the chain gets a turn.
attempt_reviewer() {
  tool="$1"
  if [ "$tool" = "codex" ]; then
    # CODEX_MODEL is unset by default — inherit whatever ~/.codex/config.toml
    # sets rather than pinning a model here (no hardcoded model in the scaffold).
    EFFORT="${CODEX_EFFORT:-medium}"
    MODEL_ARGS=()
    [ -n "${CODEX_MODEL:-}" ] && MODEL_ARGS=(-m "$CODEX_MODEL")
    if ! codex exec ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} -c model_reasoning_effort="$EFFORT" -s read-only -o "$OUT" "$PROMPT" </dev/null >/dev/null 2>&1; then
      FAIL_REASON="codex checker command failed"; return 1
    fi
  else
    EFFORT=""
    if ! reviewer_run_prompt "$tool" "$PROMPT" "$OUT"; then
      FAIL_REASON="$tool checker command failed"; return 1
    fi
  fi
  reviewer_normalize_verdict "$OUT" 'MINIMAL|SIMPLIFY'
  if ! VERDICT="$(reviewer_verdict "$OUT" 'MINIMAL|SIMPLIFY')"; then
    FAIL_REASON="$tool produced no single parseable VERDICT line"; return 1
  fi
  LASTLINE="$(grep -vE '^[[:space:]]*$' "$OUT" | tail -n1)"
  if [ "$LASTLINE" != "$VERDICT" ]; then
    FAIL_REASON="$tool put trailing content after its VERDICT line"; return 1
  fi
}

CHAIN="$(reviewer_resolve_chain "$REVIEWER")"
REVIEWER_USED=""
SKIPPED=""
VERDICT=""
for TOOL in $CHAIN; do
  if ! reviewer_known "$TOOL"; then
    SKIPPED="${SKIPPED}  - ${TOOL}: not a checker this script can drive
"; continue
  fi
  if ! command -v "$TOOL" >/dev/null 2>&1; then
    SKIPPED="${SKIPPED}  - ${TOOL}: CLI not on PATH
"; continue
  fi
  if attempt_reviewer "$TOOL"; then REVIEWER_USED="$TOOL"; break; fi
  SKIPPED="${SKIPPED}  - ${TOOL}: ${FAIL_REASON}
"; echo "checker '$TOOL' unusable (${FAIL_REASON}) — falling back" >&2
done

if [ -z "$REVIEWER_USED" ]; then
  echo "no checker in chain '$CHAIN' produced a usable verdict — surface this in the PR" >&2
  printf '%s' "$SKIPPED" >&2
  exit 1
fi

# Provenance is PREPENDED, never appended: the VERDICT must stay the final line
# of --out, which is the contract every caller of this script parses.
NOTE=""
[ -z "$SKIPPED" ] || NOTE="(checker fallback: ran \`$REVIEWER_USED\` after skipping —
${SKIPPED})
"
if reviewer_is_same_model "$REVIEWER_USED"; then
  NOTE="${NOTE}(SAME-MODEL CHECK: \`$REVIEWER_USED\` checked a diff a Claude session most likely
authored. This is NOT a cross-tool check — declare it when dispositioning.)
"
fi
if [ -n "$NOTE" ]; then
  PREPEND="$(mktemp -t concept-check-note.XXXXXX)"
  { printf '%s\n' "$NOTE"; cat "$OUT"; } >"$PREPEND"
  cp "$PREPEND" "$OUT"
  rm -f "$PREPEND"
fi

echo "reviewer=$REVIEWER_USED primary=$REVIEWER base=$BASE effort=${EFFORT:-inherited} out=$OUT" >&2
echo "$VERDICT"
