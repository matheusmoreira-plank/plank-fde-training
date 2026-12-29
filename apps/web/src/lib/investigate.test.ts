import { MockLanguageModelV4 } from "ai/test";
import { fetch as undiciFetch } from "undici";
import { describe, expect, test, vi } from "vitest";
import type { Action, Browser } from "@/lib/browser-agent";
import { type Entry, investigate } from "@/lib/investigate";
import type { Fetch } from "@/lib/web";

// read_url sends through undici's fetch (src/lib/web.ts), so a mock of it
// shows a refused page never reached the network.
vi.mock("undici", async (importOriginal) => ({
  ...(await importOriginal<typeof import("undici")>()),
  fetch: vi.fn(),
}));

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Content = GenerateResult["content"][number];

const usage = {
  inputTokens: {
    total: 100,
    noCache: 100,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

// One scripted step: a sentence, when there is one, then one tool call.
function step(text: string, toolName: string, input: object): GenerateResult {
  const content: Content[] = [
    ...(text ? [{ type: "text" as const, text }] : []),
    {
      type: "tool-call",
      toolCallId: `call-${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
  ];
  return {
    content,
    finishReason: { unified: "tool-calls", raw: undefined },
    usage,
    warnings: [],
  };
}

// A scripted step that answers in text, which ends a specialist's run.
function answer(text: string): GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: undefined },
    usage,
    warnings: [],
  };
}

// The browser agent's step: the next action, as JSON.
function act(action: Action): GenerateResult {
  return answer(JSON.stringify({ next: action }));
}

// A browser on one page that crashes at its screenshot after taking
// `screenshots` of them.
function fakeBrowser(screenshots = Infinity): Browser {
  let taken = 0;
  return {
    goto: async () => {},
    screenshot: async () => {
      if (taken++ >= screenshots) throw new Error("Target page crashed");
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    },
    click: async () => {},
    type: async () => {},
    press: async () => {},
    scroll: async () => {},
    wait: async () => {},
    url: () => PORTAL,
    close: async () => {},
  };
}

const PORTAL = "https://portal.example.com/invoices";
const STATUS = "Paid on 2026-09-10 by ACH, reference FS-88213";

const source = "policies/customer-refunds#Refund approval limits";
const limit = "Any support agent can approve a refund of up to $500.";
const QUESTION = "Can a support agent approve a $250 refund alone?";

// What each entry was, without its time.
function shape(entry: Entry): string {
  return [entry.kind, entry.kind === "tool" ? entry.name : ""].join(" ").trim();
}

function toolNames(model: MockLanguageModelV4, call = 0): string[] {
  return (model.doGenerateCalls[call].tools ?? []).map((entry) => entry.name);
}

// One priced model, which runs the browser agent's steps too: Sonnet, $2
// and $10 per million tokens, so 100 input and 20 output tokens a call.
const CALL = (100 * 2 + 20 * 10) / 1_000_000;

function scripted(steps: GenerateResult[]) {
  return new MockLanguageModelV4({
    modelId: "claude-sonnet-5-5",
    doGenerate: steps,
  });
}

// The agent with a scripted model, through its real tools: the knowledge
// base, browse_site with a fake browser, and readPage with a fake fetch.
describe("investigate, one agent with every tool", () => {
  test("searches the knowledge base, saves the finding and reports it", async () => {
    const model = scripted([
      step("I'll search the knowledge base for who approves refunds.", "find", {
        query: "Who approves a refund?",
      }),
      step("", "cat", { path: source }),
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", {
        report: `Yes: a support agent can approve a $250 refund alone.\n\n1. ${limit} [${source}]`,
      }),
    ]);

    const result = await investigate(QUESTION, model, { braveKey: "" });

    expect(result.stopped).toBe("answered");
    expect(result.report).toContain(`[${source}]`);
    expect(result.findings).toEqual([{ text: limit, source }]);
    expect(result.log.map(shape)).toEqual([
      "thought",
      "tool find",
      "tool cat",
      "tool save_finding",
      "tool write_report",
      "done",
    ]);
    // cat read the real knowledge base: the limit is in the section.
    expect(result.log[2]).toMatchObject({ kind: "tool", failed: false });
    expect(result.log[2].kind === "tool" && result.log[2].result).toContain(
      "$500",
    );
    // One agent holds every tool the specialists did, and the report's.
    expect(toolNames(model)).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
      "browse_site",
      "save_finding",
      "write_report",
    ]);
    expect(result.total).toBeCloseTo(4 * CALL, 10);
    expect(result.log.at(-1)).toMatchObject({
      kind: "done",
      outcome: "answered",
      steps: 4,
    });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(
      `The question from the ticket: ${QUESTION}`,
    );
  });

  test("reads the page's text when the browser gives up, and the report cites the page", async () => {
    const text = "Invoice INV-4411: paid on 2026-09-10.";
    const model = scripted([
      step("", "browse_site", {
        url: PORTAL,
        task: "Find the payment status of INV-4411.",
      }),
      // The browser agent's step, on the same model.
      act({
        action: "give_up",
        reason: "The lookup form doesn't respond.",
        why: "Nothing happens on Look up.",
      }),
      step("", "save_finding", {
        text: "INV-4411 was paid on 2026-09-10.",
        source: PORTAL,
      }),
      step("", "write_report", {
        report: `INV-4411 was paid on 2026-09-10.\n\n1. Paid on 2026-09-10. [${PORTAL}]`,
      }),
    ]);
    const fetch = vi.fn<Fetch>(
      async () =>
        new Response(`<title>Invoice status</title><p>${text}</p>`, {
          headers: { "content-type": "text/html" },
        }),
    );

    const result = await investigate("Has invoice INV-4411 been paid?", model, {
      braveKey: "",
      browser: async () => fakeBrowser(),
      fetch,
    });

    expect(result.log[0]).toMatchObject({
      kind: "tool",
      name: "browse_site",
      failed: false,
      result: `The browser could not finish (gave_up: The lookup form doesn't respond.). The page's text instead:\n\n# Invoice status\n${PORTAL}\n\n${text}`,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.findings).toEqual([
      { text: "INV-4411 was paid on 2026-09-10.", source: PORTAL },
    ]);
    expect(result.report).toContain(`[${PORTAL}]`);
    // The browser agent's call is on the same bill as the agent's 3.
    expect(result.total).toBeCloseTo(4 * CALL, 10);
  });

  test("launches a browser that crashed again, with both attempts on the bill", async () => {
    const model = scripted([
      step("", "browse_site", {
        url: PORTAL,
        task: "Find the payment status of invoice INV-4411.",
      }),
      // The browser agent's first attempt, which crashes after its click.
      act({ action: "click", x: 330, y: 214, why: "Focus the field." }),
      // The second attempt.
      act({ action: "done", result: STATUS, why: "The status is shown." }),
      step("", "write_report", { report: `Paid. [${PORTAL}]` }),
    ]);
    const launch = vi
      .fn()
      .mockImplementationOnce(async () => fakeBrowser(1))
      .mockImplementationOnce(async () => fakeBrowser());

    const result = await investigate("Has invoice INV-4411 been paid?", model, {
      braveKey: "",
      browser: launch,
    });

    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.log[0]).toMatchObject({
      kind: "tool",
      name: "browse_site",
      failed: false,
      result: STATUS,
    });
    expect(model.doGenerateCalls).toHaveLength(4);
    expect(result.total).toBeCloseTo(4 * CALL, 10);
    expect(result.stopped).toBe("answered");
  });

  test("refuses a page on a private address, and goes on to its report", async () => {
    const model = scripted([
      step("", "read_url", { url: "http://127.0.0.1:3100/admin" }),
      step("", "write_report", {
        report: "The page is on a private network, so it couldn't be read.",
      }),
    ]);

    const result = await investigate("What does the admin page say?", model, {
      braveKey: "",
    });

    expect(result.log[0]).toMatchObject({
      kind: "tool",
      name: "read_url",
      failed: true,
    });
    expect(result.log[0].kind === "tool" && result.log[0].result).toContain(
      "is on a private network, so it can't be read.",
    );
    expect(undiciFetch).not.toHaveBeenCalled();
    expect(result.stopped).toBe("answered");
  });

  test("stops at its limits, with the findings saved by then", async () => {
    const steps = scripted([
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", { report: "Never reached." }),
    ]);
    const cut = await investigate(QUESTION, steps, {
      braveKey: "",
      limits: { steps: 1 },
    });
    expect(cut.stopped).toBe("steps");
    expect(cut.report).toBe(
      `The investigation stopped (steps) before a report was written.\n\nFindings so far:\n1. ${limit} (${source})`,
    );
    expect(cut.log.at(-1)).toMatchObject({
      kind: "done",
      outcome: "steps",
      steps: 1,
    });

    // A dollar limit under one call's price stops it after that call.
    const dollars = scripted([
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", { report: "Never reached." }),
    ]);
    const spent = await investigate(QUESTION, dollars, {
      braveKey: "",
      limits: { dollars: CALL / 2 },
    });
    expect(spent.stopped).toBe("dollars");
    expect(dollars.doGenerateCalls).toHaveLength(1);
    expect(spent.findings).toEqual([{ text: limit, source }]);
  });
});
