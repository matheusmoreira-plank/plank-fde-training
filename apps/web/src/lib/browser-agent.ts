import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { chromium, type Page } from "playwright-core";
import { checkUrl, isBlockedAddress } from "@/lib/web";

// A browser for an agent that works a system through its screen, such as a
// vendor's invoice portal with no API. During development it is the Chrome
// installed on this machine, driven by Playwright; in production a service
// such as Browserbase runs headless browsers for agents.
//
// Pages are untrusted. Text on a page can tell the model to open an address
// on this machine or on the private network, and the next screenshot would
// show the model what is there. So every request the browser makes, from a
// goto, a click, a redirect, an embedded image, a script or a popup, passes
// bounds(start) or is blocked.

// The model reads coordinates off the screenshot, so the size never changes.
export const VIEWPORT = { width: 1024, height: 768 } as const;

export const KEYS = ["Enter", "Escape", "Tab"] as const;
export type Key = (typeof KEYS)[number];

export interface Browser {
  goto(url: string): Promise<void>;
  screenshot(): Promise<Uint8Array>;
  click(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  press(key: Key): Promise<void>;
  scroll(direction: "up" | "down"): Promise<void>;
  wait(seconds: number): Promise<void>;
  url(): string;
  close(): Promise<void>;
}

export type Resolve = (hostname: string) => Promise<string[]>;

const resolveAll: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

// The addresses the browser may load: the start site (its origin, or the
// start file itself), and any public address, by the rule readPage uses.
// Pages the browser draws itself, such as about:blank and data: URLs, reach
// nothing, so they pass. Each host is resolved once. Chrome resolves the
// name again when it connects, so a name that answers with a public address
// here and a private one a moment later could slip through. That is one
// reason to run a browser agent in a sandbox, away from production systems.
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

// After a click or a key, a page may start to navigate; this waits a moment
// for that, then for the page to load, but never long.
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
}

// Chrome, headless at 1024 by 768, kept to bounds(start). The route sits on
// the context, not the page, so it covers popups too, and service workers
// are blocked, since a request a service worker answers skips the route.
// Dialogs are dismissed as they appear, since one would block every later
// action. When a page opens a popup, the agent works in the popup.
export async function chromeBrowser(
  start: string,
  options: { headless?: boolean; resolve?: Resolve } = {},
): Promise<Browser> {
  const allowed = bounds(start, options.resolve);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: options.headless ?? true,
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  await context.route("**/*", async (route) => {
    if (await allowed(route.request().url())) await route.continue();
    else await route.abort("blockedbyclient");
  });
  await context.routeWebSocket(/.*/, async (socket) => {
    if (await allowed(socket.url())) socket.connectToServer();
    else await socket.close({ code: 1008, reason: "Outside the bounds" });
  });
  const watch = (opened: Page) =>
    opened.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  let page = await context.newPage();
  watch(page);
  context.on("page", (opened) => {
    watch(opened);
    page = opened;
  });

  return {
    async goto(url) {
      try {
        await page.goto(url, { waitUntil: "load", timeout: 15_000 });
      } catch (error) {
        // A blocked or failed load goes on to commit Chrome's error page,
        // which would cut short the next goto, so it settles first.
        await settle(page);
        throw error;
      }
    },
    async screenshot() {
      return new Uint8Array(await page.screenshot({ type: "png" }));
    },
    async click(x, y) {
      await page.mouse.click(x, y);
      await settle(page);
    },
    async type(text) {
      await page.keyboard.type(text);
    },
    async press(key) {
      await page.keyboard.press(key);
      await settle(page);
    },
    async scroll(direction) {
      const distance = Math.round(VIEWPORT.height * 0.8);
      await page.mouse.wheel(0, direction === "down" ? distance : -distance);
      await page.waitForTimeout(300);
    },
    async wait(seconds) {
      await page.waitForTimeout(seconds * 1_000);
    },
    url() {
      return page.url();
    },
    async close() {
      await browser.close();
    },
  };
}
