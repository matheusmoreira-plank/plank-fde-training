#!/usr/bin/env bash
#
# Layer 4 — PreToolUse guard.
# Runs BEFORE every Bash tool call. Reads the tool call as JSON on stdin.
# Exit 0 = allow. Exit 2 = HARD BLOCK (stderr is shown to Claude as the reason).
#
# This is enforcement the model cannot bypass — unlike a CLAUDE.md "please don't",
# a confident agent literally cannot run a blocked command.
#
# Wired up in .claude/settings.json under hooks.PreToolUse (matcher "Bash").
# Docs: https://docs.claude.com/en/docs/claude-code/hooks
#
# TAILOR the BLOCKLIST below to YOUR infra (prod DB hosts, cloud accounts, etc.).

set -euo pipefail

# --- read the command being run ------------------------------------------------
payload="$(cat)"

# Fail CLOSED: under bypassPermissions this guard is the only stop, so if it
# cannot read the payload (no jq, malformed JSON) it blocks instead of allowing.
if ! command -v jq >/dev/null 2>&1; then
  echo "⛔ BLOCKED by harness pre-tool guard: jq is not installed, so this call cannot be inspected. Install jq (e.g. brew install jq) and retry." >&2
  exit 2
fi
if ! cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null)"; then
  echo "⛔ BLOCKED by harness pre-tool guard: the hook payload is not valid JSON, so this call cannot be inspected." >&2
  exit 2
fi

# Nothing to inspect (not a Bash call) → allow; other guards/permissions apply.
[ -z "$cmd" ] && exit 0

block() {
  # Exit 2 tells Claude Code to block the call and surface this message.
  echo "🚫 BLOCKED by harness pre-tool guard: $1" >&2
  echo "   Command: $cmd" >&2
  echo "   If this is genuinely needed, do it manually outside the agent." >&2
  exit 2
}

# --- 1. Destructive git / filesystem ------------------------------------------
case "$cmd" in
  *"git push --force"*|*"git push -f"*)        block "force-push can clobber shared history" ;;
  *"git reset --hard"*)                        block "hard reset destroys uncommitted work" ;;
  *"rm -rf /"*|*"rm -rf ~"*|*"rm -rf ."*)      block "recursive force-delete of a broad path" ;;
  *":(){:|:&};:"*)                             block "fork bomb" ;;
esac

# --- 2. Production data stores (EDIT THESE for your infra) ---------------------
# Block anything that looks like a write/DDL against prod RDS / Supabase / etc.
case "$cmd" in
  *"DROP TABLE"*|*"DROP DATABASE"*|*"TRUNCATE"*)   block "destructive SQL DDL" ;;
  *"supabase db push"*)                            block "Supabase schema push — run via migration review" ;;
  *"prod"*"psql"*|*"psql"*"prod"*)                 block "direct psql against a prod-looking host" ;;
  *"terraform apply"*)                             block "terraform apply — infra changes need human sign-off" ;;
  *"kubectl"*"delete"*)                            block "kubectl delete" ;;
  *"--env=prod"*|*"--env production"*|*"NODE_ENV=production"*"migrate"*)
                                                   block "migration/command targeting production" ;;
  # WorkBot ships to production by merging into main (Vercel Git integration),
  # never from the CLI.
  *"vercel"*"--prod"*|*"vercel"*"promote"*|*"vercel"*"rollback"*)
                                                   block "Vercel production deploy — prod ships by merging to main" ;;
  *"vercel env"*|*"vercel"*"alias"*)               block "Vercel env vars / domains — change them in the dashboard" ;;
esac

# --- 3. Secret exfiltration ----------------------------------------------------
# A secret read is "something that reads a file" plus "a path that looks secret",
# so the two are matched separately instead of as one cross-product glob.
#
# `process.env` and `import.meta.env` are property accesses, not file reads, and
# a heredoc writing a TS config used to trip this guard. They are stripped from a
# scratch copy first rather than given an allow-arm, because an allow-arm would
# also clear `cat .env && echo process.env`; stripping leaves that blocked.
scan="${cmd//process.env/}"
scan="${scan//import.meta.env/}"

# Scope, stated plainly, because getting this wrong is worse than the gap itself:
#
#   For Bash, THIS ARM IS THE ONLY CONTROL, and it is best-effort.
#
# It is tempting to write that the real protection lives elsewhere. It does not,
# not for Bash. `guard-secret-files.sh` is wired on `Read|Edit|Write` and never
# sees a Bash call. The `settings.json` deny list guards the `Read` *tool*, and
# under this repo's `bypassPermissions` default the permission system is skipped
# entirely. Those two cover the file-editing tools; a shell command is on its own
# here.
#
# And a shell has unbounded ways to read a file — `perl -e`, a bare `< file`
# redirect, `os.read`, a base64 round-trip. No glob list will enumerate them, so
# do not read the arms below as a boundary anything may be leaned on. They raise
# the cost of a careless or incidental read. If a secret genuinely must not be
# reachable, keep it out of the repo and out of the agent's environment; do not
# add patterns here chasing a completeness this design cannot reach.
looks_secret=""
case "$scan" in
  *.env*|*id_rsa*|*id_ed25519*|*.pem*|*.p12*|*/credentials*|*.npmrc*|*.netrc*|*.pypirc*)
    looks_secret=1 ;;
esac

# `grep` is deliberately absent. It is the tool people use to search *for* the
# string ".env" in documentation, so including it blocked `grep .env README.md`
# in this very repo, whose changelogs discuss dotenv files at length. A guard
# that fires on ordinary reading gets switched off, and then it protects nothing.
# The `secret_tail` rule below catches `grep SECRET .env` by position instead.
#
# Every entry must be a primitive that reads CONTENT. Bare `Path(` was tried and
# removed: it blocked `Path(".env").name`, which only inspects a pathname. That is
# the same mistake as `grep` — a hard block on something benign.
reads_a_file=""
case "$scan" in
  *"cat "*|*"head "*|*"tail "*|*"less "*|*"more "*|*"sed "*|*"awk "*|\
  *"xxd "*|*"od "*|*"strings "*|*"base64 "*|*"nl "*|*"source "*|\
  *"cp "*|*"scp "*|*"rsync "*|\
  *"open("*|*"read_text"*|*"read_bytes"*|*"readlines"*)
    reads_a_file=1 ;;
esac

if [ -n "$looks_secret" ] && [ -n "$reads_a_file" ]; then
  block "reading or copying a secret file via shell (use deny-list paths)"
fi

# Dropping `grep` above left a hole, because position is what separates
# `grep SECRET .env` (the secret is the FILE) from `grep .env README.md` (the
# secret is the PATTERN) — and a substring glob cannot see position. The last
# word of a command segment is the file it acts on, so test that directly. This
# catches any tool, named or not, without widening the reader list.
secret_tail() {
  local rest="$1" seg word IFS='|'
  rest="${rest//&&/|}"; rest="${rest//;/|}"
  for seg in $rest; do
    while [ "${seg% }" != "$seg" ]; do seg="${seg% }"; done
    word="${seg##* }"
    word="${word%\"}"; word="${word%\'}"; word="${word#\"}"; word="${word#\'}"
    case "$word" in
      *.env|*.env.*|*id_rsa|*id_ed25519|*.pem|*.p12|*.npmrc|*.netrc|*.pypirc|*/credentials)
        return 0 ;;
    esac
  done
  return 1
}

if secret_tail "$scan"; then
  block "the last argument is a secret file (use deny-list paths)"
fi

case "$cmd" in
  *"curl"*"| sh"*|*"wget"*"| sh"*|*"curl"*"| bash"*)   block "piping a remote script straight into a shell" ;;
esac

# --- 4. (Optional) TDD gate on critical paths ---------------------------------
# Uncomment to refuse edits to critical dirs unless a test file changed first.
# Implement the project-specific check in post-tool-use-verify.sh instead if it
# needs to inspect the working tree.

exit 0
