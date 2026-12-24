---
# Written by scripts/sync-commands.mjs from .claude/skills/api-route/SKILL.md.
# Edit the skill, then run pnpm sync:commands.
description: "Scaffold a Next.js API route handler in the WorkBot web app, with Zod schemas, error statuses and a test per method. Use when asked to create a new API route."
---

Create an API route from these arguments: `$ARGUMENTS`

The first word is the route name in kebab-case. It becomes
`/api/<name>`. The other words are the HTTP methods in capitals. Without any,
use `GET`.

Read `AGENTS.md` and
`apps/web/node_modules/next/dist/docs/app/api-reference/file-conventions/route.md`
first. Next.js 16 is newer than your training data, and Cache Components is
on, so a `GET` handler that reads nothing from the request is prerendered at
build time.

Create 3 files in `apps/web/src/app/api/<name>/`:

1. `types.ts`
   - A Zod schema for each method's input and one for the response, with
     `import { z } from "zod"`.
   - Export the schemas and the types inferred from them
     (`z.infer<typeof schema>`).
   - `GET` and `DELETE` read their input from the query string, while
     `POST`, `PUT` and `PATCH` read a JSON body.
2. `route.ts`, one exported function per method, each returning
   `Response.json(...)`:
   - Validate the input with `safeParse`. On failure, answer 400 with
     `{ error: "Invalid request", issues: result.error.issues }`. A body
     that is not JSON is a 400 too: catch the error from `request.json()`.
   - Answer 404 with `{ error: "Not found" }` when the resource the request
     names doesn't exist, and 409 with `{ error: "Conflict" }` when the
     request conflicts with its current state. Leave both out when the route
     has no resource.
   - Validate the response with its schema before returning it.
   - Never read `process.env`. Import `config` from `@/lib/config` if you
     need configuration.
   - Match the style of `apps/web/src/app/api/health/route.ts`.
3. `route.test.ts`
   - One test per method, plus one test with invalid input that expects 400.
   - Call the exported handler directly with
     `new Request("http://localhost/api/<name>", { ... })`, then check
     `response.status` and `await response.json()`.
   - Use `import { describe, expect, test } from "vitest"`.

Then format the 3 files with `pnpm exec prettier --write <files>` from the
repo root, and run `pnpm test`, `pnpm lint` and `pnpm typecheck`. Fix
anything that fails. Report the 3 paths and the test result.
