import { describe, expect, test } from "vitest";
import { bounds, type Resolve } from "@/lib/browser-agent";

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
