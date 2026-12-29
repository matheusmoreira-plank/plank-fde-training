import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import { connectMcp, McpToolError, unauthorized, withMcp } from "@/lib/mcp";

// A server of 2 tools, on the SDK's in-memory transport: one that echoes in
// 2 text parts, and one that fails with the server's own message.
async function linked() {
  const server = new McpServer({ name: "fake", version: "1.0.0" });
  server.registerTool(
    "echo",
    {
      description: "Echoes its text.",
      inputSchema: { text: z.string() },
    },
    ({ text }) => ({
      content: [
        { type: "text", text },
        { type: "text", text: "(echoed)" },
      ],
    }),
  );
  server.registerTool(
    "fail",
    { description: "Always fails.", inputSchema: {} },
    () => ({
      content: [{ type: "text", text: "Resource not accessible by token" }],
      isError: true,
    }),
  );
  const [client, served] = InMemoryTransport.createLinkedPair();
  await server.connect(served);
  return { client, server };
}

describe("connectMcp", () => {
  test("lists the server's tools with their schemas", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);

    expect(mcp.tools.map((entry) => entry.name)).toEqual(["echo", "fail"]);
    expect(mcp.tools[0]).toMatchObject({
      description: "Echoes its text.",
      inputSchema: { properties: { text: { type: "string" } } },
    });
    await mcp.close();
  });

  test("joins a call's text parts", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);

    expect(await mcp.call("echo", { text: "Label printer jams" })).toBe(
      "Label printer jams\n(echoed)",
    );
    await mcp.close();
  });

  test("throws the server's message when a tool fails", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);

    const failure = mcp.call("fail", {});
    await expect(failure).rejects.toBeInstanceOf(McpToolError);
    await expect(failure).rejects.toThrow("Resource not accessible by token");
    await mcp.close();
  });
});

describe("unauthorized", () => {
  test("is the server's refusal of the credentials, and nothing else", () => {
    expect(unauthorized(new StreamableHTTPError(401, "Bad credentials"))).toBe(
      true,
    );
    expect(unauthorized(new UnauthorizedError())).toBe(true);
    expect(unauthorized(new StreamableHTTPError(503, "Unavailable"))).toBe(
      false,
    );
    expect(unauthorized(new Error("fetch failed"))).toBe(false);
  });
});

describe("withMcp", () => {
  test("closes the connection when its work throws", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);
    const close = vi.spyOn(mcp, "close");

    await expect(
      withMcp(
        async () => mcp,
        () => mcp.call("fail", {}),
      ),
    ).rejects.toThrow("Resource not accessible by token");
    expect(close).toHaveBeenCalledOnce();
  });

  test("gives back its work's result, and closes", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);
    const close = vi.spyOn(mcp, "close");

    expect(
      await withMcp(
        async () => mcp,
        (connection) => connection.call("echo", { text: "hi" }),
      ),
    ).toBe("hi\n(echoed)");
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("the ticketing system's configuration", () => {
  test("reads a repository as owner/name, and nothing else", () => {
    expect(githubRepository("matheusmoreira-plank/workbot-tickets")).toEqual({
      owner: "matheusmoreira-plank",
      repo: "workbot-tickets",
    });
    for (const value of ["workbot-tickets", "a/b/c", "", undefined]) {
      expect(githubRepository(value)).toBeUndefined();
    }
  });

  test("is off without a token and a repository, as in the tests", async () => {
    expect(githubEnabled()).toBe(false);
    await expect(githubConnect()).rejects.toThrow("No ticketing system");
  });

  test("refuses to connect with a token but no repository", async () => {
    vi.stubEnv("GITHUB_TOKEN", "github_pat_test");
    vi.stubEnv("GITHUB_REPO", "workbot-tickets");
    vi.resetModules();
    const github = await import("@/lib/github");
    expect(github.githubEnabled()).toBe(false);
    await expect(github.githubConnect()).rejects.toThrow("No ticketing system");
    vi.unstubAllEnvs();
  });
});
