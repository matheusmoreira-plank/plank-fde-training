import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { nextLink, scrape } from "@/lib/scrape";
import type { Fetch } from "@/lib/web";

const BASE = "https://suppliers.example/list";

describe("nextLink", () => {
  test.each([
    [
      '<a href="/list?page=2" rel="next">2</a>',
      "https://suppliers.example/list?page=2",
    ],
    [
      '<head><link rel="next" href="https://suppliers.example/list/2"></head>',
      "https://suppliers.example/list/2",
    ],
    [
      '<a rel="nofollow next" href="page/2">',
      "https://suppliers.example/page/2",
    ],
    // Hacker News: single quotes, and a query alone.
    [
      "<a href='?p=2' class='morelink' rel='next'>More</a>",
      "https://suppliers.example/list?p=2",
    ],
    [
      '<a href="?page=2&amp;sort=name">Next</a>',
      "https://suppliers.example/list?page=2&sort=name",
    ],
    [
      '<a href="/p2"><span>Next</span> page</a>',
      "https://suppliers.example/p2",
    ],
    ['<a href="/p2">More</a>', "https://suppliers.example/p2"],
    ['<a href="/p2">Older posts</a>', "https://suppliers.example/p2"],
    ['<a href="/p2">›</a>', "https://suppliers.example/p2"],
    ['<a href="/p2">&raquo;</a>', "https://suppliers.example/p2"],
    ['<a href="/p2">Next &rsaquo;</a>', "https://suppliers.example/p2"],
    ['<a href="/p2#top">NEXT</a>', "https://suppliers.example/p2"],
  ])("finds %s", (html, expected) => {
    expect(nextLink(html, BASE)).toBe(expected);
  });

  test("ignores links in comments, scripts and templates", () => {
    const html = `<!-- <a href="/old-page" rel="next">Next</a> -->
      <script>document.write('<a href="/js-page" rel="next">Next</a>')</script>
      <template><a href="/later">Next</a></template>
      <a href="/page/2">Next</a>`;

    expect(nextLink(html, BASE)).toBe("https://suppliers.example/page/2");
  });

  test("prefers rel=next to a link that only says next", () => {
    const html =
      '<a href="/ads">Next</a><a href="/list?page=2" rel="next">2</a>';

    expect(nextLink(html, BASE)).toBe("https://suppliers.example/list?page=2");
  });

  test.each([
    ['<a href="/p1">Previous</a><a href="/about">About us</a>'],
    ['<a href="#">Next</a>'],
    ['<a href="javascript:load(2)">Next</a>'],
    ['<a href="/next-day-delivery">Next-day delivery</a>'],
    ["<p>No links at all</p>"],
  ])("finds none in %s", (html) => {
    expect(nextLink(html, BASE)).toBeNull();
  });
});

const Supplier = z.object({
  name: z.string(),
  hours: z.string().nullable(),
});
type Supplier = z.infer<typeof Supplier>;

// Serves each address its page, and a 404 for any other. A page can be a
// Response of its own, such as a redirect or a text/plain page.
function site(pages: Record<string, string | (() => Response)>) {
  return vi.fn<Fetch>(async (url) => {
    const page = pages[url.href];
    if (page === undefined) return new Response("Not found", { status: 404 });
    return typeof page === "string"
      ? new Response(page, { headers: { "content-type": "text/html" } })
      : page();
  });
}

// A model that reads the address on the prompt's first line and answers with
// that page's records, so each page gets its own.
function scripted(answers: Record<string, unknown[]>) {
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const message = prompt.findLast((entry) => entry.role === "user");
      const text = (message?.content ?? [])
        .map((part) =>
          typeof part === "object" && part.type === "text" ? part.text : "",
        )
        .join("");
      prompts.push(text);
      const address = /^Address: (\S+)/.exec(text)?.[1] ?? "";
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ items: answers[address] ?? [] }),
          },
        ],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 100,
            noCache: 100,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 20, text: 20, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
  return { model, prompts };
}

const page = (body: string) =>
  `<html><title>Suppliers</title><body>${body}</body></html>`;

const LISTING = {
  "https://suppliers.example/list": page(
    '<p>Acme Freight, Mon-Fri 8-6</p><a href="/list?page=2" rel="next">Next</a>',
  ),
  "https://suppliers.example/list?page=2": page(
    '<p>Brava Print</p><a href="/list?page=3">Next</a>',
  ),
  "https://suppliers.example/list?page=3": page("<p>Cora Cleaning, 24/7</p>"),
};

const RECORDS: Record<string, Supplier[]> = {
  "https://suppliers.example/list": [
    { name: "Acme Freight", hours: "Mon-Fri 8-6" },
  ],
  "https://suppliers.example/list?page=2": [
    { name: "Brava Print", hours: null },
  ],
  "https://suppliers.example/list?page=3": [
    { name: "Cora Cleaning", hours: "24/7" },
  ],
};

describe("scrape", () => {
  test("reads each page's records and follows the next link", async () => {
    const fetch = site(LISTING);
    const { model, prompts } = scripted(RECORDS);

    const result = await scrape(BASE, Supplier, model, {
      pages: 5,
      pause: 0,
      fetch,
    });

    expect(result.items).toEqual([
      { name: "Acme Freight", hours: "Mon-Fri 8-6" },
      { name: "Brava Print", hours: null },
      { name: "Cora Cleaning", hours: "24/7" },
    ]);
    expect(result.pages).toEqual([
      { url: "https://suppliers.example/list", items: 1 },
      { url: "https://suppliers.example/list?page=2", items: 1 },
      { url: "https://suppliers.example/list?page=3", items: 1 },
    ]);
    expect(result.usage).toEqual({ inputTokens: 300, outputTokens: 60 });
    // The model reads text, not HTML.
    expect(prompts[0]).toBe(
      "Address: https://suppliers.example/list\nTitle: Suppliers\n\nAcme Freight, Mon-Fri 8-6\nNext",
    );
  });

  test("gives the model the page's description, which a page drawn by JavaScript may state alone", async () => {
    const fetch = site({
      [BASE]: `<html><head><title>Urpilot</title>
        <meta name="description" content="Fast &amp; reliable deliveries"></head>
        <body><div id="root"></div></body></html>`,
    });
    const { model, prompts } = scripted({});

    await scrape(BASE, Supplier, model, { fetch });

    expect(prompts[0]).toBe(
      "Address: https://suppliers.example/list\nTitle: Urpilot\nDescription: Fast & reliable deliveries\n\n",
    );
  });

  test("skips an empty description for the next one, and states none when all are empty", async () => {
    const { model, prompts } = scripted({});
    await scrape(BASE, Supplier, model, {
      fetch: site({
        [BASE]: `<html><head><title>Urpilot</title>
        <meta name="description" content="  ">
        <meta property="og:description" content="Shared text"></head>
        <body></body></html>`,
      }),
    });
    expect(prompts[0]).toBe(
      "Address: https://suppliers.example/list\nTitle: Urpilot\nDescription: Shared text\n\n",
    );

    const empty = scripted({});
    await scrape(BASE, Supplier, empty.model, {
      fetch: site({
        [BASE]: `<html><head><title>Urpilot</title>
        <meta name="description" content="">
        <meta property="og:description" content=""></head><body></body></html>`,
      }),
    });
    expect(empty.prompts[0]).toBe(
      "Address: https://suppliers.example/list\nTitle: Urpilot\n\n",
    );
  });

  test("stops at the page limit", async () => {
    const fetch = site(LISTING);
    const { model } = scripted(RECORDS);

    const result = await scrape(BASE, Supplier, model, {
      pages: 2,
      pause: 0,
      fetch,
    });

    expect(result.items.map((supplier) => supplier.name)).toEqual([
      "Acme Freight",
      "Brava Print",
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("reads one page by default", async () => {
    const fetch = site(LISTING);

    const result = await scrape(BASE, Supplier, scripted(RECORDS).model, {
      fetch,
    });

    expect(result.pages).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("doesn't read a page twice when a next link points back", async () => {
    const fetch = site({
      "https://suppliers.example/a": page('<a href="/b" rel="next">Next</a>'),
      "https://suppliers.example/b": page('<a href="/a" rel="next">Next</a>'),
    });

    const result = await scrape(
      "https://suppliers.example/a",
      Supplier,
      scripted({}).model,
      { pages: 10, pause: 0, fetch },
    );

    expect(result.pages.map((entry) => entry.url)).toEqual([
      "https://suppliers.example/a",
      "https://suppliers.example/b",
    ]);
  });

  test("stops when a next link redirects to a page already read", async () => {
    const fetch = site({
      "https://suppliers.example/a": page('<a href="/b" rel="next">Next</a>'),
      "https://suppliers.example/b": () =>
        new Response(null, { status: 302, headers: { location: "/a" } }),
    });
    const { model, prompts } = scripted({
      "https://suppliers.example/a": [{ name: "Acme Freight", hours: null }],
    });

    const result = await scrape(
      "https://suppliers.example/a",
      Supplier,
      model,
      {
        pages: 5,
        pause: 0,
        fetch,
      },
    );

    expect(result.items).toEqual([{ name: "Acme Freight", hours: null }]);
    expect(prompts).toHaveLength(1);
  });

  test("reads a text/plain page as text, without looking for links", async () => {
    const fetch = site({
      [BASE]: () =>
        new Response(
          'Acme Freight\nSales <sales@acme.example>\n<a href="/p2" rel="next">Next</a>',
          { headers: { "content-type": "text/plain" } },
        ),
    });
    const { model, prompts } = scripted({});

    const result = await scrape(BASE, Supplier, model, {
      pages: 3,
      pause: 0,
      fetch,
    });

    expect(prompts[0]).toContain("Sales <sales@acme.example>");
    expect(result.pages).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("gives an empty list for a page with no records", async () => {
    const fetch = site({ [BASE]: page("<p>We are hiring drivers.</p>") });

    const result = await scrape(BASE, Supplier, scripted({}).model, { fetch });

    expect(result.items).toEqual([]);
    expect(result.pages).toEqual([{ url: BASE, items: 0 }]);
  });

  test("cuts each page's text to the limit", async () => {
    const fetch = site({ [BASE]: page(`<p>${"x".repeat(500)}</p>`) });
    const { model, prompts } = scripted({});

    await scrape(BASE, Supplier, model, { limit: 100, fetch });

    expect(prompts[0]).toContain(
      `${"x".repeat(100)}\n[The page goes on; WorkBot reads the first 100 characters.]`,
    );
  });

  test("checks the records against the schema", async () => {
    const fetch = site({ [BASE]: page("<p>Acme</p>") });
    const { model } = scripted({ [BASE]: [{ name: 42 }] });

    await expect(scrape(BASE, Supplier, model, { fetch })).rejects.toThrow();
  });

  test("a page that isn't there is an error, with its status", async () => {
    const fetch = site({});

    await expect(
      scrape("https://suppliers.example/gone", Supplier, scripted({}).model, {
        fetch,
      }),
    ).rejects.toThrow("https://suppliers.example/gone answered 404.");
  });
});
