import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

// A client for a vendor's own MCP server. Day 5 built WorkBot's servers, for
// the coding CLIs; this connects WorkBot to someone else's, such as GitHub's
// for the customer's tickets (src/lib/github.ts). A connection lists the
// server's tools and calls them: a call gives back the text its tool
// returned, or throws the server's own message.

export type McpTool = {
  name: string;
  description: string;
  inputSchema: unknown;
};

export type McpConnection = {
  tools: McpTool[];
  // The tool's text parts, joined; throws McpToolError when the server says
  // the call failed.
  call(name: string, args: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
};

// A call that takes longer is cut off, so no write is still running when
// its claim turns stale (once in src/lib/tickets.ts).
export const CALL_TIMEOUT_MS = 60_000;

// A tool the server ran, which answered with an error: its message is the
// server's, such as GitHub's for a repository the token can't reach.
export class McpToolError extends Error {
  constructor(
    readonly tool: string,
    message: string,
  ) {
    super(message);
    this.name = "McpToolError";
  }
}

// Whether a connection failed because the server refused its credentials,
// such as an expired or wrong token: a 401, which the transport throws
// before any tool runs, as opposed to an outage or a timeout.
export function unauthorized(error: unknown): boolean {
  return (
    error instanceof UnauthorizedError ||
    (error instanceof StreamableHTTPError && error.code === 401)
  );
}

type ContentPart = { type: string; text?: string };

// The longest a close waits for the server to end its session.
const SESSION_END_MS = 2_000;

// The address and headers each remote transport was made with, so a
// session can still be ended after the SDK has closed its transport, as it
// does when a connection fails to start.
const remotes = new WeakMap<
  Transport,
  { url: URL; headers: Record<string, string> }
>();

// Waits for work until the deadline, and says whether it ended in time.
async function until(work: Promise<unknown>, deadline: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = await Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    new Promise<false>((resolve) => {
      timer = setTimeout(
        () => resolve(false),
        Math.max(0, deadline - Date.now()),
      );
    }),
  ]);
  clearTimeout(timer);
  return ended;
}

// Ends the session an HTTP server gave the connection, which it keeps until
// told, within SESSION_END_MS in all. The SDK's own request comes first,
// and clears the session id when it succeeds. When the SDK has closed its
// transport, as after a failed start, its request fails at once, and a
// remote transport's session is ended with a request of its own, with the
// protocol version the start agreed. A server that stalls on the SDK's
// request gets no second one, and a server that can't end a session or is
// gone doesn't stop what comes after.
async function endSession(transport: Transport): Promise<void> {
  if (!(transport instanceof StreamableHTTPClientTransport)) return;
  if (!transport.sessionId) return;
  const deadline = Date.now() + SESSION_END_MS;
  if (!(await until(transport.terminateSession(), deadline))) return;
  const id = transport.sessionId;
  const target = remotes.get(transport);
  if (!id || !target) return;
  const version = transport.protocolVersion;
  await until(
    fetch(target.url, {
      method: "DELETE",
      headers: {
        ...target.headers,
        "mcp-session-id": id,
        ...(version ? { "mcp-protocol-version": version } : {}),
      },
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    }),
    deadline,
  );
}

// Ends a connection: its session first, then the client, which aborts any
// request still open.
async function closeClient(
  client: Client,
  transport: Transport,
): Promise<void> {
  await endSession(transport);
  await client.close();
}

// A call that ran past its limit. It was cut off, with its connection,
// which aborts the request, but the server may still have run it, so a
// write that timed out has an unknown outcome.
export class McpTimeoutError extends Error {
  constructor(
    readonly tool: string,
    seconds: number,
  ) {
    super(
      `The ${tool} call took over ${seconds} s, so it was cut off; whether it ran is unknown.`,
    );
    this.name = "McpTimeoutError";
  }
}

// The most pages a tool list may take. The SDK's listTools keeps the
// metadata of the last page it read, such as output-schema validators, so on
// a list of several pages the earlier pages' tools skip those checks: a
// known limit, as WorkBot reads a tool's text, and GitHub's list is one page.
const MAX_TOOL_PAGES = 50;

// Starts a connection and lists the server's tools, in pages, as the list
// can come split. A page that answers at once never lets the start's timer
// fire, so the deadline is also checked between pages, and a cursor the
// server already sent, or a list past MAX_TOOL_PAGES, ends the start.
async function open(
  client: Client,
  transport: Transport,
  deadline: number,
): Promise<McpTool[]> {
  await client.connect(transport);
  const tools: McpTool[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  do {
    if (Date.now() >= deadline) {
      throw new Error("The MCP server's tool list ran past the start's limit.");
    }
    if (pages >= MAX_TOOL_PAGES) {
      throw new Error(
        `The MCP server's tool list ran past ${MAX_TOOL_PAGES} pages.`,
      );
    }
    if (cursor) {
      if (cursors.has(cursor)) {
        throw new Error("The MCP server sent the same tool list page again.");
      }
      cursors.add(cursor);
    }
    pages += 1;
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(
      ...page.tools.map((entry) => ({
        name: entry.name,
        description: entry.description ?? "",
        inputSchema: entry.inputSchema,
      })),
    );
    cursor = page.nextCursor;
  } while (cursor);
  // The last page's validation can take the start past its limit too.
  if (Date.now() >= deadline) {
    throw new Error("The MCP server's tool list ran past the start's limit.");
  }
  return tools;
}

// Opens a connection within one limit, for the start and every page of the
// tool list: the SDK bounds each request on its own, but not the notice
// after initialize, and a server that kept sending a cursor would never
// finish. A start that fails or runs out of time ends the session the
// server may have given, then closes the client, which aborts what is left.
export async function connectMcp(
  transport: Transport,
  options: { timeout?: number; callTimeout?: number } = {},
): Promise<McpConnection> {
  // An HTTP transport must come from remote(), which keeps its address and
  // headers, so the session of a start that fails after the SDK closed the
  // transport can still be ended.
  if (
    transport instanceof StreamableHTTPClientTransport &&
    !remotes.has(transport)
  ) {
    throw new Error(
      "Make an HTTP transport with remote(), so a failed start's session can be ended.",
    );
  }
  const timeout = options.timeout ?? CALL_TIMEOUT_MS;
  const callTimeout = options.callTimeout ?? CALL_TIMEOUT_MS;
  const client = new Client({ name: "workbot", version: "1.0.0" });
  const opening = open(client, transport, Date.now() + timeout);
  // Its failure after the limit has nothing left to tell.
  opening.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tools: McpTool[];
  try {
    tools = await Promise.race([
      opening,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `The MCP server didn't finish starting within ${timeout / 1000} s.`,
              ),
            ),
          timeout,
        );
      }),
    ]);
  } catch (error) {
    // The client closes first, which aborts what is still open, so the
    // start stops at its limit, then the session ends by the client's own
    // request, as the SDK's can't go on a closed transport.
    await client.close().catch(() => {});
    await endSession(transport);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  // One close, however many ask for it: a call that times out closes the
  // connection itself, and withMcp closes it again. A timeout aborts the
  // transport at once, even when a close is already ending the session, so
  // its request stops at the call's limit, then ends the session, by the
  // client's own request as the SDK's can't go.
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= closeClient(client, transport));
  const cutOff = async () => {
    await client.close().catch(() => {});
    await (closing ??= endSession(transport));
  };
  return {
    tools,
    async call(name, args) {
      if (closing)
        throw new Error(`The connection is closed, so ${name} can't run.`);
      let result: Awaited<ReturnType<typeof client.callTool>>;
      // Set by a timer of the client's own, started before the SDK's, so a
      // timeout the server reports, with the same error code, keeps its
      // message and leaves the connection open.
      let expired = false;
      const deadline = setTimeout(() => {
        expired = true;
      }, callTimeout);
      try {
        result = await client.callTool({ name, arguments: args }, undefined, {
          timeout: callTimeout,
        });
      } catch (error) {
        // The SDK's timeout rejects the call but leaves its request open, so
        // the connection is closed, which aborts it.
        if (
          expired &&
          error instanceof McpError &&
          error.code === ErrorCode.RequestTimeout
        ) {
          await cutOff();
          throw new McpTimeoutError(name, callTimeout / 1000);
        }
        throw error;
      } finally {
        clearTimeout(deadline);
      }
      const parts = ("content" in result ? result.content : []) as
        ContentPart[] | undefined;
      const text = (parts ?? [])
        .flatMap((part) =>
          part.type === "text" && part.text ? [part.text] : [],
        )
        .join("\n");
      if (result.isError) {
        throw new McpToolError(name, text || `The ${name} tool failed.`);
      }
      return text;
    },
    close,
  };
}

// A remote server over Streamable HTTP, with a bearer token and the
// server's own headers, such as GitHub's toolset.
export function remote(
  url: string,
  token: string,
  headers: Record<string, string> = {},
): Transport {
  const target = new URL(url);
  const all = { Authorization: `Bearer ${token}`, ...headers };
  const transport = new StreamableHTTPClientTransport(target, {
    requestInit: { headers: all },
  });
  remotes.set(transport, { url: target, headers: all });
  return transport;
}

// Opens a connection, runs fn on it, and closes it, even when fn throws.
export async function withMcp<T>(
  connect: () => Promise<McpConnection>,
  fn: (mcp: McpConnection) => Promise<T>,
): Promise<T> {
  const mcp = await connect();
  try {
    return await fn(mcp);
  } finally {
    // A close that fails says nothing of the work, whose result, or error,
    // stays the caller's: a write that went through stays a write.
    await mcp.close().catch(() => {});
  }
}
