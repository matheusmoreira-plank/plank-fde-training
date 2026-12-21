import {
  type BrowserContext,
  chromium,
  type Page,
  type Browser as PlaywrightBrowser,
} from "playwright-core";
import { boundary, bounds, type Resolve } from "@/lib/browser-bounds";

// A browser for an agent that works a system through its screen, such as a
// vendor's invoice portal with no API. During development it is the Chrome
// installed on this machine, driven by Playwright; in production a service
// such as Browserbase runs headless browsers for agents. Wherever it runs,
// it is kept to bounds(start) (src/lib/browser-bounds.ts), and it belongs in
// a sandbox, away from production systems.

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

// Waits run on Node's clock, not a page's, since the page may close while
// they run, as a popup does.
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

// After a click or a key, a page may start to navigate; this waits a moment
// for that, then for the page to load, but never long.
async function settle(page: Page): Promise<void> {
  await pause(300);
  await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
}

// Chrome, headless at 1024 by 768, kept to bounds(start) twice: a route on
// the context checks each request as it starts, file: URLs included, and all
// traffic goes through boundary(start), which checks every connection, a
// redirect's next hop included. The route sits on the context, not the
// page, so it covers popups, and service workers are blocked, since a
// request a service worker answers skips the route. WebRTC may not send UDP
// around the proxy. Dialogs are dismissed as they appear, since one would
// block every later action. The agent works in the newest open page: a
// popup when one opens, and the page under it when the popup closes.
export async function chromeBrowser(
  start: string,
  options: { headless?: boolean; resolve?: Resolve } = {},
): Promise<Browser> {
  const allowed = bounds(start, options.resolve);
  const proxy = await boundary(start, { resolve: options.resolve });
  let browser: PlaywrightBrowser | undefined;
  let context: BrowserContext;
  try {
    browser = await chromium.launch({
      channel: "chrome",
      headless: options.headless ?? true,
      proxy: { server: proxy.server },
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    });
    context = await browser.newContext({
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
  } catch (error) {
    await browser?.close();
    await proxy.close();
    throw error;
  }
  const watch = (opened: Page) =>
    opened.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  let page = await context.newPage();
  watch(page);
  context.on("page", (opened) => {
    watch(opened);
    page = opened;
  });
  // The page to act on: the newest one still open, or a blank one.
  const current = async (): Promise<Page> => {
    if (page.isClosed()) {
      page = context.pages().at(-1) ?? (await context.newPage());
    }
    return page;
  };

  return {
    async goto(url) {
      const target = await current();
      try {
        await target.goto(url, { waitUntil: "load", timeout: 15_000 });
      } catch (error) {
        // A blocked or failed load goes on to commit Chrome's error page,
        // which would cut short the next goto, so it settles first.
        await settle(target);
        throw error;
      }
    },
    async screenshot() {
      return new Uint8Array(
        await (await current()).screenshot({ type: "png" }),
      );
    },
    async click(x, y) {
      const target = await current();
      await target.mouse.click(x, y);
      await settle(target);
    },
    async type(text) {
      await (await current()).keyboard.type(text);
    },
    async press(key) {
      const target = await current();
      await target.keyboard.press(key);
      await settle(target);
    },
    async scroll(direction) {
      const target = await current();
      const distance = Math.round(VIEWPORT.height * 0.8);
      await target.mouse.wheel(0, direction === "down" ? distance : -distance);
      await pause(300);
    },
    async wait(seconds) {
      await pause(seconds * 1_000);
    },
    url() {
      const open = page.isClosed() ? context.pages().at(-1) : page;
      return open?.url() ?? "about:blank";
    },
    async close() {
      await browser?.close();
      await proxy.close();
    },
  };
}
