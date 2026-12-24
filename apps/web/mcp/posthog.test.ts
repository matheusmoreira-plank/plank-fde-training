import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Starts the server's entry point as Claude Code does, with stdin closed, and
// returns how it ended. A server that accepts the host exits 0 when stdin ends.
function start(env: Record<string, string>) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "mcp/posthog.ts"],
    {
      cwd: new URL("..", import.meta.url).pathname,
      env: { PATH: process.env.PATH, NODE_ENV: "test", ...env },
      input: "",
      encoding: "utf8",
      timeout: 20_000,
    },
  );
  return { status: result.status, stderr: result.stderr };
}

const credentials = {
  POSTHOG_PROJECT_ID: "123",
  POSTHOG_PERSONAL_KEY: "phx_fake",
};

describe("the PostHog MCP server's startup", () => {
  it.each([
    ["an ingestion host", "https://us.i.posthog.com"],
    ["an EU ingestion host", "https://eu.i.posthog.com"],
    ["a plain-http host", "http://us.posthog.com"],
    ["a host without a scheme", "us.posthog.com"],
  ])("exits 1 on %s, naming POSTHOG_API_HOST", (_name, host) => {
    const { status, stderr } = start({
      ...credentials,
      POSTHOG_API_HOST: host,
    });
    expect(status).toBe(1);
    expect(stderr).toContain("POSTHOG_API_HOST");
  });

  it("exits 1 without the project id or the key", () => {
    expect(start({ POSTHOG_PERSONAL_KEY: "phx_fake" }).status).toBe(1);
    expect(start({ POSTHOG_PROJECT_ID: "123" }).status).toBe(1);
  });

  it("starts on an https app host", () => {
    const { stderr } = start({
      ...credentials,
      POSTHOG_API_HOST: "https://eu.posthog.com",
    });
    expect(stderr).not.toContain("POSTHOG_API_HOST");
  });
});
