#!/usr/bin/env bash
#
# Shared reviewer-chain helpers. SOURCED by run-review.sh, plan-critique.sh and
# concept-check.sh — not runnable on its own.
#
# Why a chain at all: the harness's whole premise is that the OTHER tool
# reviews. When the primary reviewer's CLI is absent, errors out, or returns
# something with no parseable VERDICT, the honest options are (a) escalate or
# (b) try a DIFFERENT cross-tool reviewer. The chain is (b), with (a) still the
# terminal state once every tool is exhausted. `claude` sits LAST on purpose:
# the session usually authored the change, so a Claude review is a same-model
# review — allowed by the harness only when it is declared, never silently.
#
# Env:
#   REVIEWER_CHAIN          full ordered chain, overrides everything.
#                           Set it to a single tool to disable fallback entirely.
#   REVIEWER_DEFAULT_CHAIN  the fallback order (default below).

REVIEWER_DEFAULT_CHAIN="${REVIEWER_DEFAULT_CHAIN:-codex agy deepseek gemini claude}"

# reviewer_resolve_chain <primary> -> the ordered chain on stdout.
# <primary> always heads the chain (an explicit --reviewer/$REVIEWER still
# wins); the defaults follow it, minus any duplicate of <primary>.
reviewer_resolve_chain() {
  primary="$1"; chain="$primary"
  if [ -n "${REVIEWER_CHAIN:-}" ]; then echo "$REVIEWER_CHAIN"; return 0; fi
  for _tool in $REVIEWER_DEFAULT_CHAIN; do
    [ "$_tool" = "$primary" ] || chain="$chain $_tool"
  done
  echo "$chain"
}

# reviewer_known <tool> -> 0 when these scripts know how to drive <tool>.
# `agy` is Antigravity's CLI binary; it is named after the binary, not the
# product, because that is what `command -v` has to find.
reviewer_known() {
  case "$1" in codex|claude|agy|gemini|deepseek) return 0;; *) return 1;; esac
}

# reviewer_is_same_model <tool> -> 0 when a verdict from <tool> is NOT a
# cross-tool review for a Claude-authored change, and so must be declared.
reviewer_is_same_model() { [ "$1" = "claude" ]; }

# reviewer_run_prompt <tool> <prompt> <outfile>
# The one-shot prompt CLIs: take a prompt, print the answer on stdout, exit.
# Codex is NOT here — it needs a per-script invocation (`codex exec review
# --base` for the code reviewer, `codex exec -s read-only` for the others), so
# each caller keeps its own codex arm.
reviewer_run_prompt() {
  case "$1" in
    claude)   claude -p --dangerously-skip-permissions "$2" </dev/null >"$3" 2>/dev/null;;
    agy)      agy -p "$2" </dev/null >"$3" 2>/dev/null;;
    gemini)   gemini --approval-mode plan -p "$2" </dev/null >"$3" 2>/dev/null;;
    deepseek) deepseek -q "$2" </dev/null >"$3" 2>/dev/null;;
    *) return 2;;
  esac
}

# reviewer_normalize_verdict <file> <alternation>
# Rewrite an otherwise-well-formed verdict line that arrived wrapped in
# markdown ("**VERDICT: APPROVED**", "> VERDICT: MINIMAL") to the bare form.
# Every non-Codex CLI in the chain emits markdown by default, so without this
# a perfectly good review fails the parse and falls through to the next tool.
reviewer_normalize_verdict() {
  _norm="$(mktemp -t reviewer-verdict.XXXXXX)"
  sed -E "s/^[[:space:]*_#>]*VERDICT:[[:space:]]*($2)[[:space:]*_]*$/VERDICT: \\1/" "$1" > "$_norm"
  cp "$_norm" "$1"
  rm -f "$_norm"
}

# reviewer_verdict <file> <alternation> -> the single verdict line on stdout.
# Zero or multiple verdicts is a parse failure (exit 1), never an approval —
# fail closed rather than guess which one counts.
reviewer_verdict() {
  _count="$(grep -cE "^VERDICT: ($2)\$" "$1" || true)"
  [ "$_count" -eq 1 ] || return 1
  grep -E "^VERDICT: ($2)\$" "$1" | tail -1
}
