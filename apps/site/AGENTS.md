# WorkBot site

WorkBot's public marketing site: static pages that say what WorkBot is,
with no data behind them.

It is not the app. No requests, no auth, no API routes, no environment
variables of its own, and no imports from `apps/web`; the two apps share
nothing until Day 29 adds shared packages. Its address is Vercel's
`VERCEL_PROJECT_PRODUCTION_URL`, which the platform sets, or
http://localhost:3001.

From Day 38 it is built for answer engines: the 5 questions a buyer asks,
with their answers, live in `src/site.ts`, and every page, the sitemap,
`robots.txt`, `llms.txt` and the structured data read from there. Each
answer opens with the one phrase for the entity, `site.entity`, as other
products share the name. `pnpm check:aeo` (`src/aeo.test.tsx`) holds the
site to the checklist, and the root `pnpm test` runs it.

- `pnpm --filter workbot-site dev` (or `pnpm dev:site` from the root):
  serve the site at http://localhost:3001
- `pnpm --filter workbot-site check`: lint, typecheck and build; the root
  `pnpm check` runs it last

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
