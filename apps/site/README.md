# WorkBot site

WorkBot's public marketing site: static pages that say what WorkBot is, with
no data behind them. It is not the app: no requests, no auth, no API routes and
no environment variables.

## Run it

From the repository root:

```bash
pnpm dev:site
```

Open [http://localhost:3001](http://localhost:3001) to see the site. Edit the
home page in `src/app/page.tsx`; it updates as you save.

## Check it

```bash
pnpm --filter workbot-site check
```

This runs lint, typecheck and build. The root `pnpm check` runs it last.

See `AGENTS.md` in this folder for the rules.
