import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import {
  connectMcp,
  McpTimeoutError,
  McpToolError,
  remote,
  unauthorized,
  withMcp,
} from "@/lib/mcp";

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

// A Streamable HTTP server on this machine that gives each connection a
// session, as a remote server may, and notes the tokens it gets and the
// sessions that end. A stalled one never answers the request that ends a
// session.
async function listening(
  options: {
    stalled?: boolean;
    failStart?: boolean;
    stallStart?: boolean;
    stallList?: boolean;
    requireVersion?: boolean;
  } = {},
) {
  const ended: string[] = [];
  const tokens: (string | undefined)[] = [];
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessionclosed: (id) => {
      ended.push(id);
    },
  });
  const server = new McpServer({ name: "remote", version: "1.0.0" });
  server.registerTool(
    "echo",
    { inputSchema: { text: z.string() } },
    ({ text }) => ({ content: [{ type: "text", text }] }),
  );
  // A tool that never answers, and the calls whose request has ended.
  const aborted: string[] = [];
  const closedAt: number[] = [];
  const listClosedAt: number[] = [];
  server.registerTool(
    "hang",
    { inputSchema: {} },
    () => new Promise<never>(() => {}),
  );
  await server.connect(transport);
  const http = createServer(async (request, response) => {
    tokens.push(request.headers.authorization);
    if (options.stalled && request.method === "DELETE") return;
    // A server that holds to the protocol version the start agreed.
    if (
      options.requireVersion &&
      request.method === "DELETE" &&
      !request.headers["mcp-protocol-version"]
    ) {
      response.writeHead(400).end("Missing MCP-Protocol-Version");
      return;
    }
    if (request.method !== "POST") {
      return void transport.handleRequest(request, response);
    }
    // A failed start: the session is made, then the client's notice that it
    // is ready gets a server error.
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    const method =
      body && typeof body === "object" && "method" in body
        ? body.method
        : undefined;
    if (method === "notifications/initialized") {
      if (options.failStart) {
        response.writeHead(500).end("Internal error");
        return;
      }
      if (options.stallStart) return;
    }
    if (method === "tools/call") {
      response.on("close", () => {
        aborted.push("tools/call");
        closedAt.push(Date.now());
      });
    }
    if (method === "tools/list") {
      response.on("close", () => listClosedAt.push(Date.now()));
    }
    if (options.stallList && method === "tools/list") return;
    void transport.handleRequest(request, response, body);
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    ended,
    tokens,
    aborted,
    closedAt,
    listClosedAt,
    async stop() {
      http.closeAllConnections();
      await server.close();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}

describe("remote", () => {
  test("sends the token, and ends the server's session on close", async () => {
    const served = await listening();
    try {
      const mcp = await connectMcp(
        remote(served.url, "token-1", { "X-Test": "1" }),
      );
      expect(await mcp.call("echo", { text: "hello" })).toBe("hello");
      await mcp.close();

      expect(served.tokens.every((token) => token === "Bearer token-1")).toBe(
        true,
      );
      expect(served.ended).toHaveLength(1);
    } finally {
      await served.stop();
    }
  });

  test("ends the session of a connection that failed to start, with the agreed version", async () => {
    const served = await listening({ failStart: true, requireVersion: true });
    try {
      await expect(connectMcp(remote(served.url, "token-1"))).rejects.toThrow();

      expect(served.ended).toHaveLength(1);
    } finally {
      await served.stop();
    }
  });

  test("gives up on a server that stalls on the start, and ends its session", async () => {
    const served = await listening({ stallStart: true });
    try {
      const started = Date.now();
      await expect(
        connectMcp(remote(served.url, "token-1"), { timeout: 500 }),
      ).rejects.toThrow("didn't finish starting within 0.5 s");

      expect(Date.now() - started).toBeLessThan(5_000);
      expect(served.ended).toHaveLength(1);
    } finally {
      await served.stop();
    }
  });

  test("gives up on a server that stalls on the tool list, within the same limit", async () => {
    const served = await listening({ stallList: true });
    try {
      const started = Date.now();
      await expect(
        connectMcp(remote(served.url, "token-1"), { timeout: 500 }),
      ).rejects.toThrow("didn't finish starting within 0.5 s");

      expect(Date.now() - started).toBeLessThan(5_000);
      expect(served.ended).toHaveLength(1);
    } finally {
      await served.stop();
    }
  });

  test("cuts off a call past its limit, with its request and its connection", async () => {
    const served = await listening();
    try {
      const mcp = await connectMcp(remote(served.url, "token-1"), {
        callTimeout: 300,
      });
      const call = mcp.call("hang", {});
      await expect(call).rejects.toBeInstanceOf(McpTimeoutError);
      await expect(call).rejects.toThrow(
        "took over 0.3 s, so it was cut off; whether it ran is unknown",
      );
      await vi.waitFor(() => expect(served.aborted).toEqual(["tools/call"]));
      expect(served.ended).toHaveLength(1);
      await expect(mcp.call("echo", { text: "hi" })).rejects.toThrow(
        "The connection is closed",
      );
      await mcp.close();
    } finally {
      await served.stop();
    }
  });

  test("aborts a timed-out call at its limit, though the server stalls on the session's end", async () => {
    const served = await listening({ stalled: true });
    try {
      const mcp = await connectMcp(remote(served.url, "token-1"), {
        callTimeout: 300,
      });
      const started = Date.now();
      await expect(mcp.call("hang", {})).rejects.toBeInstanceOf(
        McpTimeoutError,
      );
      await vi.waitFor(() => expect(served.closedAt).toHaveLength(1));

      // The request ended at the limit, not after the 2 s the stalled
      // session's end may take.
      expect(served.closedAt[0] - started).toBeLessThan(1_500);
      await mcp.close();
    } finally {
      await served.stop();
    }
  });

  test("aborts a timed-out call at its limit while a close is already ending the session", async () => {
    const served = await listening({ stalled: true });
    try {
      const mcp = await connectMcp(remote(served.url, "token-1"), {
        callTimeout: 300,
      });
      const started = Date.now();
      const call = mcp.call("hang", {});
      // A close starts while the call runs, and stalls on the session's end.
      const closed = mcp.close();
      await expect(call).rejects.toBeInstanceOf(McpTimeoutError);
      await vi.waitFor(() => expect(served.closedAt).toHaveLength(1));

      expect(served.closedAt[0] - started).toBeLessThan(1_500);
      await closed;
    } finally {
      await served.stop();
    }
  });

  test("stops a start at its limit, though the server stalls on the session's end", async () => {
    const served = await listening({ stallList: true, stalled: true });
    try {
      const started = Date.now();
      await expect(
        connectMcp(remote(served.url, "token-1"), { timeout: 300 }),
      ).rejects.toThrow("didn't finish starting");
      await vi.waitFor(() => expect(served.listClosedAt).toHaveLength(1));

      expect(served.listClosedAt[0] - started).toBeLessThan(1_500);
    } finally {
      await served.stop();
    }
  });

  test("refuses an HTTP transport that remote() didn't make", async () => {
    const served = await listening({ failStart: true });
    try {
      await expect(
        connectMcp(new StreamableHTTPClientTransport(new URL(served.url))),
      ).rejects.toThrow("Make an HTTP transport with remote()");

      // It never connected, so the server gave no session.
      expect(served.tokens).toEqual([]);
    } finally {
      await served.stop();
    }
  });

  test("closes within its bound when the server never ends the session", async () => {
    const served = await listening({ stalled: true });
    try {
      const mcp = await connectMcp(remote(served.url, "token-1"));
      const started = Date.now();
      await mcp.close();

      // One 2-second bound for the whole close, with time for the close.
      expect(Date.now() - started).toBeLessThan(2_800);
      expect(served.ended).toEqual([]);
    } finally {
      await served.stop();
    }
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

// A server whose tool list never ends: each page sends a cursor, the same
// one or a new one each time.
async function endless(cursor: () => string | undefined) {
  const server = new Server(
    { name: "endless", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [{ name: "echo", inputSchema: { type: "object" as const } }],
    nextCursor: cursor(),
  }));
  const [client, served] = InMemoryTransport.createLinkedPair();
  await server.connect(served);
  return client;
}

describe("a call's timeout", () => {
  test("keeps a timeout the server reports apart from the call's own limit", async () => {
    // A server whose tool answers at once with a JSON-RPC timeout error of
    // its own, the code the SDK's own timeout carries.
    const server = new Server(
      { name: "upstream", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [{ name: "slow", inputSchema: { type: "object" as const } }],
    }));
    server.setRequestHandler(CallToolRequestSchema, () => {
      throw new McpError(
        ErrorCode.RequestTimeout,
        "The upstream API timed out",
      );
    });
    const [client, served] = InMemoryTransport.createLinkedPair();
    await server.connect(served);
    const mcp = await connectMcp(client);

    const call = mcp.call("slow", {});
    await expect(call).rejects.toThrow("The upstream API timed out");
    await expect(call).rejects.not.toBeInstanceOf(McpTimeoutError);
    // The connection stays open for the next call.
    await expect(mcp.call("slow", {})).rejects.toThrow(
      "The upstream API timed out",
    );
    await mcp.close();
  });
});

describe("connectMcp's tool list", () => {
  test("refuses a list that sends the same page again", async () => {
    await expect(connectMcp(await endless(() => "same"))).rejects.toThrow(
      "sent the same tool list page again",
    );
  });

  test("refuses a list whose last page ends past the start's limit", async () => {
    // The clock jumps 10 s while the last page is read, as a slow
    // validation would take it, before the start's 5 s timer can fire.
    let skew = 0;
    const real = Date.now.bind(Date);
    const now = vi.spyOn(Date, "now").mockImplementation(() => real() + skew);
    const server = new Server(
      { name: "slow", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    let page = 0;
    server.setRequestHandler(ListToolsRequestSchema, () => {
      page += 1;
      if (page === 2) skew = 10_000;
      return {
        tools: [
          { name: `tool-${page}`, inputSchema: { type: "object" as const } },
        ],
        ...(page < 2 ? { nextCursor: "page-1" } : {}),
      };
    });
    const [client, served] = InMemoryTransport.createLinkedPair();
    await server.connect(served);
    try {
      await expect(connectMcp(client, { timeout: 5_000 })).rejects.toThrow(
        "ran past the start's limit",
      );
    } finally {
      now.mockRestore();
    }
  });

  test("takes a list of 50 pages, and refuses one of 51", async () => {
    const pages = (count: number) => {
      let page = 0;
      return () => {
        page += 1;
        return page < count ? `page-${page}` : undefined;
      };
    };
    expect((await connectMcp(await endless(pages(50)))).tools).toHaveLength(50);
    await expect(connectMcp(await endless(pages(51)))).rejects.toThrow(
      "ran past 50 pages",
    );
  });

  test("gives up on a list that never ends, though each page answers at once", async () => {
    let page = 0;
    await expect(
      connectMcp(await endless(() => `page-${(page += 1)}`)),
    ).rejects.toThrow("ran past 50 pages");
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

  test("gives back its work's result when the close fails", async () => {
    const { client } = await linked();
    const mcp = await connectMcp(client);
    vi.spyOn(mcp, "close").mockRejectedValue(new Error("socket hang up"));

    expect(
      await withMcp(
        async () => mcp,
        (connection) => connection.call("echo", { text: "hi" }),
      ),
    ).toBe("hi\n(echoed)");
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
