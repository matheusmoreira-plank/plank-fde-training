---
name: pre-deploy
description: Run the WorkBot checks before a deploy (type check, tests, console.log search, required environment variables) and report pass or fail.
disable-model-invocation: true
shell: bash
allowed-tools: Bash(pnpm typecheck *) Bash(pnpm test *) Bash(grep *) Bash(node *) Bash(echo *)
---

Each check runs from the repository's root, so its paths are relative to the
root and read the same in Claude Code, Codex and OpenCode.

## Type check

!`pnpm typecheck 2>&1 && echo "RESULT: PASS" || echo "RESULT: FAIL"`

## Tests

!`pnpm test 2>&1 && echo "RESULT: PASS" || echo "RESULT: FAIL"`

## console.log in apps/web/src

!`grep -rn "console\.log" "apps/web/src" --include="*.ts" --include="*.tsx" || echo "none found"`

## Required environment variables

The names come from the uncommented `NAME=` lines in `apps/web/.env.example`.
Values come from the shell and `apps/web/.env.local`. Only names are printed.

!`node --env-file-if-exists="apps/web/.env.local" -e 'const fs = require("fs"); const file = process.argv[1]; if (!fs.existsSync(file)) { console.log("missing file: apps/web/.env.example"); process.exit(0); } const names = fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l)).map((l) => l.split("=")[0]); const missing = names.filter((n) => !process.env[n]); console.log(names.length === 0 ? "no required variables" : missing.length ? "missing: " + missing.join(", ") : "all set: " + names.join(", "));' "apps/web/.env.example"`

## Your reply

Reply with only a table and a verdict, nothing else:

| Check | Result | Detail |
| ----- | ------ | ------ |

- Type check and tests pass when their output ends with `RESULT: PASS`. Put
  the failing lines in Detail.
- console.log passes when the search printed `none found`. Otherwise list
  each file and line.
- Environment variables pass with `no required variables` or `all set`.
  They fail with `missing` or `missing file`, so name them.

Then one line: `Verdict: PASS` when every check passes, or
`Verdict: FAIL (<failing checks>)`.
