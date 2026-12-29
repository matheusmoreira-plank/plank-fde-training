import { config } from "../src/lib/config";
import {
  GITHUB_MCP_URL,
  githubConnect,
  githubRepository,
  ISSUES_TOOLSET,
} from "../src/lib/github";
import {
  connectMcp,
  type McpConnection,
  remote,
  unauthorized,
} from "../src/lib/mcp";

// `pnpm github:probe`: GitHub's MCP server as WorkBot's client sees it
// (src/lib/mcp.ts), with its limits and its handling of sessions. It
// connects with GITHUB_TOKEN and lists the issues toolset's tools, reads one
// page of GITHUB_REPO's issues, then connects with a bad token and prints
// the error, each step timed.

// Times a step whether it answers or fails, as the bad token's does.
async function timed<T>(label: string, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    return await work();
  } finally {
    console.log(
      `${label}: ${((performance.now() - started) / 1000).toFixed(1)} s`,
    );
  }
}

async function main(): Promise<void> {
  const repository = githubRepository();
  if (!config.githubToken || !repository) {
    throw new Error("Set GITHUB_TOKEN and GITHUB_REPO (owner/name) first.");
  }
  const mcp = await timed("Connect and list the tools", () => githubConnect());
  try {
    console.log(
      `${mcp.tools.length} tools: ${mcp.tools.map((tool) => tool.name).join(", ")}`,
    );
    // A token can connect and still not reach the repository: the call
    // then throws the server's message.
    const text = await timed("Read a page of 100 issues", () =>
      mcp.call("list_issues", {
        ...repository,
        perPage: 100,
        orderBy: "UPDATED_AT",
        direction: "ASC",
      }),
    );
    const parsed = JSON.parse(text) as {
      issues: { number: number; state: string; title: string }[];
      totalCount: number;
    };
    console.log(`${parsed.issues.length} of ${parsed.totalCount} issues:`);
    for (const issue of parsed.issues) {
      console.log(`  #${issue.number} ${issue.state} ${issue.title}`);
    }
  } finally {
    await mcp.close();
  }

  // Only the server's refusal, a 401, is the answer this step expects: an
  // outage or a timeout says nothing about the token, and a bad token that
  // connects means the server never checked it.
  let accepted: McpConnection;
  try {
    accepted = await timed("Connect with a bad token", () =>
      connectMcp(remote(GITHUB_MCP_URL, "github_pat_bad", ISSUES_TOOLSET)),
    );
  } catch (error) {
    if (!unauthorized(error)) throw error;
    console.log(
      `A bad token: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  await accepted.close();
  throw new Error("A bad token connected, so the server didn't check it.");
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
