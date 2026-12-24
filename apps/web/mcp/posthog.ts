import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { posthogServer } from "../src/mcp/posthog";

// Serves the PostHog MCP server (src/mcp/posthog.ts) on stdio. Claude Code
// starts it from .mcp.json, and node --env-file-if-exists loads the project
// id and the personal key from apps/web/.env.local, where the key stays. It
// runs as its own program, outside Next.js, so it reads the environment
// itself instead of through src/lib/config.ts.

const projectId = process.env.POSTHOG_PROJECT_ID;
const personalKey = process.env.POSTHOG_PERSONAL_KEY;
if (!projectId || !personalKey) {
  console.error(
    "The PostHog MCP server needs POSTHOG_PROJECT_ID and POSTHOG_PERSONAL_KEY.",
  );
  process.exit(1);
}

// The app host (us.posthog.com or eu.posthog.com), not the i. host that
// WorkBot sends events to. Every call carries the personal key, so a host
// that isn't https, or is an ingestion host, stops the server here.
const host = process.env.POSTHOG_API_HOST || "https://us.posthog.com";
let hostname = "";
let protocol = "";
try {
  ({ hostname, protocol } = new URL(host));
} catch {
  // Left empty, so the check below refuses it.
}
if (protocol !== "https:" || hostname.split(".").includes("i")) {
  console.error(
    "POSTHOG_API_HOST must be an https app host such as https://us.posthog.com, not an http host or the i. ingestion host.",
  );
  process.exit(1);
}

posthogServer({
  host,
  projectId,
  personalKey,
})
  .connect(new StdioServerTransport())
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
