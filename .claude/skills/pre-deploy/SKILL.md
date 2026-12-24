---
name: pre-deploy
description: Run the WorkBot checks before a deploy (type check, tests, console.log search, required environment variables) and report pass or fail.
disable-model-invocation: true
shell: bash
allowed-tools: Bash(pnpm -w run typecheck *) Bash(pnpm -w run test *) Bash(git rev-parse *) Bash(grep *) Bash(node *) Bash(echo *)
---

Each check finds the repository's root with `git rev-parse --show-toplevel`,
so it reads the same from any folder, in Claude Code, Codex and OpenCode.

## Type check

!`pnpm -w run typecheck 2>&1 && echo "RESULT: PASS" || echo "RESULT: FAIL"`

## Tests

!`pnpm -w run test 2>&1 && echo "RESULT: PASS" || echo "RESULT: FAIL"`

## console.log in apps/web/src

Tests are left out: the live tests print the model's replies on purpose.

!`grep -rn "console\.log" "$(git rev-parse --show-toplevel)/apps/web/src" --include="*.ts" --include="*.tsx" --exclude="*.test.ts" --exclude="*.test.tsx"; case $? in 0) ;; 1) echo "none found" ;; *) echo "search failed" ;; esac`

## Required environment variables

The names come from the uncommented `NAME=` lines in `apps/web/.env.example`.
Values come from the shell and `apps/web/.env.local`, which Node loads for
this check alone, the one exception to the agent policy in AGENTS.md. Only
names are printed, never a value.
Codex's sandbox denies the local env file by design, and Node then carries on
as if the file were missing, so the check first tries to read it: denied, it
says not verified, and any other error fails the check.

!`node --env-file-if-exists="$(git rev-parse --show-toplevel)/apps/web/.env.local" -e 'const fs = require("fs"); const [file, local] = process.argv.slice(1); try { fs.accessSync(local, fs.constants.R_OK); } catch (error) { if (error.code === "EPERM" || error.code === "EACCES") { console.log("not verified: the local env file is denied (" + error.code + ")"); process.exit(0); } if (error.code !== "ENOENT") { console.log("check failed: " + error.code); process.exit(0); } } if (!fs.existsSync(file)) { console.log("missing file: apps/web/.env.example"); process.exit(0); } const names = fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l)).map((l) => l.split("=")[0]); const missing = names.filter((n) => !process.env[n]); console.log(names.length === 0 ? "no required variables" : missing.length ? "missing: " + missing.join(", ") : "all set: " + names.join(", "));' "$(git rev-parse --show-toplevel)/apps/web/.env.example" "$(git rev-parse --show-toplevel)/apps/web/.env.local" 2>&1 || echo "check failed: node exited with an error"`

## Your reply

Reply with only a table and a verdict, nothing else:

| Check | Result | Detail |
| ----- | ------ | ------ |

- Type check and tests pass when their output ends with `RESULT: PASS`. Put
  the failing lines in Detail.
- console.log passes when the search printed `none found`. Otherwise list
  each file and line, or say the search failed.
- Environment variables pass with `no required variables` or `all set`.
  They fail with `missing`, `missing file` or `check failed`, so name what
  failed, and are not verified with `not verified`, which isn't a failure.

Then one line: `Verdict: PASS` when every check passes, `Verdict: PASS
(environment not verified)` when the env check is not verified and every
other check passes, or `Verdict: FAIL (<failing checks>)` when any check
fails.
