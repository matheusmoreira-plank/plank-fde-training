import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    alias: { "@/": new URL("./src/", import.meta.url).pathname },
    // Each test file gets its own in-memory database (src/lib/db.ts).
    env: { DATABASE_URL: "memory://" },
  },
});
