---
description: Explore a running localhost app with Playwright MCP, author *.spec.ts E2E specs, and codify them as committed tests that run in CI without Claude. Web repos only — harmless if installed on a non-web repo.
argument-hint: <the critical path or flow to cover, e.g. "user signup and first login">
---

Drive the browser E2E authoring loop for "$ARGUMENTS". The output is a committed `*.spec.ts` spec that CI runs without any MCP connection — Claude is an authoring aid, not a runtime dependency.

**Prerequisites (verify before proceeding):**
- `.mcp.json` is present with the `playwright` server configured (see `.mcp.json.example` at the repo root).
- `mcp__playwright__*` is allowed in `.claude/settings.local.json`.
- The local dev server is running on the configured `PLAYWRIGHT_BASE_URL`.
- Test credentials are available as env vars (`TEST_USER_EMAIL`, `TEST_USER_PASSWORD`, or the repo's equivalents) — never hardcode credentials.

If any prerequisite is missing, report which one and stop. Do not attempt to connect the MCP server without the explicit opt-in in `settings.local.json`.

**1 · Explore.** Use the Playwright MCP to navigate the running dev server and map the path "$ARGUMENTS":
- Follow the critical user journey step by step.
- Note selectors, URLs, expected outcomes, and any env-variable placeholders needed for credentials.
- If the path is unfamiliar, send the `explorer` subagent first to read relevant route/component files before touching the browser.

**2 · Author.** Write a `*.spec.ts` Playwright test that covers the path:
- Use `PLAYWRIGHT_BASE_URL` (or the repo's equivalent env var) as the base — never a hardcoded hostname.
- Reference test credentials via `process.env.TEST_USER_EMAIL` / `process.env.TEST_USER_PASSWORD` (or the repo's named vars).
- Write assertions that match what you observed — success states, error states, redirects.
- Show me the draft spec and let me correct it before committing.

**3 · Codify.** Once the spec is approved:
- Confirm it runs locally: `npx playwright test <spec-file>` (or the repo's playwright command from `CLAUDE.md`).
- Commit the spec file. Do not commit `.mcp.json` unless the user explicitly says to.
- Note any 🟡 decisions (selector strategy, env var names, CI base URL) and append them to `MEMORY.md`.

See the harness guide's `playbooks/browser-e2e-testing.md` for the full security posture, approach comparison, and what to commit vs. keep ephemeral.
