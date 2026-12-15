#!/usr/bin/env bash
#
# One deterministic adversarial code-review round over the current branch
# diff, by the COMPLEMENTARY tool. Prints exactly one `VERDICT:` line on
# stdout and writes a COMPACT review (blocking findings + VERDICT) to --out,
# plus the reviewer's FINAL review message to a sibling <out>.full.md. The
# caller READS --out (small — keeps its context clean) and only `cat`s the
# .full.md into a PR <details> for provenance — never into context. This is
# the deterministic path for /review and /feature step 04; the bounded LOOP
# (fix blocking -> green-light -> re-review, to convergence or
# REVIEW_MAX_ROUNDS) is driven by the caller. Severity call stays on the
# reviewer: only correctness/security/data-loss/broken-contract/regression/
# unmet-AC are BLOCKING; the rest are NITs.
#
# REVIEWER CHAIN. Codex is the primary reviewer. If its CLI is missing, the run
# fails, or the output carries no single parseable VERDICT, the next tool in the
# chain is tried — Antigravity (`agy`), DeepSeek, Gemini, then Claude. The point
# is to degrade to a DIFFERENT cross-tool reviewer rather than to a self-review;
# `claude` is last because a Claude session usually authored the change, and any
# verdict it returns is stamped as a same-model review in --out. Exhausting the
# chain exits nonzero — escalate, do not merge.
#
# Usage:
#   run-review.sh [--reviewer codex|agy|deepseek|gemini|claude] [--base <ref>] [--out <file>] [--round <N>]
#     --reviewer <t>  the PRIMARY reviewer; the rest of the chain still follows it.
#     --round <N>  the loop round (default 1); selects the Codex effort tier (see CODEX_EFFORT).
#
# Env (defaults shown):
#   REVIEWER       <tool>         (default: codex — the session authors, Codex reviews)
#   REVIEWER_CHAIN <tool ...>     (default: unset; overrides the whole chain. Set it
#                                  to ONE tool to disable fallback entirely.)
#   CODEX_MODEL    <codex model>  (default: unset — inherits the codex CLI's own default)
#   CODEX_EFFORT   <effort tier>  (default: medium; round >= 2 escalates to high unless set)
#   BASE           <git ref>      (default: origin/<default-branch>, else origin/main)
#   ISSUE          <number>       (optional; lets the prompt reviewers check acceptance criteria)
#   REPO_SLUG      owner/name     (optional; used with ISSUE to fetch the spec)
#
# Exit: 0 = a VERDICT line was produced (read it to branch) · 1 = every reviewer
#       in the chain failed · 2 = usage error
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/reviewer-chain.sh"

REVIEWER="${REVIEWER:-}"
BASE="${BASE:-}"
OUT=""
ROUND=1
while [ $# -gt 0 ]; do
  case "$1" in
    --reviewer) REVIEWER="$2"; shift 2;;
    --base)     BASE="$2"; shift 2;;
    --out)      OUT="$2"; shift 2;;
    --round)    ROUND="$2"; shift 2;;
    -h|--help)  grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) echo "unknown arg: $1" >&2; exit 2;;
  esac
done
case "$ROUND" in ''|*[!0-9]*) echo "--round must be a positive integer" >&2; exit 2;; esac
[ "$ROUND" -ge 1 ] || { echo "--round must be >= 1" >&2; exit 2; }

# Default primary: Codex — the interactive session (Claude) authors, so the
# COMPLEMENTARY tool reviews. Pass --reviewer claude only when Codex authored.
REVIEWER="${REVIEWER:-codex}"
reviewer_known "$REVIEWER" \
  || { echo "unknown reviewer '$REVIEWER' (expected codex|agy|deepseek|gemini|claude)" >&2; exit 2; }

# Default BASE to origin/<default-branch>.
if [ -z "$BASE" ]; then
  # `|| DEF=""`: a clone without origin/HEAD must reach the fallback, not trip set -e.
  DEF="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')" || DEF=""
  BASE="origin/${DEF:-main}"
fi

OUT="${OUT:-$(mktemp -t run-review.XXXXXX).md}"
FULL="${OUT%.md}.full.md"     # sibling: the raw prose review, for PR provenance only (never Read)
DIFF_RANGE="${BASE}...HEAD"   # three-dot: branch changes since the merge-base

# Optional: pull the issue spec so the reviewer can check acceptance criteria.
SPEC=""
if [ -n "${ISSUE:-}" ] && [ -n "${REPO_SLUG:-}" ] && command -v gh >/dev/null; then
  SPEC="$(gh issue view "$ISSUE" -R "$REPO_SLUG" 2>/dev/null || true)"
fi

BLOCKING_DEF="BLOCKING = a correctness bug, a security or data-loss risk, a broken \
public contract/API, a regression, or an unmet acceptance criterion from the issue. \
Everything else (style, naming, formatting, subjective preference, optional \
refactors, doc wording, speculative 'could also') is a NIT and must NOT block."

# Every non-Codex tool in the chain gets the same adversarial prompt and emits
# the VERDICT line natively — 1 call. Codex can't take a custom prompt alongside
# its native `review --base`, so it runs its own two-call arm below.
PROMPT="You are an ADVERSARIAL code reviewer. Review ONLY the branch diff below
(\`git diff ${DIFF_RANGE}\`) for THIS repo. Read AGENTS.md first. Triage every
finding with a tag: [BLOCKER] / [SHOULD] / [NIT]. ${BLOCKING_DEF}
Be concrete: cite file:line and say what is wrong and what 'good' looks like.
Output a tagged findings list, then EXACTLY ONE final line:
'VERDICT: APPROVED' if there are no [BLOCKER]s, else 'VERDICT: CHANGES_REQUESTED'.
${SPEC:+=== ISSUE SPEC (check acceptance criteria) ===
$SPEC
}=== BRANCH DIFF UNDER REVIEW ===
$(git --no-pager diff "$DIFF_RANGE")"

EFFORT=""
FAIL_REASON=""

run_codex() {
  # CODEX_MODEL is unset by default — inherit whatever ~/.codex/config.toml
  # sets rather than pinning a model here (no hardcoded model in the scaffold).
  # Effort by round: round 1 runs at CODEX_EFFORT (default medium); rounds 2+
  # escalate to high (a narrower fix-up re-review), unless CODEX_EFFORT is set
  # explicitly, in which case it forces one tier for every round.
  if [ -n "${CODEX_EFFORT:-}" ]; then EFFORT="$CODEX_EFFORT"
  elif [ "$ROUND" -le 1 ]; then EFFORT="medium"
  else EFFORT="high"; fi
  MODEL_ARGS=()
  [ -n "${CODEX_MODEL:-}" ] && MODEL_ARGS=(-m "$CODEX_MODEL")
  # Codex's --base review is mutually exclusive with a custom [PROMPT] (clap
  # rejects the combo) -> 2 calls: (1) the review — the session transcript goes
  # to a scratch log while -o captures ONLY the final review message,
  # (2) a classifier that turns that message into the structured VERDICT line.
  LOG="$(mktemp -t run-review-log.XXXXXX)"
  PROSE="$(mktemp -t run-review-prose.XXXXXX)"
  if ! codex exec review ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} -c model_reasoning_effort="$EFFORT" --base "$BASE" -o "$PROSE" >"$LOG" 2>&1; then
    FAIL_REASON="codex review command failed"; rm -f "$LOG" "$PROSE"; return 1
  fi
  # -o wrote nothing? Fall back to everything after the LAST `codex` marker line
  # of the session log; still empty -> fail. Never feed the whole log onward.
  if [ ! -s "$PROSE" ]; then
    MARK="$(grep -n '^codex$' "$LOG" | tail -1 | cut -d: -f1 || true)"
    [ -z "$MARK" ] || tail -n "+$((MARK + 1))" "$LOG" >"$PROSE"
  fi
  if [ ! -s "$PROSE" ]; then
    FAIL_REASON="codex review produced no final message"; rm -f "$LOG" "$PROSE"; return 1
  fi
  CLASSIFY="Triage this code review. List ONLY the BLOCKING findings (${BLOCKING_DEF}).
End with EXACTLY one line: 'VERDICT: APPROVED' if there are no blocking findings,
else 'VERDICT: CHANGES_REQUESTED'. Review:
$(cat "$PROSE")"
  if ! codex exec ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} -s read-only -o "$OUT" "$CLASSIFY" </dev/null >/dev/null 2>&1; then
    FAIL_REASON="codex classifier failed"; rm -f "$LOG" "$PROSE"; return 1
  fi
  # Keep --out COMPACT (classifier blocking findings + VERDICT). The final review
  # message goes to the sibling .full.md for PR provenance; the session log is
  # deleted — never published, never appended to --out.
  cp "$PROSE" "$FULL"
  { echo; echo "(final Codex review: $FULL — for PR provenance, not needed to fix)"; } >>"$OUT"
  rm -f "$LOG" "$PROSE"
}

# One attempt: run <tool>, then require exactly one parseable VERDICT from it.
# A tool that runs fine but returns an unusable verdict counts as a failure and
# hands off to the next tool, same as a crash.
attempt_reviewer() {
  tool="$1"
  if [ "$tool" = "codex" ]; then
    run_codex || return 1
  else
    EFFORT=""
    if ! reviewer_run_prompt "$tool" "$PROMPT" "$OUT"; then
      FAIL_REASON="$tool reviewer command failed"; return 1
    fi
    # The prompt reviewers write their (already compact, tagged) review straight
    # to --out and produce no separate raw transcript, so mirror it to .full.md —
    # the caller can always `cat` a .full.md for the PR <details>.
    cp "$OUT" "$FULL"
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
    SKIPPED="${SKIPPED}  - ${TOOL}: not a reviewer this script can drive
"; continue
  fi
  if ! command -v "$TOOL" >/dev/null 2>&1; then
    SKIPPED="${SKIPPED}  - ${TOOL}: CLI not on PATH
"; continue
  fi
  if attempt_reviewer "$TOOL"; then REVIEWER_USED="$TOOL"; break; fi
  SKIPPED="${SKIPPED}  - ${TOOL}: ${FAIL_REASON}
"; echo "reviewer '$TOOL' unusable (${FAIL_REASON}) — falling back" >&2
done

if [ -z "$REVIEWER_USED" ]; then
  echo "no reviewer in chain '$CHAIN' produced a usable verdict — escalate, do not merge" >&2
  printf '%s' "$SKIPPED" >&2
  exit 1
fi

# Provenance goes in --out, which the caller DOES read: a fallback that isn't
# visible in the review is a silent downgrade of the review bar.
if [ -n "$SKIPPED" ]; then
  { echo; echo "(reviewer fallback: ran \`$REVIEWER_USED\` after skipping —"; printf '%s' "$SKIPPED"; echo ")"; } >>"$OUT"
fi
if reviewer_is_same_model "$REVIEWER_USED"; then
  { echo; echo "(SAME-MODEL REVIEW: \`$REVIEWER_USED\` reviewed a change a Claude session most likely"; \
    echo "authored. This is NOT a cross-tool review — declare it in the verdict.)"; } >>"$OUT"
fi

echo "reviewer=$REVIEWER_USED primary=$REVIEWER base=$BASE round=$ROUND effort=${EFFORT:-inherited} review=$OUT full=$FULL" >&2
echo "$VERDICT"
