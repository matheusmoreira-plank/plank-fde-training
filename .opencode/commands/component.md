---
# Written by scripts/sync-commands.mjs from .claude/skills/component/SKILL.md.
# Edit the skill, then run pnpm sync:commands.
description: "Scaffold a React component and a render test beside it in the WorkBot web app, following its atomic layers. Use when asked to create a new component."
---

Create a component from these arguments: `$ARGUMENTS`

The first word is the component name in PascalCase (for example `Notice`). An
optional second word is the layer: `molecules`, `organisms` or `templates`.
Without one, use `molecules`. Refuse `atoms`: atoms come only from
`pnpm dlx shadcn@latest add`, run inside `apps/web`.

Read `AGENTS.md` first. Its rules on Server Components, atomic layers, theme
tokens and imports apply to every file you write.

Create 2 files, with `<kebab-name>` as the name in kebab-case (`Notice` →
`notice`, `StatusCard` → `status-card`):

1. `apps/web/src/components/<layer>/<kebab-name>.tsx`
   - Match `apps/web/src/components/organisms/site-header.tsx`: a named
     export `function <Name>`, typed props, no default export.
   - Build it from the shadcn atoms in `apps/web/src/components/atoms/`
     (`Button`, `Card`, `Badge`), imported with the `@/` alias. A molecule
     like `molecules/env-badge.tsx` shows a small one.
   - A Server Component, so no `"use client"`, unless it needs state, effects
     or event handlers.
   - Data arrives as props. Never import `@/lib/config` or read
     `process.env`, and import only from the same layer or a lower one.
   - Style with the theme tokens in `globals.css` (`text-muted-foreground`,
     `bg-card`), not raw colors.
2. `apps/web/src/components/<layer>/<kebab-name>.test.tsx`, beside it
   - Match `apps/web/src/components/organisms/site-header.test.tsx`: render
     the component with `renderToStaticMarkup` from `react-dom/server` and
     assert on text and attributes in the markup.
   - Pass realistic props, and test the one behavior that matters most.

The project imports components by path and has no barrel files, so don't
create or edit an `index.ts`.

Then format both files with `pnpm exec prettier --write <files>` from the
repo root, and run `pnpm test` and `pnpm lint`. Fix anything that fails.
Report the 2 paths and the test result.
