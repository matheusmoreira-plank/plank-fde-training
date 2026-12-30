import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { browseSite } from "@/lib/browse-site";
import type { Action, Browser } from "@/lib/browser-agent";
import type { Fetch } from "@/lib/web";

const URL = "https://portal.example.com/invoices";
const TASK = "Find the payment status of invoice INV-4411.";

// A browser that records what it was asked to do, and throws from its
// screenshot once it has taken `screenshots` of them, as a browser that
// crashes midway does.
function fakeBrowser(calls: string[], screenshots = Infinity): Browser {
  let address = "about:blank";
  let taken = 0;
  return {
    goto: async (url) => {
      calls.push(`goto ${url}`);
      address = url;
    },
    screenshot: async () => {
      if (taken++ >= screenshots) throw new Error("Target page crashed");
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    },
    click: async (x, y) => {
      calls.push(`click ${x},${y}`);
    },
    type: async (text) => {
      calls.push(`type ${text}`);
    },
    press: async (key) => {
      calls.push(`press ${key}`);
    },
    scroll: async (direction) => {
      calls.push(`scroll ${direction}`);
    },
    wait: async (seconds) => {
      calls.push(`wait ${seconds}`);
    },
    url: () => address,
    close: async () => {
      calls.push("close");
    },
  };
}

// A model that answers each step with the next action in its script, or
// with a text that is not an action.
function scripted(actions: (Action | string)[]) {
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: actions.map((action) => ({
      content: [
        {
          type: "text",
          text:
            typeof action === "string"
              ? action
              : JSON.stringify({ next: action }),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 1_200,
          noCache: 1_200,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 40, text: 40, reasoning: undefined },
      },
      warnings: [],
    })),
  });
}

// Answers every request with the portal's page.
const portalPage: Fetch = async () =>
  new Response(
    "<title>Invoice status</title><p>Enter an invoice number to see whether it has been paid.</p>",
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );

describe("browse_site", () => {
  test("returns the page's text in place of a run the agent gave up", async () => {
    const calls: string[] = [];
    const launch = vi.fn(async () => fakeBrowser(calls));
    const tool = browseSite({
      model: scripted([
        {
          action: "give_up",
          reason: "The portal asks for a login.",
          why: "There is no way past the login.",
        },
      ]),
      launch,
      fetch: portalPage,
    });

    const result = await tool.run({ url: URL, task: TASK });

    expect(result).toBe(
      `The browser could not finish (gave_up: The portal asks for a login.). The page's text instead:\n\n# Invoice status\n${URL}\n\nEnter an invoice number to see whether it has been paid.`,
    );
    expect(calls).toEqual([`goto ${URL}`, "close"]);
    // Giving up is no reason to try again.
    expect(launch).toHaveBeenCalledTimes(1);
  });

  test("launches the browser again when it throws midway, and bills both attempts", async () => {
    const calls: string[] = [];
    const launch = vi
      .fn()
      .mockImplementationOnce(async () => fakeBrowser(calls, 1))
      .mockImplementationOnce(async () => fakeBrowser(calls));
    const spend = vi.fn();
    const tool = browseSite({
      model: scripted([
        { action: "click", x: 330, y: 214, why: "Focus the field." },
        {
          action: "done",
          result: "Paid on 2026-09-10 by ACH, reference FS-88213",
          why: "The status is on the page.",
        },
      ]),
      launch,
      fetch: portalPage,
      spend,
    });

    const result = await tool.run({ url: URL, task: TASK });

    expect(result).toBe("Paid on 2026-09-10 by ACH, reference FS-88213");
    expect(launch).toHaveBeenCalledTimes(2);
    // The first browser was closed after it crashed.
    expect(calls).toEqual([
      `goto ${URL}`,
      "click 330,214",
      "close",
      `goto ${URL}`,
      "close",
    ]);
    expect(spend.mock.calls).toEqual([
      [{ inputTokens: 1_200, outputTokens: 40 }, "claude-haiku-5-5"],
      [{ inputTokens: 1_200, outputTokens: 40 }, "claude-haiku-5-5"],
    ]);
  });

  test("bills a call whose answer isn't an action, then tries again", async () => {
    const calls: string[] = [];
    const launch = vi.fn(async () => fakeBrowser(calls));
    const spend = vi.fn();
    const tool = browseSite({
      model: scripted([
        '{"next": {"action": "click", "x": 330',
        {
          action: "done",
          result: "Paid on 2026-09-10 by ACH, reference FS-88213",
          why: "The status is on the page.",
        },
      ]),
      launch,
      fetch: portalPage,
      spend,
    });

    const result = await tool.run({ url: URL, task: TASK });

    expect(result).toBe("Paid on 2026-09-10 by ACH, reference FS-88213");
    expect(launch).toHaveBeenCalledTimes(2);
    expect(spend).toHaveBeenCalledTimes(2);
  });

  test("fails with both reasons when neither the browser nor the page can be read", async () => {
    const launch = vi.fn(async (): Promise<Browser> => {
      throw new Error("Chromium distribution 'chrome' is not found\nRun …");
    });
    const tool = browseSite({
      model: scripted([]),
      launch,
      fetch: async () => new Response("", { status: 404 }),
    });

    await expect(tool.run({ url: URL, task: TASK })).rejects.toThrow(
      `The browser could not finish (failed: Chromium distribution 'chrome' is not found), and the page's text couldn't be read either: ${URL} answered 404.`,
    );
    expect(launch).toHaveBeenCalledTimes(2);
  });

  test("closes a browser stalled on a page when its signal fires", async () => {
    const calls: string[] = [];
    // A screenshot that waits until the browser closes, as on a page that
    // never finishes drawing.
    let closed: (error: Error) => void = () => {};
    const stalled: Browser = {
      ...fakeBrowser(calls),
      screenshot: () =>
        new Promise((_, fail) => {
          closed = fail;
        }),
      close: async () => {
        calls.push("close");
        closed(new Error("Target page, context or browser has been closed"));
      },
    };
    const launch = vi.fn(async () => stalled);
    const stop = new AbortController();
    const tool = browseSite({
      model: scripted([]),
      launch,
      fetch: portalPage,
      signal: stop.signal,
    });

    const run = tool.run({ url: URL, task: TASK });
    setTimeout(
      () => stop.abort(new Error("The web specialist's run has ended.")),
      50,
    );

    await expect(run).rejects.toThrow("The web specialist's run has ended.");
    // Closed once, by the signal, and neither retried nor read as text.
    expect(calls).toEqual([`goto ${URL}`, "close"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  test("closes a browser whose signal fired while it launched, before it opens the page", async () => {
    const calls: string[] = [];
    const stop = new AbortController();
    const launch = vi.fn(async () => {
      stop.abort(new Error("The web specialist's run has ended."));
      return fakeBrowser(calls);
    });
    const tool = browseSite({
      model: scripted([]),
      launch,
      fetch: portalPage,
      signal: stop.signal,
    });

    await expect(tool.run({ url: URL, task: TASK })).rejects.toThrow(
      "The web specialist's run has ended.",
    );
    expect(calls).toEqual(["close"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  test("loads where Playwright can't, and falls back to the page's text there", async () => {
    // A server where Playwright's files are missing, as on Vercel.
    vi.resetModules();
    vi.doMock("playwright-core", () => {
      throw new Error("Cannot find module 'playwright-core/browsers.json'");
    });
    try {
      // Fails to import if anything loads Playwright before a launch.
      const fresh = await import("@/lib/browse-site");
      // The fresh modules hold no operator's role, so the call names one.
      const { actingAs } = await import("@/lib/acting");
      const tool = fresh.browseSite({ model: scripted([]), fetch: portalPage });

      const result = await actingAs("viewer", () =>
        tool.run({ url: URL, task: TASK }),
      );

      expect(result).toMatch(
        /^The browser could not finish \(failed: .+\)\. The page's text instead:/,
      );
      expect(result).toContain(
        "Enter an invoice number to see whether it has been paid.",
      );
    } finally {
      vi.doUnmock("playwright-core");
      vi.resetModules();
    }
  });

  test("refuses a private address before it opens a browser", async () => {
    const launch = vi.fn(async () => fakeBrowser([]));
    const tool = browseSite({ model: scripted([]), launch });

    await expect(
      tool.run({ url: "http://127.0.0.1:8080/admin", task: TASK }),
    ).rejects.toThrow("private network");
    expect(launch).not.toHaveBeenCalled();
  });
});
