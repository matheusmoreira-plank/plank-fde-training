import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    alias: { "@/": new URL("./src/", import.meta.url).pathname },
    setupFiles: ["./vitest.setup.ts"],
    // Each test file gets its own in-memory database (src/lib/db.ts), the
    // routing table's own routes with their fallbacks, no rehearsed outage
    // and no model keys, whatever the shell has, so a run is the same on
    // every machine and calls no model; a test that wants one of them stubs
    // it.
    env: {
      // The tests run as the first customer, whatever CUSTOMER the shell
      // has, as their fixtures are its (vitest.setup.ts).
      CUSTOMER: "fieldstone-supply",
      DATABASE_URL: "memory://",
      ROUTES: "",
      FALLBACK: "",
      OUTAGE: "",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
      // No ticketing system either, so no test reaches GitHub.
      GITHUB_TOKEN: "",
      GITHUB_REPO: "",
    },
    // That database is PGlite, Postgres compiled to WebAssembly. Alone it
    // boots in under a second, but in a full run about 10 files boot one at
    // once and the first query takes about 5 seconds, so a test or hook that
    // makes it gets room past Vitest's 5 and 10 second defaults.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The live suite calls the real APIs; pnpm test:live runs it
    // (vitest.live.config.mts).
    exclude: [...configDefaults.exclude, "src/**/*.live.test.ts"],
  },
});
