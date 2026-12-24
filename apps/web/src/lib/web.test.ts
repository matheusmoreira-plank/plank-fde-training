import { describe, expect, test, vi } from "vitest";
import {
  checkUrl,
  extractText,
  type Fetch,
  fetchPage,
  guardedLookup,
  readPage,
  searchWeb,
} from "@/lib/web";

function html(body: string, init: ResponseInit = {}) {
  return new Response(body, {
    ...init,
    headers: { "content-type": "text/html; charset=utf-8", ...init.headers },
  });
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

// Answers each request with the next response, and records the URLs.
function fakeFetch(...responses: Response[]) {
  const urls: string[] = [];
  const fetch = vi.fn<Fetch>(async (url) => {
    urls.push(url.href);
    const next = responses.shift();
    if (!next) throw new Error("No more responses.");
    return next;
  });
  return { fetch, urls };
}

describe("fetchPage", () => {
  test("returns the HTML and the address it was read from, after redirects", async () => {
    const { fetch } = fakeFetch(
      redirect("/suppliers?page=2"),
      html("<title>Suppliers</title><a rel='next' href='?page=3'>Next</a>"),
    );

    const page = await fetchPage("https://example.com/suppliers", { fetch });

    expect(page).toEqual({
      url: "https://example.com/suppliers?page=2",
      type: "text/html; charset=utf-8",
      html: "<title>Suppliers</title><a rel='next' href='?page=3'>Next</a>",
    });
  });

  test("keeps the guards: a private address is refused before any request", async () => {
    const { fetch } = fakeFetch();

    await expect(
      fetchPage("http://192.168.1.10/invoices", { fetch }),
    ).rejects.toThrow("private network");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("checkUrl", () => {
  test("refuses a trailing-dot host and IPv4 written inside IPv6", () => {
    expect(() => checkUrl("http://localhost./")).toThrow(/private network/);
    expect(() => checkUrl("http://[::a00:1]/")).toThrow(/private network/);
  });

  test("lets public hosts through", () => {
    expect(checkUrl("https://example.com./").hostname).toBe("example.com.");
    expect(checkUrl("https://[2606:4700::1111]/").hostname).toBe(
      "[2606:4700::1111]",
    );
  });
});

describe("readPage", () => {
  test.each([
    ["ftp://example.com/file", "Only http and https"],
    ["file:///etc/passwd", "Only http and https"],
    ["javascript:alert(1)", "Only http and https"],
    ["not a url", "isn't a URL"],
    ["http://localhost:3000/admin", "private network"],
    ["http://app.localhost/", "private network"],
    ["http://metadata.google.internal/", "private network"],
    ["http://169.254.169.254/latest/meta-data/", "private network"],
    ["http://10.0.0.1/", "private network"],
    ["http://100.64.0.1/", "private network"],
    ["http://172.16.5.4/", "private network"],
    ["http://192.168.1.1/", "private network"],
    ["http://127.1/", "private network"],
    ["http://2130706433/", "private network"],
    ["http://0.0.0.0/", "private network"],
    ["http://[::1]/", "private network"],
    ["http://[fd00::1]/", "private network"],
    ["http://[::ffff:10.0.0.1]/", "private network"],
    ["http://localhost./", "private network"],
    ["http://app.localhost./", "private network"],
    ["http://metadata.google.internal./", "private network"],
    ["http://[::10.0.0.1]/", "private network"],
    ["http://[64:ff9b::a00:1]/", "private network"],
  ])("refuses %s before any request", async (url, message) => {
    const { fetch } = fakeFetch();
    await expect(readPage(url, { fetch })).rejects.toThrow(message);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("checks every redirect hop, and refuses one to a private address", async () => {
    const { fetch, urls } = fakeFetch(
      redirect("https://example.com/next"),
      redirect("http://169.254.169.254/latest/meta-data/"),
    );

    await expect(
      readPage("https://example.com/start", { fetch }),
    ).rejects.toThrow("169.254.169.254 is on a private network");
    expect(urls).toEqual([
      "https://example.com/start",
      "https://example.com/next",
    ]);
  });

  test("cuts the text to the limit it is given", async () => {
    const { fetch } = fakeFetch(html(`<p>${"a".repeat(50)}</p>`));

    const page = await readPage("https://example.com/", { fetch, limit: 20 });

    expect(page.text).toBe(
      `${"a".repeat(20)}\n[The page goes on; WorkBot reads the first 20 characters.]`,
    );
  });

  test("follows public redirects, relative ones included", async () => {
    const { fetch, urls } = fakeFetch(
      redirect("/policies"),
      html("<title>Policies</title><p>Refunds</p>"),
    );

    const page = await readPage("https://example.com/", { fetch });

    expect(urls).toEqual([
      "https://example.com/",
      "https://example.com/policies",
    ]);
    expect(page).toEqual({
      url: "https://example.com/policies",
      title: "Policies",
      text: "Refunds",
    });
  });

  test("stops after 5 redirects", async () => {
    const { fetch } = fakeFetch(
      ...Array.from({ length: 6 }, (_, hop) =>
        redirect(`https://example.com/${hop + 1}`),
      ),
    );
    await expect(readPage("https://example.com/0", { fetch })).rejects.toThrow(
      "redirected more than 5 times",
    );
  });

  test("reads at most 512 KB of a body", async () => {
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const { fetch } = fakeFetch(
      new Response(body, { headers: { "content-type": "text/plain" } }),
    );

    const page = await readPage("https://example.com/huge.txt", { fetch });

    // The stream never ends, so only the cap stops the reading.
    expect(pulled).toBeLessThanOrEqual(512 * 1024 + chunk.byteLength);
    expect(page.text.startsWith("a".repeat(8_000))).toBe(true);
    expect(page.text).toContain("WorkBot reads the first 8,000 characters");
  });

  test("explains why a request failed, not just that it did", async () => {
    const fetch = vi.fn<Fetch>(async () => {
      throw new TypeError("fetch failed", {
        cause: new Error(
          "localtest.me resolves to 127.0.0.1, a private address.",
        ),
      });
    });
    await expect(readPage("http://localtest.me/", { fetch })).rejects.toThrow(
      "Couldn't read http://localtest.me/: localtest.me resolves to 127.0.0.1, a private address.",
    );
  });

  test("stops a body that trickles past the deadline", async () => {
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        controller.enqueue(new TextEncoder().encode("a"));
      },
    });
    const { fetch } = fakeFetch(
      new Response(body, { headers: { "content-type": "text/plain" } }),
    );

    await expect(
      readPage("https://example.com/slow", { fetch, deadlineMs: 100 }),
    ).rejects.toThrow("took longer than 0.1 seconds");
  });

  test("stops a request that doesn't answer by the deadline", async () => {
    const fetch = vi.fn<Fetch>(
      (_url, init) =>
        new Promise((_, reject) =>
          init.signal.addEventListener("abort", () =>
            reject(
              new DOMException("The operation timed out.", "TimeoutError"),
            ),
          ),
        ),
    );

    await expect(
      readPage("https://example.com/hangs", { fetch, deadlineMs: 50 }),
    ).rejects.toThrow("took longer than 0.05 seconds");
  });

  test("refuses a page that isn't text, and an error status", async () => {
    const image = fakeFetch(
      new Response("PNG", { headers: { "content-type": "image/png" } }),
    );
    await expect(
      readPage("https://example.com/a.png", { fetch: image.fetch }),
    ).rejects.toThrow("isn't a text page (image/png)");

    const missing = fakeFetch(html("Not found", { status: 404 }));
    await expect(
      readPage("https://example.com/gone", { fetch: missing.fetch }),
    ).rejects.toThrow("answered 404");
  });
});

describe("extractText", () => {
  test("cuts the text to a limit, and says so", () => {
    const page = extractText(`<p>${"a".repeat(50)}</p>`, 20);

    expect(page.text).toBe(
      `${"a".repeat(20)}\n[The page goes on; WorkBot reads the first 20 characters.]`,
    );
  });

  test("drops scripts, styles and tags, and keeps blocks on their own lines", () => {
    const page = extractText(`<html><head><title>Refunds &amp; credits</title>
      <style>p { color: red }</style></head>
      <body><script>alert("x")</script><h1>Refunds</h1>
      <p>Agents approve up to <b>$500</b>.</p><ul><li>One</li><li>Two</li></ul>
      <!-- hidden --><p>Caf&eacute; &#8212; &#x2713;</p></body></html>`);

    expect(page.title).toBe("Refunds & credits");
    expect(page.text).toBe(
      "Refunds\nAgents approve up to $500.\nOne\nTwo\nCaf&eacute; — ✓",
    );
  });

  test("caps the title at 200 characters", () => {
    const { title } = extractText(`<title>${"T".repeat(300_000)}</title>`);
    expect(title).toBe("T".repeat(200));
  });

  test("caps the text at 8,000 characters", () => {
    const { text } = extractText(`<p>${"word ".repeat(5_000)}</p>`);
    expect(text.length).toBeLessThan(8_100);
    expect(text).toContain("WorkBot reads the first 8,000 characters");
  });
});

describe("guardedLookup", () => {
  test.each(["localhost", "127.0.0.1", "169.254.169.254"])(
    "refuses a name that resolves to a private address: %s",
    async (hostname) => {
      const error = await new Promise<Error | null>((resolve) =>
        guardedLookup(hostname, {}, (error) => resolve(error)),
      );
      expect(error?.message).toMatch(/resolves to .*, a private address/);
    },
  );
});

describe("searchWeb", () => {
  test("sends the query and the key to Brave, and returns plain snippets", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        web: {
          results: [
            {
              title: "Refund policy",
              url: "https://example.com/refunds",
              description:
                "Agents approve <strong>refunds</strong> up to $500.",
            },
          ],
        },
      }),
    );

    const results = await searchWeb("refund limit", {
      key: "brave-key",
      count: 3,
      fetch,
    });

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe(
      "https://api.search.brave.com/res/v1/web/search?q=refund+limit&count=3",
    );
    expect(init?.headers).toEqual({
      accept: "application/json",
      "x-subscription-token": "brave-key",
    });
    expect(results).toEqual([
      {
        title: "Refund policy",
        url: "https://example.com/refunds",
        snippet: "Agents approve refunds up to $500.",
      },
    ]);
  });

  test("stops when Brave keeps its answer open past the deadline", async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"web": {"results": ['));
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(stalled, {
          headers: { "content-type": "application/json" },
        }),
    );

    await expect(
      searchWeb("refunds", { key: "k", fetch, deadlineMs: 50 }),
    ).rejects.toThrow(
      'Brave Search took longer than 0.05 seconds for "refunds".',
    );
  });

  test("throws Brave's status", async () => {
    const fetch = async () => new Response("", { status: 429 });
    await expect(
      searchWeb("x", {
        key: "k",
        fetch: fetch as unknown as typeof globalThis.fetch,
      }),
    ).rejects.toThrow('Brave Search answered 429 for "x".');
  });
});
