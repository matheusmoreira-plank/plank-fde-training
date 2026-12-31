import { lookup } from "node:dns/promises";
import {
  type ClientRequest,
  createServer,
  type IncomingHttpHeaders,
  request as forward,
} from "node:http";
import {
  type AddressInfo,
  connect,
  isIP,
  type LookupFunction,
  type Socket,
} from "node:net";
import { pipeline } from "node:stream";
import { config } from "@/lib/config";
import { checkUrl, guardedLookup, isBlockedAddress } from "@/lib/web";

// Where a browser agent may go. Pages are untrusted: text on a page can tell
// the model to open an address on this machine or on the private network,
// and the next screenshot would show the model what is there. So the
// browser reaches the start site, and public addresses by the rule
// readPage uses, and nothing else.
//
// 2 walls enforce it. A route on the browser's context checks each request
// as it starts, and covers file: URLs. But a route sees only the first
// address of a redirect, so the browser also sends all its traffic through
// boundary(start), a proxy that checks every connection, each redirect's
// included. The proxy resolves each name itself through guardedLookup, so
// the address it checks is the address it connects to.

export type Resolve = (hostname: string) => Promise<string[]>;

const resolveAll: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "https:": "443",
  "ws:": "80",
  "wss:": "443",
};

// A URL's host and port, with the scheme's default port filled in.
function hostAndPort(url: URL): string {
  return `${url.hostname}:${url.port || DEFAULT_PORTS[url.protocol] || ""}`;
}

// The addresses the browser may load: the start site (its origin, or the
// start file itself), and any public address. Pages the browser draws
// itself, such as about:blank and data: URLs, reach nothing, so they pass.
// Each host is resolved once.
export function bounds(
  start: string,
  resolve: Resolve = resolveAll,
): (url: string) => Promise<boolean> {
  const home = new URL(start);
  const hosts = new Map<string, Promise<boolean>>();

  const isPublic = (hostname: string): Promise<boolean> => {
    let verdict = hosts.get(hostname);
    if (!verdict) {
      verdict = resolve(hostname).then(
        (addresses) =>
          addresses.length > 0 && !addresses.some(isBlockedAddress),
        () => false,
      );
      hosts.set(hostname, verdict);
    }
    return verdict;
  };

  return async (raw) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return false;
    }
    if (["about:", "data:", "blob:"].includes(url.protocol)) return true;
    if (url.protocol === "file:") {
      return home.protocol === "file:" && url.pathname === home.pathname;
    }
    // A WebSocket is checked as the page it would open.
    const web = new URL(url);
    if (url.protocol === "ws:") web.protocol = "http:";
    if (url.protocol === "wss:") web.protocol = "https:";
    if (home.protocol !== "file:" && web.origin === home.origin) return true;
    try {
      checkUrl(web.href);
    } catch {
      return false;
    }
    const host = web.hostname.replace(/^\[|\]$/g, "");
    return isIP(host) !== 0 ? true : isPublic(host);
  };
}

export type Boundary = { server: string; close(): Promise<void> };

// Hop-by-hop headers stay between the browser and the proxy.
function forwardable(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const kept = { ...headers };
  for (const name of [
    "proxy-connection",
    "proxy-authorization",
    "connection",
    "keep-alive",
  ]) {
    delete kept[name];
  }
  return kept;
}

const BLOCKED = "Blocked: this address is outside the browser's bounds.";

// A tunnel to host:port through the egress proxy (Day 36): CONNECT, then
// the proxy's answer, which must be 200, as the proxy refuses a host off
// its allowlist with 403.
function tunnelThrough(
  proxy: URL,
  target: string,
  ready: (socket: Socket) => void,
  refused: () => void,
): Socket {
  const socket = connect(
    { host: proxy.hostname, port: Number(proxy.port || 80) },
    () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
  );
  let reply = Buffer.alloc(0);
  const read = (chunk: Buffer) => {
    reply = Buffer.concat([reply, chunk]);
    const end = reply.indexOf("\r\n\r\n");
    if (end < 0) return;
    socket.off("data", read);
    socket.pause();
    if (!/^HTTP\/1\.[01] 200/.test(reply.subarray(0, end).toString())) {
      socket.destroy();
      refused();
      return;
    }
    const rest = reply.subarray(end + 4);
    if (rest.length > 0) socket.unshift(rest);
    ready(socket);
  };
  socket.on("data", read);
  return socket;
}

// A proxy on 127.0.0.1 that forwards only what bounds(start) allows: plain
// HTTP requests by their full address, and tunnels (HTTPS and WebSockets) by
// host and port. The start site connects as named; every other address is
// resolved through guardedLookup, which refuses a private address at the
// moment of connecting. With an egress proxy (Day 36), every address but
// the start site's goes on through it, so its allowlist and its log see the
// browser's traffic too.
export async function boundary(
  start: string,
  options: { resolve?: Resolve; lookup?: LookupFunction; proxy?: string } = {},
): Promise<Boundary> {
  const egress =
    (options.proxy ?? config.egressProxy)
      ? new URL((options.proxy ?? config.egressProxy) as string)
      : undefined;
  const allowed = bounds(start, options.resolve);
  const home = new URL(start);
  const homeHost = home.protocol === "file:" ? "" : hostAndPort(home);
  const guarded = options.lookup ?? (guardedLookup as LookupFunction);
  const lookupFor = (target: string) =>
    target === homeHost ? undefined : guarded;

  // What the proxy holds open, which close() ends: the requests it forwards,
  // and the tunnels, which leave the HTTP server's hands.
  const upstreams = new Set<ClientRequest>();
  const tunnels = new Set<Socket>();

  const server = createServer(async (request, response) => {
    let target: URL;
    try {
      target = new URL(request.url ?? "");
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (target.protocol !== "http:" || !(await allowed(target.href))) {
      response.writeHead(403, { "content-type": "text/plain" }).end(BLOCKED);
      return;
    }
    const proxied = egress && hostAndPort(target) !== homeHost;
    const upstream = forward(
      {
        host: proxied
          ? egress.hostname
          : target.hostname.replace(/^\[|\]$/g, ""),
        port: proxied ? egress.port || 80 : target.port || 80,
        method: request.method,
        // A proxy takes the full address.
        path: proxied ? target.href : `${target.pathname}${target.search}`,
        headers: forwardable(request.headers),
        lookup: proxied ? undefined : lookupFor(hostAndPort(target)),
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        // A server that drops the connection mid-body ends the browser's
        // response too, so the browser sees the load fail instead of waiting.
        pipeline(answer, response, () => {});
      },
    );
    upstreams.add(upstream);
    upstream.on("close", () => upstreams.delete(upstream));
    // A response the browser stops reading, such as an event stream it
    // leaves, ends the request upstream too.
    response.on("close", () => upstream.destroy());
    upstream.on("error", () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502, { "content-type": "text/plain" }).end();
    });
    request.pipe(upstream);
  });

  server.on("connect", async (request, client: Socket, head) => {
    tunnels.add(client);
    client.on("close", () => tunnels.delete(client));
    client.on("error", () => client.destroy());
    const target = request.url ?? "";
    const match = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target);
    const permitted =
      match !== null &&
      (target === homeHost || (await allowed(`https://${target}/`)));
    if (!match || !permitted) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const open = (upstream: Socket) => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    };
    const upstream =
      egress && target !== homeHost
        ? tunnelThrough(egress, target, open, () =>
            client.end("HTTP/1.1 403 Forbidden\r\n\r\n"),
          )
        : connect(
            {
              host: match[1],
              port: Number(match[2]),
              lookup: lookupFor(target),
            },
            () => open(upstream),
          );
    upstream.on("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    client.on("close", () => upstream.destroy());
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    server: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        for (const upstream of upstreams) upstream.destroy();
        for (const tunnel of tunnels) tunnel.destroy();
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
