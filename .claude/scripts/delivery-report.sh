#!/usr/bin/env bash
#
# Deterministic delivery report for one feature: how long it took, what it
# cost, and which PEER burned the budget — the main thread plus every subagent
# (planner / implementer / reviewer / explorer) it spawned. Reads Claude Code's
# own session transcripts under ~/.claude/projects/<cwd-slug>/ and does the
# arithmetic in jq. No model ever estimates these numbers; if the data is not
# there the script fails loudly rather than printing a confident $0.00.
#
# PRIVACY: only `usage`, `model`, `timestamp`, `gitBranch`, `message.id` and the
# sidecar meta.json role are parsed. Prompt/response text is never read or
# printed. The subagent task description is read and shown only under --verbose.
# Fields read: message.usage, message.model, message.id, timestamp, gitBranch,
# attributionAgent (a role name such as "planner"), and the sidecar
# agent-<id>.meta.json. Never message.content.
#
# Usage:
#   delivery-report.sh [--json] [--branch] [--session <id>] [--pricing <path>]
#                      [--since <iso8601>] [--idle-gap <seconds>] [--verbose]
#     --json            machine-readable report on stdout (default: terse text block)
#     --branch          widen scope from one session to every session under the
#                       same cwd-slug whose gitBranch matches the current branch
#     --session <id>    report on this session id instead of the current one
#     --pricing <path>  pricing table (default: pricing.json beside this script)
#     --since <iso>     ignore turns before this ISO-8601 timestamp
#     --idle-gap <sec>  inter-turn gap above which the clock is considered idle
#                       (default: 300) — this is what separates active from elapsed
#     --verbose         also print each peer's task description (may be sensitive)
#
# Env:
#   CLAUDE_PROJECTS_DIR   transcript root (default: $HOME/.claude/projects)
#   CLAUDE_CODE_SESSION_ID  used to resolve "the current session" when --session
#                           is not given; falls back to the newest transcript
#
# Exit: 0 = report produced · 1 = no transcript found · 2 = usage error ·
#       3 = jq missing · 4 = transcript schema may have changed (no usage records)
set -euo pipefail

# Before anything else: this whole script is jq. Fail on one line, print no
# partial report, so a caller can cleanly report the tool as unavailable.
command -v jq > /dev/null 2>&1 || {
  echo "delivery-report: requires jq (brew install jq)" >&2
  exit 3
}

HERE="$(cd "$(dirname "$0")" && pwd)"

OUTPUT_JSON=0
SCOPE_BRANCH=0
SESSION_ID=""
PRICING="$HERE/pricing.json"
SINCE=""
IDLE_GAP=300
VERBOSE=0

usage() { grep '^#' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --json)      OUTPUT_JSON=1; shift;;
    --branch)    SCOPE_BRANCH=1; shift;;
    --session)   SESSION_ID="${2:-}"; shift 2;;
    --pricing)   PRICING="${2:-}"; shift 2;;
    --since)     SINCE="${2:-}"; shift 2;;
    --idle-gap)  IDLE_GAP="${2:-}"; shift 2;;
    --verbose)   VERBOSE=1; shift;;
    -h|--help)   grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) echo "unknown arg: $1" >&2; usage;;
  esac
done

case "$IDLE_GAP" in ''|*[!0-9]*) echo "--idle-gap must be a non-negative integer" >&2; usage;; esac
[ -f "$PRICING" ] || { echo "no such pricing table: $PRICING" >&2; exit 2; }
jq -e . "$PRICING" > /dev/null 2>&1 || { echo "pricing table is not valid JSON: $PRICING" >&2; exit 2; }

SINCE_EPOCH=0
if [ -n "$SINCE" ]; then
  SINCE_EPOCH="$(jq -rn --arg s "$SINCE" '$s | sub("\\.[0-9]+Z$";"Z") | fromdateiso8601' 2>/dev/null || true)"
  [ -n "$SINCE_EPOCH" ] || { echo "--since must be an ISO-8601 timestamp (e.g. 2026-06-01T00:00:00Z)" >&2; usage; }
fi

PROJECTS_DIR="${CLAUDE_PROJECTS_DIR:-$HOME/.claude/projects}"

# The transcript directory is the cwd with every "/" turned into "-". A git
# worktree therefore has its OWN slug: work done in the primary checkout is
# invisible here, by design (see the plan's D5).
slug_of() { echo "$1" | tr '/' '-'; }

PROJ_DIR=""
for candidate in "$PWD" "$(git rev-parse --show-toplevel 2>/dev/null || true)"; do
  [ -n "$candidate" ] || continue
  d="$PROJECTS_DIR/$(slug_of "$candidate")"
  if [ -d "$d" ]; then PROJ_DIR="$d"; break; fi
done
[ -n "$PROJ_DIR" ] || {
  echo "delivery-report: no transcript directory for this cwd under $PROJECTS_DIR" >&2
  exit 1
}

BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"

TMPD="$(mktemp -d "${TMPDIR:-/tmp}/delivery-report.XXXXXX")"
trap 'rm -rf "$TMPD"' EXIT
SESSION_FILES="$TMPD/sessions"
PARTS="$TMPD/parts.jsonl"
: > "$SESSION_FILES"
: > "$PARTS"

# First non-null gitBranch in a transcript. Lenient parsing throughout: the
# live transcript is being appended to while we read it, so the final line can
# be half-written.
branch_of() {
  jq -rn '[limit(1; inputs | fromjson? // empty | .gitBranch // empty)] | .[0] // ""' \
    -R < "$1" 2>/dev/null || true
}

if [ "$SCOPE_BRANCH" -eq 1 ]; then
  [ -n "$BRANCH" ] || { echo "--branch needs a git branch; not inside a git repo" >&2; exit 2; }
  for f in "$PROJ_DIR"/*.jsonl; do
    [ -f "$f" ] || continue
    if [ "$(branch_of "$f")" = "$BRANCH" ]; then echo "$f" >> "$SESSION_FILES"; fi
  done
else
  if [ -z "$SESSION_ID" ]; then SESSION_ID="${CLAUDE_CODE_SESSION_ID:-}"; fi
  # A session id names a file inside $PROJ_DIR; anything path-like would let
  # --session ../other-slug/<id> read a transcript outside this repo's scope.
  case "$SESSION_ID" in
    */*|*..*) echo "delivery-report: --session takes a bare session id, not a path" >&2; exit 2;;
  esac
  if [ -n "$SESSION_ID" ] && [ -f "$PROJ_DIR/$SESSION_ID.jsonl" ]; then
    echo "$PROJ_DIR/$SESSION_ID.jsonl" >> "$SESSION_FILES"
  elif [ -n "$SESSION_ID" ]; then
    echo "delivery-report: no transcript for session $SESSION_ID in $PROJ_DIR" >&2
    exit 1
  else
    newest="$(ls -t "$PROJ_DIR"/*.jsonl 2>/dev/null | head -1 || true)"
    [ -n "$newest" ] || { echo "delivery-report: no transcripts in $PROJ_DIR" >&2; exit 1; }
    echo "$newest" >> "$SESSION_FILES"
  fi
fi

[ -s "$SESSION_FILES" ] || {
  echo "delivery-report: no session transcript matched (branch '$BRANCH' in $PROJ_DIR)" >&2
  exit 1
}
SESSION_COUNT="$(wc -l < "$SESSION_FILES" | tr -d ' ')"

AGG_JQ="$(cat <<'JQEOF'
def norm: sub("\\[1m\\]$"; "") | sub("-[0-9]{8}$"; "");
def epoch: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
def rate_for($p; $model; $speed):
  ($p.models[$model] // null) as $r
  | if $r == null then null
    elif $speed == "fast" and ($r.fast != null) then $r.fast
    else { input_per_mtok: $r.input_per_mtok, output_per_mtok: $r.output_per_mtok }
    end;

($PR[0]) as $p
| ($since | tonumber) as $since_e
| [ inputs | fromjson? // empty ]
| map(select((.message | type) == "object"
             and .message.usage != null
             and .message.id != null
             and .message.model != "<synthetic>"))
# Some turns carry an all-zero top-level roll-up while usage.iterations[] holds
# the real figures (observed: top-level in/out 0/0 vs iterations[0] 2/432 on the
# same message). Trusting the roll-up alone silently underprices those turns, so
# every billing field takes the LARGER of the roll-up and the iterations sum.
# When the two agree - the normal case - max is a no-op.
| map(
    # Every nested read is type-guarded. A drifted or wrong-typed usage field
    # must degrade to the roll-up, never abort the run: exit 4 is the documented
    # "schema may have changed" signal, and a raw jq crash is not in the exit
    # set the skill and slash command map. Matches the lenient-parsing rule the
    # rest of this script already follows.
    def as_obj: if type == "object" then . else {} end;
    def as_arr: if type == "array" then . else [] end;
    def tok($k): as_obj | .[$k] | if type == "number" then . else 0 end;
    def cc($k): as_obj | .cache_creation | as_obj | .[$k] | if type == "number" then . else 0 end;
    (.message.usage | as_obj) as $u
    | ($u.iterations | as_arr | map(as_obj)) as $it
    | { id: .message.id,
        ts: (.timestamp // ""),
        model: (.message.model // "unknown"),
        speed: ($u.speed // "standard"),
        inp: ([($u | tok("input_tokens")), ($it | map(tok("input_tokens")) | add // 0)] | max),
        out: ([($u | tok("output_tokens")), ($it | map(tok("output_tokens")) | add // 0)] | max),
        # thinking is maxed too: on exactly the broken-roll-up turns this fix
        # targets, a roll-up-only read reports 0 thinking against a nonzero
        # output, which reads as a bug in the "thinking N of M output" line.
        think: ([($u.output_tokens_details | tok("thinking_tokens")),
                 ($it | map(.output_tokens_details | tok("thinking_tokens")) | add // 0)] | max),
        cw5: ([(if ($u.cache_creation | type) == "object"
                then ($u | cc("ephemeral_5m_input_tokens"))
                else ($u | tok("cache_creation_input_tokens")) end),
               ($it | map(cc("ephemeral_5m_input_tokens")) | add // 0)] | max),
        cw1h: ([($u | cc("ephemeral_1h_input_tokens")),
                ($it | map(cc("ephemeral_1h_input_tokens")) | add // 0)] | max),
        cr: ([($u | tok("cache_read_input_tokens")),
              ($it | map(tok("cache_read_input_tokens")) | add // 0)] | max) })
# A turn is written several times (1x-4x, not a fixed multiple): each write is a
# STREAMING PARTIAL and only the last one carries the finished output_tokens.
# Keeping the *first* record per id undercounts output by ~90x on subagent
# transcripts. max_by(.out) picks the completed write and is order-independent,
# so two runs over an unchanged transcript agree byte for byte.
| group_by(.id) | map(max_by(.out))
| map(select($since_e == 0 or (.ts != "" and (.ts | epoch) >= $since_e)))
| map(rate_for($p; (.model | norm); .speed) as $r
      | . + { usd: (if $r == null then null
                    else (.inp  * $r.input_per_mtok
                        + .out  * $r.output_per_mtok
                        + .cw5  * $r.input_per_mtok * $p.cache_multipliers.write_5m
                        + .cw1h * $r.input_per_mtok * $p.cache_multipliers.write_1h
                        + .cr   * $r.input_per_mtok * $p.cache_multipliers.read) / 1000000
                    end) })
| . as $recs
| { peer: $peer,
    agent_type: $agent_type,
    transcript: $transcript,
    description: $desc,
    turns: ($recs | length),
    model: (if ($recs | length) == 0 then null
            else ($recs | group_by(.model) | max_by(length) | .[0].model) end),
    models: ($recs | map(.model) | unique),
    input_tokens: ($recs | map(.inp) | add // 0),
    output_tokens: ($recs | map(.out) | add // 0),
    thinking_tokens: ($recs | map(.think) | add // 0),
    cache_write_tokens: ($recs | map(.cw5 + .cw1h) | add // 0),
    cache_read_tokens: ($recs | map(.cr) | add // 0),
    usd: (if ($recs | length) > 0 and ($recs | map(select(.usd != null)) | length) == 0 then null
          else ($recs | map(.usd // 0) | add // 0) end),
    unpriced_models: ($recs | map(select(.usd == null) | .model) | unique),
    first_ts: ($recs | map(.ts) | min),
    last_ts: ($recs | map(.ts) | max),
    stamps: ($recs | map(select(.ts != "") | (.ts | epoch)) | sort) }
JQEOF
)"

aggregate() {
  jq -rn -R --slurpfile PR "$PRICING" \
    --arg peer "$1" --arg agent_type "$2" --arg desc "$3" --arg transcript "$4" \
    --arg since "$SINCE_EPOCH" \
    -c "$AGG_JQ" < "$4" >> "$PARTS"
}

# Peer roles: the sidecar meta.json carries agentType verbatim. Fallback 1 is
# attributionAgent inside the subagent's own transcript; fallback 2 labels the
# peer unknown-agent and still counts its tokens — an unlabelled peer is far
# better than a dropped one.
role_of() {
  transcript="$1"; meta="${transcript%.jsonl}.meta.json"
  role=""
  if [ -f "$meta" ]; then role="$(jq -r '.agentType // empty' "$meta" 2>/dev/null || true)"; fi
  if [ -z "$role" ]; then
    role="$(jq -rn -R '[limit(1; inputs | fromjson? // empty | .attributionAgent // empty)] | .[0] // ""' \
      < "$transcript" 2>/dev/null || true)"
  fi
  echo "${role:-unknown-agent}"
}

description_of() {
  # Read only when it can actually be printed. The JSON renderer already strips
  # this field unless --verbose, but not reading it keeps a future edit to that
  # renderer from turning a formatting slip into a disclosure.
  [ "$VERBOSE" -eq 1 ] || { echo ""; return 0; }
  meta="${1%.jsonl}.meta.json"
  [ -f "$meta" ] || { echo ""; return 0; }
  jq -r '.description // empty' "$meta" 2>/dev/null || echo ""
}

while IFS= read -r session_file; do
  [ -n "$session_file" ] || continue
  sid="$(basename "$session_file" .jsonl)"
  if [ "$SESSION_COUNT" -gt 1 ]; then main_peer="main-$(echo "$sid" | cut -c1-8)"; else main_peer="main"; fi
  aggregate "$main_peer" "main" "" "$session_file"

  for sub in "${session_file%.jsonl}"/subagents/*.jsonl; do
    [ -f "$sub" ] || continue
    agent_id="$(basename "$sub" .jsonl)"
    agent_id="${agent_id#agent-}"
    aggregate "$agent_id" "$(role_of "$sub")" "$(description_of "$sub")" "$sub"
  done
done < "$SESSION_FILES"

CHANGED_LINES="null"
DIFF_BASE=""
for base in main origin/main; do
  if git rev-parse --verify --quiet "$base" > /dev/null 2>&1; then DIFF_BASE="$base"; break; fi
done
if [ -n "$DIFF_BASE" ]; then
  n="$(git diff --numstat "$DIFF_BASE...HEAD" 2>/dev/null \
       | awk '$1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ { t += $1 + $2 } END { print t + 0 }' || true)"
  case "$n" in ''|0|*[!0-9]*) CHANGED_LINES="null";; *) CHANGED_LINES="$n";; esac
fi

SESSION_IDS="$(while IFS= read -r f; do [ -n "$f" ] && basename "$f" .jsonl; done < "$SESSION_FILES" | jq -Rn '[inputs]')"

REPORT="$(jq -sn --slurpfile PARTS "$PARTS" --slurpfile PR "$PRICING" \
  --argjson sessions "$SESSION_IDS" \
  --argjson changed_lines "$CHANGED_LINES" \
  --argjson idle_gap "$IDLE_GAP" \
  --argjson verbose "$([ "$VERBOSE" -eq 1 ] && echo true || echo false)" \
  --arg branch "$BRANCH" \
  --arg scope "$([ "$SCOPE_BRANCH" -eq 1 ] && echo branch || echo session)" '
  ($PR[0]) as $p
  | ($PARTS | sort_by(if .agent_type == "main" then 0 else 1 end, .first_ts // "", .peer)) as $peers
  | ($peers | map(.stamps) | add // [] | sort) as $stamps
  | ($peers | map(.input_tokens) | add // 0) as $in
  | ($peers | map(.output_tokens) | add // 0) as $out
  | ($peers | map(.cache_read_tokens) | add // 0) as $cr
  | ($peers | map(.cache_write_tokens) | add // 0) as $cw
  | { branch: $branch,
      scope: $scope,
      sessions: $sessions,
      pricing_as_of: $p.as_of,
      pricing_note: $p._note,
      idle_gap_seconds: $idle_gap,
      first_ts: ($peers | map(.first_ts) | map(select(. != null and . != "")) | min),
      last_ts: ($peers | map(.last_ts) | map(select(. != null and . != "")) | max),
      elapsed_seconds: (if ($stamps | length) > 1 then ($stamps | last) - ($stamps | first) else 0 end),
      active_seconds: ([ range(1; ($stamps | length)) as $i
                         | ($stamps[$i] - $stamps[$i - 1])
                         | select(. <= $idle_gap) ] | add // 0),
      totals: { turns: ($peers | map(.turns) | add // 0),
                input_tokens: $in,
                output_tokens: $out,
                thinking_tokens: ($peers | map(.thinking_tokens) | add // 0),
                cache_read_tokens: $cr,
                cache_write_tokens: $cw,
                usd: (if ($peers | length) > 0 and ($peers | map(select(.usd != null)) | length) == 0
                      then null else ($peers | map(.usd // 0) | add // 0) end) },
      cache_read_ratio: (if ($in + $cr + $cw) > 0 then $cr / ($in + $cr + $cw) else null end),
      changed_lines: $changed_lines,
      unpriced_models: ($peers | map(.unpriced_models) | add // [] | unique),
      peers: ($peers | map(del(.stamps) | if $verbose then . else del(.description) end)) }
  | if .changed_lines != null and (.totals.usd != null)
    then . + { usd_per_changed_line: (.totals.usd / .changed_lines) }
    else . end
')"

TURNS="$(printf '%s' "$REPORT" | jq -r '.totals.turns')"
if [ "$TURNS" -eq 0 ]; then
  echo "delivery-report: zero usage records in $SESSION_COUNT transcript(s) under $PROJ_DIR — transcript schema may have changed" >&2
  exit 4
fi

if [ "$OUTPUT_JSON" -eq 1 ]; then
  printf '%s\n' "$REPORT"
  exit 0
fi

RENDER_JQ="$(cat <<'JQEOF'
def rpad($n): tostring as $s | $s + (if $n > ($s | length) then (" " * ($n - ($s | length))) else "" end);
def lpad($n): tostring as $s | (if $n > ($s | length) then (" " * ($n - ($s | length))) else "" end) + $s;
def comma: tostring as $s | ($s | length) as $n
  | [ range(0; $n) | . as $i | $s[$i:$i+1] + (if (($n - $i - 1) % 3 == 0 and $i < $n - 1) then "," else "" end) ]
  | join("");
def money: if . == null then "n/a"
  else (. * 100 | round) as $c | (($c / 100 | floor) | tostring) + "."
       + (($c % 100 | tostring) | if length == 1 then "0" + . else . end)
  end;
def pct1: if . == null then "n/a"
  else (. * 1000 | round) as $t | (($t / 10 | floor) | tostring) + "." + (($t % 10) | tostring) + "%"
  end;
def dur: (. | floor) as $t | ($t / 3600 | floor) as $h | (($t % 3600) / 60 | floor) as $m | ($t % 60) as $s
  | if $h > 0 then "\($h)h\($m)m" elif $m > 0 then "\($m)m\($s)s" else "\($s)s" end;
def secs: if . == null then "?" else sub("\\.[0-9]+Z$"; "Z") end;
def row($p): ($p.peer | rpad(18)) + " " + ($p.agent_type | rpad(12)) + " "
  + (($p.model // "-") | rpad(17)) + " " + ($p.turns | lpad(5)) + " "
  + ($p.input_tokens | comma | lpad(9)) + " " + ($p.output_tokens | comma | lpad(8)) + " "
  + ($p.cache_read_tokens | comma | lpad(12)) + " " + ($p.cache_write_tokens | comma | lpad(11)) + " "
  + ($p.usd | money | lpad(8));

[ "delivery-report · \(.branch // "no-branch") · scope \(.scope) · \(.sessions | length) session(s) · \(.peers | length) peers",
  "pricing as of \(.pricing_as_of) — estimate",
  "window   \(.first_ts | secs) -> \(.last_ts | secs)",
  "time     \(.elapsed_seconds | dur) elapsed · \(.active_seconds | dur) active (idle-gap \(.idle_gap_seconds)s)",
  "",
  ("peer" | rpad(18)) + " " + ("agent" | rpad(12)) + " " + ("model" | rpad(17)) + " "
    + ("turns" | lpad(5)) + " " + ("in" | lpad(9)) + " " + ("out" | lpad(8)) + " "
    + ("cache-r" | lpad(12)) + " " + ("cache-w" | lpad(11)) + " " + ("usd" | lpad(8))
]
+ [ .peers[] | row(.) ]
+ [ ("TOTAL" | rpad(18)) + " " + ("" | rpad(12)) + " " + ("" | rpad(17)) + " "
    + (.totals.turns | lpad(5)) + " " + (.totals.input_tokens | comma | lpad(9)) + " "
    + (.totals.output_tokens | comma | lpad(8)) + " " + (.totals.cache_read_tokens | comma | lpad(12)) + " "
    + (.totals.cache_write_tokens | comma | lpad(11)) + " " + (.totals.usd | money | lpad(8)) ]
+ [ "",
    "cache-read  \(.cache_read_ratio | pct1) of billed input volume (\(.totals.cache_read_tokens | comma) tokens at the cheapest rate)",
    "thinking    \(.totals.thinking_tokens | comma) tokens of the \(.totals.output_tokens | comma) output" ]
+ (if .changed_lines != null and .usd_per_changed_line != null
   then [ "changed     \(.changed_lines | comma) lines · $\((.usd_per_changed_line * 10000 | round) / 10000) per changed line" ]
   else [] end)
+ (if (.unpriced_models | length) > 0
   then [ "unpriced: \(.unpriced_models | join(", ")) — tokens counted, cost NOT included in the total" ]
   else [] end)
+ (if (.peers | map(select(.description != null and .description != "")) | length) > 0
   then [ "" ] + [ .peers[] | select(.description != null and .description != "") | "task  \(.peer)  \(.description)" ]
   else [] end)
| .[]
JQEOF
)"

printf '%s' "$REPORT" | jq -r "$RENDER_JQ"
