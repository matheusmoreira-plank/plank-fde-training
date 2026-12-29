import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

// The live suite: a few tests that call the real model APIs on the small
// models, to show the API still accepts what WorkBot sends. Run it with
// pnpm test:live after changing a provider or the system prompt. `pnpm test`
// leaves these files out and never touches the network.

// Reads the keys with Node's own parser, the one --env-file uses, so the
// live suite accepts the same file as pnpm chat: comments, quotes and
// `export`. In CI the keys come from the environment and the file is absent.
function readEnvFile(url: URL): Record<string, string> {
  if (!existsSync(url)) return {};
  return parseEnv(readFileSync(url, "utf8")) as Record<string, string>;
}

const env = readEnvFile(new URL("./.env.local", import.meta.url));

// The ticket tools' live test files an issue in GITHUB_REPO and comments on
// it, which everyone watching the repository sees, so it runs only when
// GITHUB_LIVE_WRITES names that same repository, as one kept for tests.
// The repository is resolved once, as the tests get it, the file's over
// the shell's, and handed to them below, so the one approved is the one
// written to.
const liveWrites = process.env.GITHUB_LIVE_WRITES ?? env.GITHUB_LIVE_WRITES;
const githubRepo = env.GITHUB_REPO ?? process.env.GITHUB_REPO ?? "";
const writesAllowed =
  Boolean(liveWrites) && liveWrites?.toLowerCase() === githubRepo.toLowerCase();

export default defineConfig({
  test: {
    alias: { "@/": new URL("./src/", import.meta.url).pathname },
    include: ["src/**/*.live.test.ts"],
    exclude: writesAllowed ? [] : ["src/lib/ticket-tools.live.test.ts"],
    // The live tests' examples are the first customer's, such as a printer
    // in its Porto warehouse that triage files to operations, so they run on
    // the same fixed customer as the rest (vitest.setup.ts). pnpm eval
    // measures the deployed one.
    setupFiles: ["./vitest.setup.ts"],
    // Every task runs on the small model here, whatever the file says,
    // and on an in-memory database, so the requests a live test files never
    // reach the local one.
    env: {
      ...env,
      GITHUB_REPO: githubRepo,
      ROUTES:
        "chat=anthropic/small generate=anthropic/small research=anthropic/small judge=anthropic/small",
      // Each test on the small model it names, with no fallback to the large,
      // and no outage left over from a rehearsal.
      FALLBACK: "off",
      OUTAGE: "",
      DATABASE_URL: "memory://",
    },
    // From Day 7, a turn that calls tools can take minutes.
    testTimeout: 180_000,
    // The default reporter prints each test's logs, such as the tool calls
    // the live tests make. Vitest picks a quieter one when an AI agent runs
    // it, which would hide them.
    reporters: ["default"],
  },
});
