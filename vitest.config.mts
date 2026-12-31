import { defineConfig } from "vitest/config";

// `pnpm test` runs every project, the site's AEO checklist among them
// (pnpm check:aeo), and `pnpm test scripts` only the files whose
// path holds "scripts", as Vitest filters by path. The web app's own config
// keeps its database and timeouts, and `pnpm test:live` stays in apps/web.
export default defineConfig({
  test: {
    projects: [
      "apps/web",
      "apps/site",
      { test: { name: "scripts", include: ["scripts/**/*.test.ts"] } },
    ],
  },
});
