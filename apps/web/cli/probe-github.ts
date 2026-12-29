import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { config } from "../src/lib/config";
import { GITHUB_MCP_URL, githubRepository } from "../src/lib/github";
import { closeClient, unauthorized } from "../src/lib/mcp";

// `pnpm github:probe`: GitHub's MCP server as the SDK sees it, before any
// product code. It connects with GITHUB_TOKEN, lists the issues toolset's
// tools, reads one page of GITHUB_REPO's issues, then connects with a bad
// token and prints the error, each step timed.

// A connection, and its close, which ends the server's session as the
// shared client's does (closeClient in src/lib/mcp.ts).
async function connect(
  token: string,
): Promise<{ client: Client; close: () => Promise<void> }> {
  const client = new Client({ name: "workbot-probe", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(GITHUB_MCP_URL), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-MCP-Toolsets": "issues",
      },
    },
  });
  await client.connect(transport);
  return { client, close: () => closeClient(client, transport) };
}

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
  const token = config.githubToken;
  const { client, close } = await timed("Connect", () => connect(token));
  try {
    // Every page of the list, which a server may split.
    const tools = await timed("List the tools", async () => {
      const all: { name: string }[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        all.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      return all;
    });
    console.log(
      `${tools.length} tools: ${tools.map((tool) => tool.name).join(", ")}`,
    );
    const page = await timed("Read a page of 100 issues", () =>
      client.callTool({
        name: "list_issues",
        arguments: {
          ...repository,
          perPage: 100,
          orderBy: "UPDATED_AT",
          direction: "ASC",
        },
      }),
    );
    const text = (page.content as { type: string; text?: string }[])
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n");
    // A token can connect and still not reach the repository: the server
    // then answers with a message, not a page.
    if (page.isError) throw new Error(`list_issues failed: ${text}`);
    const parsed = JSON.parse(text) as {
      issues: { number: number; state: string; title: string }[];
      totalCount: number;
    };
    console.log(`${parsed.issues.length} of ${parsed.totalCount} issues:`);
    for (const issue of parsed.issues) {
      console.log(`  #${issue.number} ${issue.state} ${issue.title}`);
    }
  } finally {
    await close();
  }

  // Only the server's refusal, a 401, is the answer this step expects: an
  // outage or a timeout says nothing about the token, and a bad token that
  // connects means the server never checked it.
  let accepted: { close: () => Promise<void> };
  try {
    accepted = await timed("Connect with a bad token", () =>
      connect("github_pat_bad"),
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
