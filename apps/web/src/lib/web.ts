import { lookup, type LookupAddress, type LookupOptions } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, ProxyAgent, fetch as undiciFetch } from "undici";
import { z } from "zod";
import { config } from "@/lib/config";

// What the model reads from the web: one page as text, or a list of search
// results. A URL comes from the model, so the page reader refuses anything
// that could reach WorkBot's own network: private, shared and link-local
// addresses (169.254.0.0/16 is where cloud metadata services answer),
// localhost and .internal names, and every scheme but http and https.

const MAX_BYTES = 512 * 1024;
const MAX_CHARACTERS = 8_000;
const MAX_TITLE = 200;
const MAX_REDIRECTS = 5;
// One deadline covers every redirect and the whole body, so a server that
// trickles bytes can't hold a tool call open.
const DEADLINE_MS = 15_000;

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // shared address space (carrier-grade NAT)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved and broadcast
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96], // unspecified, loopback and IPv4-compatible (::a00:1)
  ["64:ff9b::", 96], // NAT64, which embeds an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family !== 6) return true;
  // An IPv4 address written as IPv6, such as ::ffff:10.0.0.1.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return mapped
    ? blocked.check(mapped[1], "ipv4")
    : blocked.check(address, "ipv6");
}

// Refuses a URL before any request: the scheme, the host's name, and a host
// written as an IP address.
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${raw}" isn't a URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `Only http and https pages can be read, not ${url.protocol}`,
    );
  }
  // A trailing dot names the same host, so "localhost." is localhost.
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    (isIP(host) !== 0 && isBlockedAddress(host))
  ) {
    throw new Error(
      `${url.hostname} is on a private network, so it can't be read.`,
    );
  }
  return url;
}

// A name can still resolve to a private address, so the connection checks
// every address the name resolves to, at the moment it connects. Checking
// before the request instead would let DNS answer differently a moment later.
export function guardedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
): void {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const refused = addresses.find((entry) => isBlockedAddress(entry.address));
    if (refused) {
      return callback(
        new Error(
          `${hostname} resolves to ${refused.address}, a private address.`,
        ),
        [],
      );
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

const guardedAgent = new Agent({ connect: { lookup: guardedLookup } });

// With an egress proxy (Day 36), the proxy resolves the name and connects,
// so each address is checked here first, as guardedLookup would at the
// connection, and the proxy's allowlist decides the rest.
// A plain HTTP page is forwarded by its full address, as the proxy
// tunnels port 443 alone; HTTPS still tunnels.
const egress = config.egressProxy
  ? new ProxyAgent({ uri: config.egressProxy, proxyTunnel: false })
  : undefined;

function checkPublic(hostname: string): Promise<void> {
  return new Promise((resolve, reject) =>
    guardedLookup(hostname, { all: true }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
}

export type Fetch = (
  url: URL,
  init: {
    redirect: "manual";
    headers: Record<string, string>;
    signal: AbortSignal;
  },
) => Promise<Response>;

const guardedFetch: Fetch = async (url, init) => {
  if (egress) await checkPublic(url.hostname.replace(/^\[|\]$/g, ""));
  return undiciFetch(url, {
    ...init,
    dispatcher: egress ?? guardedAgent,
  }) as unknown as Promise<Response>;
};

export type Page = { url: string; title: string; text: string };

// A page as it was read: the address it was finally read from, after any
// redirects, its content type, and its body, which is HTML except on a
// text/plain page.
export type FetchedPage = { url: string; type: string; html: string };

type FetchOptions = { fetch?: Fetch; deadlineMs?: number };

// Fetches a page. Redirects are followed by hand, so every hop is checked, at
// most 512 KB of the body is read, and the whole read stops at a deadline.
export async function fetchPage(
  raw: string,
  options: FetchOptions = {},
): Promise<FetchedPage> {
  const send = options.fetch ?? guardedFetch;
  const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  const signal = AbortSignal.timeout(deadlineMs);
  const late = () =>
    new Error(
      `Reading ${raw} took longer than ${deadlineMs / 1000} seconds, so WorkBot stopped.`,
    );
  let url = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    const response = await send(url, {
      redirect: "manual",
      headers: { "user-agent": "WorkBot/1.0 (+https://joinplank.com)" },
      signal,
    }).catch((error: unknown) => {
      if (signal.aborted) throw late();
      // fetch reports "fetch failed" and keeps the reason, such as a refused
      // address, in its cause.
      const cause = error instanceof Error ? error.cause : undefined;
      throw new Error(
        `Couldn't read ${url.href}: ${cause instanceof Error ? cause.message : String(error)}`,
      );
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) {
        throw new Error(`${raw} redirected more than ${MAX_REDIRECTS} times.`);
      }
      url = checkUrl(new URL(location, url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${url.href} answered ${response.status}.`);
    }
    const type = response.headers.get("content-type") ?? "";
    if (!/^text\/(html|plain)|^application\/xhtml\+xml/i.test(type)) {
      await response.body?.cancel();
      throw new Error(
        `${url.href} isn't a text page (${type || "no content type"}).`,
      );
    }
    const html = await readCapped(response, MAX_BYTES, signal, late);
    return { url: url.href, type, html };
  }
}

export function isPlainText(page: FetchedPage): boolean {
  return /^text\/plain/i.test(page.type);
}

// A fetched page's title and text, cut to `limit` characters. A text/plain
// page is already text, so nothing in it is read as a tag.
export function pageText(
  page: FetchedPage,
  limit = MAX_CHARACTERS,
): { title: string; text: string } {
  return isPlainText(page)
    ? { title: "", text: cap(page.html.replace(/\s+\n/g, "\n").trim(), limit) }
    : extractText(page.html, limit);
}

// Fetches a page and returns its text, up to `limit` characters (8,000 by
// default).
export async function readPage(
  raw: string,
  options: FetchOptions & { limit?: number } = {},
): Promise<Page> {
  const page = await fetchPage(raw, options);
  return { url: page.url, ...pageText(page, options.limit) };
}

async function readCapped(
  response: Response,
  limit: number,
  signal: AbortSignal,
  late: () => Error,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await beforeDeadline(reader.read(), signal, late);
      if (done) break;
      chunks.push(value.subarray(0, limit - size));
      size += Math.min(value.byteLength, limit - size);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

// A pending read doesn't see an abort signal by itself, so it races the
// deadline, and loses with the deadline's error.
function beforeDeadline<T>(
  pending: Promise<T>,
  signal: AbortSignal,
  late: () => Error,
): Promise<T> {
  if (signal.aborted) return Promise.reject(late());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(late());
    signal.addEventListener("abort", abort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(signal.aborted ? late() : error);
      },
    );
  });
}

function cap(text: string, limit = MAX_CHARACTERS): string {
  return text.length > limit
    ? `${text.slice(0, limit)}\n[The page goes on; WorkBot reads the first ${limit.toLocaleString("en-US")} characters.]`
    : text;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  // Dashes and arrows, as in "Mon&ndash;Fri" and a "Next &raquo;" link.
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  lsaquo: "‹",
  rsaquo: "›",
  larr: "←",
  rarr: "→",
};

export function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[\da-f]+|#\d+|[a-z]+);/gi,
    (entity, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1].toLowerCase() === "x"
            ? parseInt(name.slice(2), 16)
            : Number(name.slice(1));
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : entity;
      }
      return ENTITIES[name.toLowerCase()] ?? entity;
    },
  );
}

const BLOCKS =
  "address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|td|th|tr|ul";

// Drops scripts, styles and tags, but keeps block boundaries as line breaks,
// so a list reads as a list. The text is cut to `limit` characters.
export function extractText(
  html: string,
  limit = MAX_CHARACTERS,
): { title: string; text: string } {
  const title = decodeEntities(
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "",
  )
    .replace(/\s+/g, " ")
    .trim()
    // A page can put anything in its title, so it gets a cap too.
    .slice(0, MAX_TITLE);
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(
        /<(script|style|noscript|template|svg|head|title)\b[\s\S]*?<\/\1\s*>/gi,
        " ",
      )
      .replace(new RegExp(`<\\/?(${BLOCKS})\\b[^>]*>`, "gi"), "\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n+/g, "\n")
    .trim();
  return { title, text: cap(text, limit) };
}

const braveAnswer = z.object({
  web: z
    .object({
      results: z.array(
        z.object({
          title: z.string(),
          url: z.string(),
          description: z.string().default(""),
        }),
      ),
    })
    .optional(),
});

export type SearchResult = { title: string; url: string; snippet: string };

// Searches the web with Brave Search. Its snippets mark matches with <strong>,
// which is dropped.
export async function searchWeb(
  query: string,
  options: {
    key: string;
    count?: number;
    fetch?: typeof fetch;
    deadlineMs?: number;
  },
): Promise<SearchResult[]> {
  const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  const signal = AbortSignal.timeout(deadlineMs);
  const late = () =>
    new Error(
      `Brave Search took longer than ${deadlineMs / 1000} seconds for "${query}".`,
    );
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(options.count ?? 5));
  const response = await beforeDeadline(
    (options.fetch ?? fetch)(url, {
      headers: {
        accept: "application/json",
        "x-subscription-token": options.key,
      },
      signal,
    }),
    signal,
    late,
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Brave Search answered ${response.status} for "${query}".`);
  }
  const answer = braveAnswer.parse(
    await beforeDeadline(response.json(), signal, late),
  );
  return (answer.web?.results ?? []).map((result) => ({
    title: result.title,
    url: result.url,
    snippet: decodeEntities(result.description.replace(/<[^>]*>/g, "")),
  }));
}
