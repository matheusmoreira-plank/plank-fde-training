import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  type Browser,
  type BrowseResult,
  browse,
  chromeBrowser,
} from "@/lib/browser-agent";
import type { Usage } from "@/lib/providers";
import { tool, type Tool } from "@/lib/tool";
import { checkUrl, type Fetch, readPage } from "@/lib/web";

// browse_site, the web specialist's way into a page that has to be worked
// rather than read, such as a search form or a portal: a browser agent
// (src/lib/browser-agent.ts) on the page, for a few steps. A run can fail
// because Chrome doesn't start, a page hangs or the agent gives up, and the
// specialist should still get an answer. So a run that throws is tried once
// more, since a browser that failed to start or a page that timed out can
// work the second time. A run that ends any other way than done won't do
// better on a retry, so the page's text stands in for it.

// Opens a browser for one attempt.
export type Launch = () => Promise<Browser>;

// The model chose the address, so the default browser reaches public
// addresses only: started on about:blank, nothing is its home site.
const publicBrowser: Launch = () => chromeBrowser("about:blank");

const MAX_STEPS = 8;
// The fallback's text, kept short, since it is the specialist's to read.
const FALLBACK_CHARACTERS = 6_000;

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // Playwright's errors go on with a call log, which says nothing new.
  return text.split("\n")[0];
}

type Outcome = BrowseResult | { outcome: "failed"; text: string };

export function browseSite(options: {
  model: LanguageModel;
  launch?: Launch;
  // For the fallback's readPage, as in its tests.
  fetch?: Fetch;
  // Each of the browser agent's model calls, as it is made.
  spend?(usage: Usage, model: string): void;
  // Ends a run still going, as when the specialist's time is up.
  signal?: AbortSignal;
}): Tool {
  const launch = options.launch ?? publicBrowser;
  return tool({
    name: "browse_site",
    access: "viewer",
    description:
      "Opens a web page in a browser and works it as a person would, clicking, typing and scrolling, for a task such as looking a figure up in a search form, then reports what it found. Call it for a page whose answer read_url can't get from the text, such as a form or a portal. It reaches public addresses only, and only reads: a form that sends data is blocked. When it can't finish, it returns the page's text instead.",
    input: z.object({
      url: z.string().describe("The page's http or https address"),
      task: z
        .string()
        .min(1)
        .max(500)
        .describe("What to do and find on the page, in a sentence"),
    }),
    async run({ url, task }) {
      checkUrl(url);
      const once = async (): Promise<Outcome> => {
        options.signal?.throwIfAborted();
        const browser = await launch();
        // browse sees the signal only between steps, and a stalled page can
        // keep it from getting there. So the signal closes the browser
        // itself, which ends whatever browse is waiting on.
        let closing: Promise<void> | undefined;
        const close = () => (closing ??= browser.close());
        const stop = () => void close().catch(() => {});
        options.signal?.addEventListener("abort", stop, { once: true });
        try {
          // A signal that fired during the launch fired before the listener.
          options.signal?.throwIfAborted();
          return await browse(task, url, options.model, browser, {
            maxSteps: MAX_STEPS,
            on: { spend: options.spend },
            signal: options.signal,
          });
        } finally {
          options.signal?.removeEventListener("abort", stop);
          await close();
        }
      };
      // The second catch turns an error on the retry into a value, so one
      // if decides between the result and the fallback.
      const result = await once()
        .catch(once)
        .catch((error: unknown): Outcome => ({
          outcome: "failed",
          text: message(error),
        }));
      if (result.outcome === "done") return result.text;

      options.signal?.throwIfAborted();
      const why = `${result.outcome}: ${result.text}`;
      try {
        const page = await readPage(url, {
          fetch: options.fetch,
          limit: FALLBACK_CHARACTERS,
        });
        const heading = page.title ? `# ${page.title}\n` : "";
        return `The browser could not finish (${why}). The page's text instead:\n\n${heading}${page.url}\n\n${page.text}`;
      } catch (error) {
        throw new Error(
          `The browser could not finish (${why}), and the page's text couldn't be read either: ${message(error)}`,
        );
      }
    },
  });
}
