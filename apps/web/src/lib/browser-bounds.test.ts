import { createServer, request, type Server } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  type Boundary,
  boundary,
  bounds,
  type Resolve,
} from "@/lib/browser-bounds";

// Names resolve from a fixed table, so the tests never touch DNS.
const dns: Record<string, string[]> = {
  "portal.example.com": ["93.184.216.34"],
  "cdn.example.net": ["151.101.1.1", "2a04:4e42::1"],
  "intranet.example.com": ["10.0.0.8"],
  "mixed.example.com": ["93.184.216.35", "192.168.1.4"],
};
const resolve: Resolve = async (hostname) => {
  const addresses = dns[hostname];
  if (!addresses) throw new Error(`ENOTFOUND ${hostname}`);
  return addresses;
};

async function verdicts(start: string, urls: string[]) {
  const allowed = bounds(start, resolve);
  return Object.fromEntries(
    await Promise.all(urls.map(async (url) => [url, await allowed(url)])),
  );
}

describe("bounds", () => {
  test("from a portal address: the portal and public sites, nothing private", async () => {
    expect(
      await verdicts("https://portal.example.com/login", [
        "https://portal.example.com/invoices?number=INV-4411",
        "wss://portal.example.com/updates",
        "https://cdn.example.net/app.js",
        "http://93.184.216.34/",
        "about:blank",
        "data:text/html,<p>hi</p>",
        "http://127.0.0.1:3100/admin",
        "http://localhost:5432/",
        "http://192.168.1.10/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]:8080/",
        "http://[::ffff:10.0.0.1]/",
        "https://intranet.example.com/",
        "https://mixed.example.com/",
        "https://unknown.example.org/",
        "ws://127.0.0.1:9229/",
        "file:///etc/passwd",
        "chrome://settings",
      ]),
    ).toEqual({
      "https://portal.example.com/invoices?number=INV-4411": true,
      "wss://portal.example.com/updates": true,
      "https://cdn.example.net/app.js": true,
      "http://93.184.216.34/": true,
      "about:blank": true,
      "data:text/html,<p>hi</p>": true,
      "http://127.0.0.1:3100/admin": false,
      "http://localhost:5432/": false,
      "http://192.168.1.10/": false,
      "http://169.254.169.254/latest/meta-data/": false,
      "http://[::1]:8080/": false,
      "http://[::ffff:10.0.0.1]/": false,
      // A public name that resolves to a private address, even in part.
      "https://intranet.example.com/": false,
      "https://mixed.example.com/": false,
      "https://unknown.example.org/": false,
      "ws://127.0.0.1:9229/": false,
      "file:///etc/passwd": false,
      "chrome://settings": false,
    });
  });

  test("from a private address: that site alone on the private network", async () => {
    expect(
      await verdicts("http://10.0.0.5:8080/portal", [
        "http://10.0.0.5:8080/invoices",
        "http://10.0.0.5:22/",
        "https://10.0.0.5:8080/",
        "http://10.0.0.6:8080/",
        "https://cdn.example.net/app.js",
        "file:///etc/hosts",
      ]),
    ).toEqual({
      "http://10.0.0.5:8080/invoices": true,
      // Another port or scheme on the same host is another site.
      "http://10.0.0.5:22/": false,
      "https://10.0.0.5:8080/": false,
      "http://10.0.0.6:8080/": false,
      "https://cdn.example.net/app.js": true,
      "file:///etc/hosts": false,
    });
  });

  test("from a local file: that file alone on the disk, and public sites", async () => {
    const start =
      "file:///Users/me/workbot/src/lib/fixtures/legacy-portal.html";

    expect(
      await verdicts(start, [
        start,
        `${start}?invoice=INV-4411#result`,
        "file:///Users/me/workbot/src/lib/fixtures/other.html",
        "file:///etc/passwd",
        "file:///Users/me/.ssh/id_ed25519",
        "http://127.0.0.1:9/",
        "https://cdn.example.net/app.js",
      ]),
    ).toEqual({
      [start]: true,
      [`${start}?invoice=INV-4411#result`]: true,
      "file:///Users/me/workbot/src/lib/fixtures/other.html": false,
      "file:///etc/passwd": false,
      "file:///Users/me/.ssh/id_ed25519": false,
      "http://127.0.0.1:9/": false,
      "https://cdn.example.net/app.js": true,
    });
  });

  test("resolves each host once", async () => {
    let lookups = 0;
    const allowed = bounds("https://portal.example.com/", async (hostname) => {
      lookups++;
      return resolve(hostname);
    });

    await Promise.all([
      allowed("https://cdn.example.net/a.js"),
      allowed("https://cdn.example.net/b.css"),
      allowed("https://cdn.example.net/c.png"),
    ]);

    expect(lookups).toBe(1);
  });
});

// 2 servers on this machine: the start site, and one a page must not reach.
let site: Server;
let other: Server;
let start: string;
let secret: string;
let hits: string[];
// Event streams the start site has open, and how many have closed.
let streams = { open: 0, closed: 0 };

function listen(server: Server): Promise<string> {
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done(`127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
}

beforeAll(async () => {
  hits = [];
  site = createServer((incoming, outgoing) => {
    if (incoming.url === "/stream") {
      streams.open++;
      incoming.on("close", () => streams.closed++);
      outgoing.writeHead(200, { "content-type": "text/event-stream" });
      outgoing.write("data: 1\n\n");
      return;
    }
    if (incoming.url === "/broken") {
      outgoing.writeHead(200, { "content-length": "100" });
      outgoing.write("only 10 b.");
      setTimeout(() => outgoing.socket?.destroy(), 50);
      return;
    }
    if (incoming.url === "/redirect") {
      outgoing.writeHead(302, { location: `http://${secret}/secret` }).end();
      return;
    }
    outgoing.end(`portal ${incoming.url}`);
  });
  other = createServer((incoming, outgoing) => {
    hits.push(incoming.url ?? "");
    outgoing.end("secret");
  });
  start = await listen(site);
  secret = await listen(other);
});

afterAll(async () => {
  await new Promise((done) => site.close(done));
  await new Promise((done) => other.close(done));
});

// A request through the proxy, as a browser sends one: the full address.
function get(proxy: Boundary, url: string) {
  const { hostname, port } = new URL(proxy.server);
  return new Promise<{
    status: number;
    headers: Record<string, unknown>;
    body: string;
  }>((done, fail) => {
    request({ host: hostname, port, path: url }, (answer) => {
      let body = "";
      answer.on("data", (chunk) => (body += chunk));
      answer.on("end", () =>
        done({ status: answer.statusCode ?? 0, headers: answer.headers, body }),
      );
    })
      .on("error", fail)
      .end();
  });
}

// A tunnel through the proxy, as for HTTPS: CONNECT, then a request inside.
function tunnel(proxy: Boundary, target: string) {
  const { hostname, port } = new URL(proxy.server);
  return new Promise<{ status: number; body: string }>((done, fail) => {
    request({ host: hostname, port, method: "CONNECT", path: target })
      .on("connect", (answer, socket) => {
        if (answer.statusCode !== 200) {
          socket.destroy();
          done({ status: answer.statusCode ?? 0, body: "" });
          return;
        }
        let body = "";
        socket.on("data", (chunk) => (body += chunk));
        socket.on("end", () => done({ status: 200, body }));
        socket.write(
          `GET /inside HTTP/1.1\r\nHost: ${target}\r\nConnection: close\r\n\r\n`,
        );
      })
      .on("error", fail)
      .end();
  });
}

describe("boundary", () => {
  test("forwards requests to the start site, and refuses another port on this machine", async () => {
    const proxy = await boundary(`http://${start}/portal`, { resolve });
    try {
      const home = await get(proxy, `http://${start}/invoices`);
      const away = await get(proxy, `http://${secret}/secret`);

      expect(home).toMatchObject({ status: 200, body: "portal /invoices" });
      expect(away.status).toBe(403);
      expect(away.body).toContain("outside the browser's bounds");
      expect(hits).toEqual([]);
    } finally {
      await proxy.close();
    }
  });

  test("hands a redirect back to the browser, so its next hop is checked too", async () => {
    const proxy = await boundary(`http://${start}/portal`, { resolve });
    try {
      const hop = await get(proxy, `http://${start}/redirect`);
      const next = await get(proxy, String(hop.headers.location));

      expect(hop.status).toBe(302);
      expect(hop.headers.location).toBe(`http://${secret}/secret`);
      expect(next.status).toBe(403);
      expect(hits).toEqual([]);
    } finally {
      await proxy.close();
    }
  });

  test("tunnels to the start site, and refuses a tunnel anywhere else", async () => {
    const proxy = await boundary(`http://${start}/portal`, { resolve });
    try {
      const home = await tunnel(proxy, start);
      const away = await tunnel(proxy, secret);

      expect(home.status).toBe(200);
      expect(home.body).toContain("portal /inside");
      expect(away.status).toBe(403);
      expect(hits).toEqual([]);
    } finally {
      await proxy.close();
    }
  });

  test("resolves any other name itself, through its guard, when it connects", async () => {
    const lookup = vi.fn<LookupFunction>((hostname, _options, callback) =>
      callback(
        new Error(`${hostname} resolves to 127.0.0.1, a private address.`),
        "",
      ),
    );
    // DNS said public a moment ago; at connect time the guard refuses.
    const proxy = await boundary(`http://${start}/portal`, { resolve, lookup });
    try {
      const answer = await get(proxy, "http://portal.example.com/invoices");

      expect(answer.status).toBe(502);
      expect(lookup).toHaveBeenCalledWith(
        "portal.example.com",
        expect.anything(),
        expect.any(Function),
      );
    } finally {
      await proxy.close();
    }
  });

  test("ends an open response upstream when the browser leaves it, or the proxy closes", async () => {
    streams = { open: 0, closed: 0 };
    const proxy = await boundary(`http://${start}/portal`, { resolve });
    const { hostname, port } = new URL(proxy.server);
    const open = () =>
      new Promise<() => void>((done) => {
        const outgoing = request(
          { host: hostname, port, path: `http://${start}/stream` },
          (answer) => answer.once("data", () => done(() => outgoing.destroy())),
        );
        outgoing.on("error", () => {});
        outgoing.end();
      });
    const closed = async (count: number) => {
      for (let tries = 0; streams.closed < count && tries < 50; tries++) {
        await new Promise((done) => setTimeout(done, 20));
      }
      return streams.closed;
    };
    try {
      const leave = await open();
      leave();
      expect(await closed(1)).toBe(1);

      await open();
      await proxy.close();
      expect(await closed(2)).toBe(2);
      expect(streams.open).toBe(2);
    } finally {
      await proxy.close().catch(() => {});
    }
  });

  test("ends the browser's response when the server drops its connection mid-body", async () => {
    const proxy = await boundary(`http://${start}/portal`, { resolve });
    const { hostname, port } = new URL(proxy.server);
    try {
      const outcome = await new Promise<string>((done) => {
        const timer = setTimeout(() => done("still waiting"), 2_000);
        const finish = (how: string) => {
          clearTimeout(timer);
          done(how);
        };
        request(
          { host: hostname, port, path: `http://${start}/broken` },
          (answer) => {
            answer.on("data", () => {});
            answer.on("end", () => finish("ended"));
            answer.on("aborted", () => finish("cut short"));
            answer.on("error", () => finish("cut short"));
          },
        )
          .on("error", () => finish("cut short"))
          .end();
      });

      expect(outcome).toBe("cut short");
    } finally {
      await proxy.close();
    }
  });
});

describe("boundary through an egress proxy", () => {
  // A stand-in for Squid: it tunnels to portal.example.com alone, answering
  // inside the tunnel itself, refuses every other host with 403, and
  // forwards plain requests by their full address.
  let egress: Server;
  let address: string;
  const seen: string[] = [];

  beforeAll(async () => {
    egress = createServer((incoming, outgoing) => {
      seen.push(`GET ${incoming.url}`);
      outgoing.end("through the proxy");
    });
    egress.on("connect", (incoming, socket) => {
      seen.push(`CONNECT ${incoming.url}`);
      if (incoming.url !== "portal.example.com:443") {
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      socket.once("data", () =>
        socket.end(
          "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\ninside",
        ),
      );
    });
    address = await listen(egress);
  });

  afterAll(async () => {
    await new Promise((done) => egress.close(done));
  });

  test("tunnels a public host through the proxy, which can still refuse it", async () => {
    const proxy = await boundary(`http://${start}/portal`, {
      resolve,
      proxy: `http://${address}`,
    });
    try {
      const allowed = await tunnel(proxy, "portal.example.com:443");
      const refused = await tunnel(proxy, "cdn.example.net:443");
      const home = await tunnel(proxy, start);

      expect(allowed).toMatchObject({ status: 200 });
      expect(allowed.body).toContain("inside");
      expect(refused.status).toBe(403);
      // The start site, on this machine, connects as named.
      expect(home.body).toContain("portal /inside");
      expect(seen).toEqual([
        "CONNECT portal.example.com:443",
        "CONNECT cdn.example.net:443",
      ]);
    } finally {
      await proxy.close();
    }
  });

  test("sends a plain request to the proxy by its full address, after its own check", async () => {
    seen.length = 0;
    const proxy = await boundary(`http://${start}/portal`, {
      resolve,
      proxy: `http://${address}`,
    });
    try {
      const page = await get(proxy, "http://portal.example.com/invoices");
      const intranet = await get(proxy, "http://intranet.example.com/");

      expect(page).toMatchObject({ status: 200, body: "through the proxy" });
      expect(intranet.status).toBe(403);
      expect(seen).toEqual(["GET http://portal.example.com/invoices"]);
    } finally {
      await proxy.close();
    }
  });
});
