import { config } from "@/lib/config";
import { connectMcp, type McpConnection, remote } from "@/lib/mcp";

// The customer's ticketing system: GitHub issues in one repository, reached
// through GitHub's own remote MCP server (docs/integrations.md), with a token
// that can read and write that repository's issues. GitHub keeps the tool
// surface; WorkBot connects, and wraps it in tools of its own.

export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";

// The server's 46 tools narrowed to the 10 about issues, and, for a reader
// such as the sync, a connection that can't write.
export const ISSUES_TOOLSET = { "X-MCP-Toolsets": "issues" };
const READ_ONLY = { "X-MCP-Readonly": "true" };

export type Repository = { owner: string; repo: string };

const REPOSITORY = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;

// The configured repository, from GITHUB_REPO as owner/name, or undefined
// when it isn't set or doesn't read as one.
export function githubRepository(
  value = config.githubRepo,
): Repository | undefined {
  const match = value ? REPOSITORY.exec(value.trim()) : null;
  return match ? { owner: match[1], repo: match[2] } : undefined;
}

// Whether a ticketing system is configured: a token and a repository.
export function githubEnabled(): boolean {
  return Boolean(config.githubToken && githubRepository());
}

// A connection to GitHub's server with the issues toolset, read-only when
// asked. Without a token and a repository it refuses, as githubEnabled says,
// so no caller opens a connection to an integration that is off.
export function githubConnect(
  options: { readOnly?: boolean } = {},
): Promise<McpConnection> {
  if (!config.githubToken || !githubRepository()) {
    return Promise.reject(
      new Error(
        "No ticketing system: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.",
      ),
    );
  }
  return connectMcp(
    remote(GITHUB_MCP_URL, config.githubToken, {
      ...ISSUES_TOOLSET,
      ...(options.readOnly ? READ_ONLY : {}),
    }),
  );
}
