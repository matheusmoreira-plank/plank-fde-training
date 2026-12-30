import type { Browser, LaunchOptions } from "playwright-core";
import { config } from "@/lib/config";

// The browser that renders the evals' and measurements' own documents
// (Day 34): the machine's Chrome, or, with BROWSER_URL set, a Playwright
// browser server, as a container or a function has no Chrome of its own.
// The browsing agent never uses the remote one: its network boundary is a
// proxy in this process, which a remote browser can't reach
// (src/lib/browser-agent.ts). The server and playwright-core must
// share a major and minor version, so its image is pinned to
// package.json's (compose.yaml). Playwright loads only when a browser
// opens, so a page that may open one doesn't depend on it.
export async function openBrowser(
  options: LaunchOptions = {},
): Promise<{ browser: Browser; remote: boolean }> {
  const { chromium } = await import("playwright-core");
  if (config.browserUrl) {
    return { browser: await chromium.connect(config.browserUrl), remote: true };
  }
  return {
    browser: await chromium.launch({
      channel: "chrome",
      headless: true,
      ...options,
    }),
    remote: false,
  };
}
