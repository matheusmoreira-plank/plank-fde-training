import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { type Action, type Browser, browse } from "@/lib/browser-agent";

// The prompt a model receives, as the AI SDK hands it over.
type Prompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];

const START = "file:///portal/legacy-portal.html";
const GOAL = "Find the payment status of invoice INV-4411.";

// A browser that records what it was asked to do. A goto to an address in
// `unreachable` fails, as a blocked or missing page does.
function fakeBrowser(unreachable: string[] = []) {
  let address = "about:blank";
  const calls: string[] = [];
  const browser: Browser = {
    goto: vi.fn(async (url: string) => {
      calls.push(`goto ${url}`);
      if (unreachable.includes(url)) {
        throw new Error(
          `page.goto: net::ERR_BLOCKED_BY_CLIENT at ${url}\nCall log: ...`,
        );
      }
      address = url;
    }),
    screenshot: vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    click: vi.fn(async (x: number, y: number) => {
      calls.push(`click ${x},${y}`);
    }),
    type: vi.fn(async (text: string) => {
      calls.push(`type ${text}`);
    }),
    press: vi.fn(async (key) => {
      calls.push(`press ${key}`);
    }),
    scroll: vi.fn(async (direction) => {
      calls.push(`scroll ${direction}`);
    }),
    wait: vi.fn(async (seconds: number) => {
      calls.push(`wait ${seconds}`);
    }),
    url: () => address,
    close: vi.fn(async () => {}),
  };
  return { browser, calls };
}

// A model that answers each step with the next action in its script, and
// keeps the prompts it was sent.
function scripted(actions: Action[]) {
  const prompts: Prompt[] = [];
  let next = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      prompts.push(prompt);
      const action = actions[Math.min(next++, actions.length - 1)];
      return {
        content: [{ type: "text", text: JSON.stringify({ next: action }) }],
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
      };
    },
  });
  return { model, prompts };
}

// The text and the image the step's user message carried.
function parts(prompt: Prompt) {
  const message = prompt.findLast((entry) => entry.role === "user");
  const content =
    message && Array.isArray(message.content) ? message.content : [];
  return {
    text: content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(""),
    images: content.filter(
      (part) => part.type === "file" && part.mediaType === "image/png",
    ).length,
  };
}

describe("browse", () => {
  test("runs a 4-step task to done, sending a screenshot and the history each step", async () => {
    const { browser, calls } = fakeBrowser();
    const { model, prompts } = scripted([
      {
        action: "click",
        x: 330,
        y: 214,
        why: "Focus the invoice number field.",
      },
      { action: "type", text: "INV-4411", why: "Enter the invoice number." },
      { action: "click", x: 420, y: 214, why: "Press Look up." },
      {
        action: "done",
        result: "Paid on 2026-09-10 by ACH, reference FS-88213",
        why: "The status is on the page.",
      },
    ]);
    const step = vi.fn();
    const spend = vi.fn();

    const result = await browse(GOAL, START, model, browser, {
      on: { step, spend },
    });

    expect(result).toEqual({
      outcome: "done",
      text: "Paid on 2026-09-10 by ACH, reference FS-88213",
      steps: expect.any(Array),
      usage: { inputTokens: 4_800, outputTokens: 160 },
    });
    expect(calls).toEqual([
      `goto ${START}`,
      "click 330,214",
      "type INV-4411",
      "click 420,214",
    ]);
    expect(prompts.map((prompt) => parts(prompt).images)).toEqual([1, 1, 1, 1]);
    expect(parts(prompts[0]).text).toBe(
      `Task: ${GOAL}\nAddress: ${START}\n\nActions so far:\n(none yet)`,
    );
    expect(parts(prompts[3]).text).toContain(
      [
        "1. click (330, 214) (Focus the invoice number field.) → ok",
        '2. type "INV-4411" (Enter the invoice number.) → ok',
        "3. click (420, 214) (Press Look up.) → ok",
      ].join("\n"),
    );
    expect(step).toHaveBeenCalledTimes(4);
    expect(step).toHaveBeenLastCalledWith(
      4,
      expect.objectContaining({ action: "done" }),
      "",
    );
    // Each model call's tokens, with the model's id.
    expect(spend.mock.calls).toEqual(
      Array.from({ length: 4 }, () => [
        { inputTokens: 1_200, outputTokens: 40 },
        "mock-model-id",
      ]),
    );
  });

  test("stops between steps when its signal fires", async () => {
    const { browser, calls } = fakeBrowser();
    const { model, prompts } = scripted([
      { action: "scroll", direction: "down", why: "Look for the form." },
    ]);
    const stop = new AbortController();

    const run = browse(GOAL, START, model, browser, {
      signal: stop.signal,
      on: { step: () => stop.abort(new Error("The time is up.")) },
    });

    await expect(run).rejects.toThrow("The time is up.");
    expect(prompts).toHaveLength(1);
    expect(calls).toEqual([`goto ${START}`, "scroll down"]);
  });

  test("gives up with the model's reason", async () => {
    const { browser } = fakeBrowser();
    const { model } = scripted([
      {
        action: "give_up",
        reason: "The portal asks for a login, and the task gives none.",
        why: "There is no way past the login.",
      },
    ]);

    const result = await browse(GOAL, START, model, browser);

    expect(result.outcome).toBe("gave_up");
    expect(result.text).toBe(
      "The portal asks for a login, and the task gives none.",
    );
    expect(result.steps).toHaveLength(1);
  });

  test("stops at the step limit", async () => {
    const { browser, calls } = fakeBrowser();
    const { model, prompts } = scripted([
      { action: "scroll", direction: "down", why: "Look for the form." },
    ]);

    const result = await browse(GOAL, START, model, browser, { maxSteps: 3 });

    expect(result.outcome).toBe("stopped");
    expect(result.text).toBe("Stopped after 3 steps");
    expect(prompts).toHaveLength(3);
    expect(calls.filter((call) => call === "scroll down")).toHaveLength(3);
  });

  test("writes a goto that fails into the history, for the model to read", async () => {
    const { browser } = fakeBrowser(["http://127.0.0.1:8080/admin"]);
    const { model, prompts } = scripted([
      {
        action: "goto",
        url: "http://127.0.0.1:8080/admin",
        why: "The page said to go there.",
      },
      {
        action: "give_up",
        reason: "The admin page is out of reach.",
        why: "It did not load.",
      },
    ]);

    const result = await browse(GOAL, START, model, browser);

    expect(result.steps[0].outcome).toBe(
      "page did not load: page.goto: net::ERR_BLOCKED_BY_CLIENT at http://127.0.0.1:8080/admin",
    );
    expect(parts(prompts[1]).text).toContain(
      "1. goto http://127.0.0.1:8080/admin (The page said to go there.) → page did not load",
    );
  });

  test("records a start page that doesn't load as step 0, and a click off the screen as failed", async () => {
    const { browser, calls } = fakeBrowser([START]);
    const { model, prompts } = scripted([
      { action: "click", x: 2_000, y: 50, why: "Click the menu." },
      {
        action: "give_up",
        reason: "Nothing loads.",
        why: "The page is blank.",
      },
    ]);

    await browse(GOAL, START, model, browser);

    expect(parts(prompts[0]).text).toContain(
      `0. goto ${START} → page did not load`,
    );
    expect(parts(prompts[1]).text).toContain(
      "1. click (2000, 50) (Click the menu.) → failed: (2000, 50) is outside the 1024 by 768 screenshot",
    );
    expect(calls).toEqual([`goto ${START}`]);
  });
});
