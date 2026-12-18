import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// The live suite: a few tests that call the real model APIs on the small
// models, to show the API still accepts what WorkBot sends. Run it with
// pnpm test:live after changing a provider or the system prompt. `pnpm test`
// leaves these files out and never touches the network.

// Reads KEY=value lines, as Node's --env-file does. In CI the keys come
// from the environment instead, and the file doesn't exist.
function readEnvFile(url: URL): Record<string, string> {
  if (!existsSync(url)) return {};
  const lines = readFileSync(url, "utf8").split("\n");
  const pairs = lines.map((line) => line.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/));
  return Object.fromEntries(
    pairs.flatMap((pair) =>
      pair ? [[pair[1], pair[2].replace(/^(["'])(.*)\1$/, "$2")]] : [],
    ),
  );
}

export default defineConfig({
  test: {
    alias: { "@/": new URL("./src/", import.meta.url).pathname },
    include: ["src/**/*.live.test.ts"],
    env: readEnvFile(new URL("./.env.local", import.meta.url)),
    // From Day 7, a turn that calls tools can take minutes.
    testTimeout: 180_000,
  },
});
