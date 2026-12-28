import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    alias: { "@/": new URL("./src/", import.meta.url).pathname },
    setupFiles: ["./vitest.setup.ts"],
    // Each test file gets its own in-memory database (src/lib/db.ts), and the
    // routing table's own routes, whatever ROUTES the shell has; a test that
    // wants an override stubs it.
    env: { DATABASE_URL: "memory://", ROUTES: "" },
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
