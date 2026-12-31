import path from "node:path";
import { defineConfig } from "vitest/config";

// The site's tests, the AEO checklist among them (pnpm check:aeo, Day 38).
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  esbuild: { jsx: "automatic" },
  test: {
    name: "site",
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
