import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import type { Action, Browser } from "@/lib/browser-agent";
import { type Entry, investigate, investigateAlone } from "@/lib/investigate";
import type { Fetch } from "@/lib/web";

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

// Priced models, so the bill has figures: the analyst on Sonnet ($2 and $10
// per million tokens) and the specialists on Haiku ($0.10 and $0.50).
function models(analyst: GenerateResult[], specialist: GenerateResult[]) {
  return {
    analyst: new MockLanguageModelV4({
      modelId: "claude-sonnet-5-5",
      doGenerate: analyst,
    }),
    specialist: new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: specialist,
    }),
  };
}

// 100 input and 20 output tokens on each model.
const ANALYST_CALL = (100 * 2 + 20 * 10) / 1_000_000;
const SPECIALIST_CALL = (100 * 0.1 + 20 * 0.5) / 1_000_000;

const source = "policies/customer-refunds#Refund approval limits";
const limit = "Any support agent can approve a refund of up to $500.";
const QUESTION = "Can a support agent approve a $250 refund alone?";

// What each entry was, without its time.
function shape(entry: Entry): string {
  return [entry.agent, entry.kind, entry.kind === "tool" ? entry.name : ""]
    .join(" ")
    .trim();
}

function toolNames(model: MockLanguageModelV4, call = 0): string[] {
  return (model.doGenerateCalls[call].tools ?? []).map((entry) => entry.name);
}

// The analyst with scripted models, through its specialists and their real
// tools: the knowledge base, browse_site with a fake browser, and readPage
// with a fake fetch.
describe("the analyst, end to end", () => {
  test("delegates to the knowledge specialist, and the report cites its finding's source", async () => {
    const { analyst, specialist } = models(
      [
        step(
          "I'll ask the knowledge base who approves refunds.",
          "ask_knowledge_base",
          { question: "Who can approve a refund, and up to what amount?" },
        ),
        step("", "write_report", {
          report: `Yes: a support agent can approve a $250 refund alone.\n\n1. ${limit} [${source}]`,
        }),
      ],
      [
        step("", "find", { query: "Who approves a refund?" }),
        step("", "save_finding", { text: limit, source }),
        answer(`${limit} (${source})`),
      ],
    );

    const result = await investigate(
      QUESTION,
      { analyst, specialist },
      { braveKey: "" },
    );

    expect(result.stopped).toBe("answered");
    expect(result.report).toBe(
      `Yes: a support agent can approve a $250 refund alone.\n\n1. ${limit} [${source}]`,
    );
    expect(result.report).toContain(`[${result.findings[0].source}]`);
    expect(result.findings).toEqual([{ text: limit, source }]);

    expect(result.log.map(shape)).toEqual([
      "analyst thought",
      "knowledge tool find",
      "knowledge tool save_finding",
      "knowledge thought",
      "knowledge done",
      "analyst tool ask_knowledge_base",
      "analyst tool write_report",
      "analyst done",
    ]);
    const times = result.log.map((entry) => Date.parse(entry.at));
    expect(times.every((time) => Number.isFinite(time))).toBe(true);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // find searched the real knowledge base, and the specialist's answer is
    // the analyst's tool result.
    const [, find] = result.log;
    expect(find).toMatchObject({ kind: "tool", failed: false });
    expect(find.kind === "tool" && find.result).toContain(source);
    expect(result.log[5]).toMatchObject({
      kind: "tool",
      input: { question: "Who can approve a refund, and up to what amount?" },
      result: `${limit} (${source})`,
    });
    expect(result.log[4]).toMatchObject({
      kind: "done",
      outcome: "answered",
      steps: 3,
    });
    expect(result.log[7]).toMatchObject({
      kind: "done",
      outcome: "answered",
      steps: 2,
    });

    // Each agent's model calls on its own bill.
    expect(result.cost.analyst).toBeCloseTo(2 * ANALYST_CALL, 10);
    expect(result.cost.knowledge).toBeCloseTo(3 * SPECIALIST_CALL, 10);
    expect(result.cost.web).toBe(0);
    expect(result.total).toBeCloseTo(
      2 * ANALYST_CALL + 3 * SPECIALIST_CALL,
      10,
    );

    // The specialist got the analyst's question and the findings to date.
    expect(JSON.stringify(specialist.doGenerateCalls[0].prompt)).toContain(
      "Who can approve a refund, and up to what amount?\\n\\nKnown so far:\\nNothing yet.",
    );
    expect(JSON.stringify(analyst.doGenerateCalls[0].prompt)).toContain(
      `The question from the ticket: ${QUESTION}`,
    );
  });

  test("reads the page's text when the browser gives up, and the report cites the page", async () => {
    const text = "Invoice INV-4411: paid on 2026-09-10.";
    const { analyst, specialist } = models(
      [
        step(
          "I'll ask the web for the invoice's status, since the ticket names the portal.",
          "ask_web",
          { question: `INV-4411's status, at ${PORTAL}?` },
        ),
        step("", "write_report", {
          report: `INV-4411 was paid on 2026-09-10.\n\n1. Paid on 2026-09-10. [${PORTAL}]`,
        }),
      ],
      [
        step("", "browse_site", {
          url: PORTAL,
          task: "Find the payment status of INV-4411.",
        }),
        act({
          action: "give_up",
          reason: "The lookup form doesn't respond.",
          why: "Nothing happens on Look up.",
        }),
        step("", "save_finding", {
          text: "INV-4411 was paid on 2026-09-10.",
          source: PORTAL,
        }),
        answer(`INV-4411 was paid on 2026-09-10 (${PORTAL}).`),
      ],
    );
    const fetch = vi.fn<Fetch>(
      async () =>
        new Response(`<title>Invoice status</title><p>${text}</p>`, {
          headers: { "content-type": "text/html" },
        }),
    );

    const result = await investigate(
      "Has invoice INV-4411 been paid?",
      { analyst, specialist },
      { braveKey: "", browser: async () => fakeBrowser(), fetch },
    );

    expect(result.log.map(shape)).toEqual([
      "analyst thought",
      "web tool browse_site",
      "web tool save_finding",
      "web thought",
      "web done",
      "analyst tool ask_web",
      "analyst tool write_report",
      "analyst done",
    ]);
    expect(result.log[1]).toMatchObject({
      failed: false,
      result: `The browser could not finish (gave_up: The lookup form doesn't respond.). The page's text instead:\n\n# Invoice status\n${PORTAL}\n\n${text}`,
    });
    expect(fetch).toHaveBeenCalledOnce();
    // The specialist read the page's text in its next step, and saved what
    // it said, which the report cites.
    expect(JSON.stringify(specialist.doGenerateCalls[2].prompt)).toContain(
      text,
    );
    expect(result.findings).toEqual([
      { text: "INV-4411 was paid on 2026-09-10.", source: PORTAL },
    ]);
    expect(result.report).toContain(`[${PORTAL}]`);
  });

  test("launches a browser that crashed again, with both attempts on the web agent's bill", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_web", { question: `INV-4411's status, at ${PORTAL}?` }),
        step("", "write_report", { report: `Paid. [${PORTAL}]` }),
      ],
      [
        step("", "browse_site", {
          url: PORTAL,
          task: "Find the payment status of invoice INV-4411.",
        }),
        // The browser agent's first attempt, which crashes after its click.
        act({ action: "click", x: 330, y: 214, why: "Focus the field." }),
        // The second attempt.
        act({ action: "done", result: STATUS, why: "The status is shown." }),
        answer(`INV-4411: ${STATUS} (${PORTAL}).`),
      ],
    );
    const launch = vi
      .fn()
      .mockImplementationOnce(async () => fakeBrowser(1))
      .mockImplementationOnce(async () => fakeBrowser());

    const result = await investigate(
      "Has invoice INV-4411 been paid?",
      { analyst, specialist },
      { braveKey: "", browser: launch },
    );

    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.log.map(shape)).toEqual([
      "web tool browse_site",
      "web thought",
      "web done",
      "analyst tool ask_web",
      "analyst tool write_report",
      "analyst done",
    ]);
    expect(result.log[0]).toMatchObject({ failed: false, result: STATUS });
    // 4 model calls: the specialist's 2, and 1 per browser attempt.
    expect(specialist.doGenerateCalls).toHaveLength(4);
    expect(result.cost.web).toBeCloseTo(4 * SPECIALIST_CALL, 10);
    expect(result.log[2]).toMatchObject({ outcome: "answered", steps: 2 });
    expect(result.log[2].kind === "done" && result.log[2].dollars).toBeCloseTo(
      4 * SPECIALIST_CALL,
      10,
    );
    expect(result.cost.analyst).toBeCloseTo(2 * ANALYST_CALL, 10);
  });

  test("an analyst cut off before the report returns the findings saved", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_knowledge_base", { question: "Refund limits?" }),
        step("", "write_report", { report: "Never reached." }),
      ],
      [
        step("", "save_finding", { text: limit, source }),
        answer("Up to $500."),
      ],
    );

    const result = await investigate(
      QUESTION,
      { analyst, specialist },
      { braveKey: "", limits: { analyst: { steps: 1 } } },
    );

    expect(result.stopped).toBe("steps");
    expect(result.report).toBe(
      `The investigation stopped (steps) before a report was written.\n\nFindings so far:\n1. ${limit} (${source})`,
    );
    expect(result.log.at(-1)).toMatchObject({
      agent: "analyst",
      kind: "done",
      outcome: "steps",
      steps: 1,
    });
  });
});

describe("investigate", () => {
  test("gives each agent its own tools, with save_finding shared", async () => {
    const tools = async (options: { braveKey: string; web?: boolean }) => {
      const { analyst, specialist } = models(
        [
          step("", "ask_knowledge_base", { question: "Refunds?" }),
          step("", "ask_web", { question: "Refunds?" }),
          step("", "write_report", { report: "Done." }),
        ],
        [answer("Nothing."), answer("Nothing.")],
      );
      await investigate(
        "Who approves refunds?",
        { analyst, specialist },
        options,
      );
      return {
        analyst: toolNames(analyst),
        knowledge: toolNames(specialist, 0),
        web: specialist.doGenerateCalls[1] && toolNames(specialist, 1),
      };
    };

    expect(await tools({ braveKey: "" })).toEqual({
      analyst: [
        "ask_knowledge_base",
        "ask_web",
        "save_finding",
        "write_report",
      ],
      knowledge: ["find", "ls", "cat", "grep", "save_finding"],
      web: ["read_url", "browse_site", "save_finding"],
    });
    expect((await tools({ braveKey: "brave-key" })).web).toEqual([
      "read_url",
      "web_search",
      "browse_site",
      "save_finding",
    ]);
    // Without the web, ask_web is an unknown tool, and only one specialist
    // runs.
    expect(await tools({ braveKey: "", web: false })).toEqual({
      analyst: ["ask_knowledge_base", "save_finding", "write_report"],
      knowledge: ["find", "ls", "cat", "grep", "save_finding"],
      web: undefined,
    });
  });

  test("keeps the knowledge specialist to the sections it is given", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_knowledge_base", {
          question: "How do I set up the VPN?",
        }),
        step("", "write_report", { report: "Ask IT." }),
      ],
      [
        step("", "cat", { path: "it/vpn-access" }),
        answer("The knowledge base doesn't cover the VPN."),
      ],
    );

    const result = await investigate(
      "How do I set up the VPN?",
      { analyst, specialist },
      { braveKey: "", sections: ["faq", "policies"] },
    );

    expect(result.log[0]).toMatchObject({
      agent: "knowledge",
      name: "cat",
      failed: true,
      result:
        "cat failed: There is no document at it/vpn-access. Use ls or find to see the paths.",
    });
  });

  test("hands each specialist the findings so far", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_knowledge_base", { question: "Refund limits?" }),
        step("", "ask_web", { question: "Card refund times?" }),
        step("", "write_report", { report: "Done." }),
      ],
      [
        step("", "save_finding", { text: limit, source }),
        answer("Up to $500."),
        answer("Nothing on the web."),
      ],
    );

    await investigate(QUESTION, { analyst, specialist }, { braveKey: "" });

    expect(JSON.stringify(specialist.doGenerateCalls[2].prompt)).toContain(
      `Card refund times?\\n\\nKnown so far:\\n1. ${limit} (${source})`,
    );
  });

  test("saves a repeated finding once, and keeps distinct ones in order", async () => {
    const other = "Refunds over $500 need a manager.";
    const { analyst, specialist } = models(
      [
        step("", "ask_knowledge_base", { question: "Refund limits?" }),
        step("", "write_report", { report: "Done." }),
      ],
      [
        step("", "save_finding", { text: limit, source }),
        step("", "save_finding", { text: other, source }),
        step("", "save_finding", { text: ` ${limit} `, source: ` ${source}` }),
        answer("Done."),
      ],
    );

    const result = await investigate(
      QUESTION,
      { analyst, specialist },
      { braveKey: "" },
    );

    expect(result.findings).toHaveLength(2);
    expect(result.findings).toEqual([
      { text: limit, source },
      { text: other, source },
    ]);
    expect(result.log.filter((e) => e.kind === "tool")[2]).toMatchObject({
      name: "save_finding",
      result: "Already saved as finding 1.",
    });
  });

  test("a specialist stopped by a limit says so, and its findings stay in the list", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_knowledge_base", { question: "Refund limits?" }),
        step("", "write_report", { report: "Up to $500." }),
      ],
      [
        step("", "find", { query: "refund limits" }),
        step("", "save_finding", { text: limit, source }),
        answer("Never reached."),
      ],
    );

    const result = await investigate(
      QUESTION,
      { analyst, specialist },
      { braveKey: "", limits: { specialist: { steps: 2 } } },
    );

    expect(result.log.map(shape)).toEqual([
      "knowledge tool find",
      "knowledge tool save_finding",
      "knowledge done",
      "analyst tool ask_knowledge_base",
      "analyst tool write_report",
      "analyst done",
    ]);
    expect(result.log[2]).toMatchObject({ outcome: "steps", steps: 2 });
    expect(result.log[3]).toMatchObject({
      name: "ask_knowledge_base",
      failed: false,
      result: `The knowledge specialist stopped at its step limit before it answered. The findings it saved, which stay in the list:\n1. ${limit} (${source})`,
    });
    expect(result.findings).toEqual([{ text: limit, source }]);
    expect(result.report).toBe("Up to $500.");
  });

  test("a specialist that fails comes back to the analyst as a failed call, and the analyst goes on", async () => {
    const { analyst } = models(
      [
        step("", "ask_knowledge_base", { question: "Refund limits?" }),
        step("", "write_report", {
          report: "The knowledge base couldn't be searched.",
        }),
      ],
      [],
    );
    const specialist = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("The model is overloaded.");
      },
    });

    const result = await investigate(
      QUESTION,
      { analyst, specialist },
      { braveKey: "" },
    );

    expect(result.log.map(shape)).toEqual([
      "analyst tool ask_knowledge_base",
      "analyst tool write_report",
      "analyst done",
    ]);
    expect(result.log[0]).toMatchObject({
      failed: true,
      result: "ask_knowledge_base failed: The model is overloaded.",
    });
    expect(result.report).toBe("The knowledge base couldn't be searched.");
  });

  test("stops a browser run once the web specialist's dollars run out", async () => {
    const click = act({ action: "click", x: 330, y: 214, why: "Focus it." });
    const { analyst, specialist } = models(
      [
        step("", "ask_web", { question: `INV-4411's status, at ${PORTAL}?` }),
        step("", "write_report", { report: "The portal couldn't be read." }),
      ],
      [
        step("", "browse_site", { url: PORTAL, task: "Find INV-4411." }),
        // Clicks until it is stopped.
        ...Array.from({ length: 8 }, () => click),
      ],
    );
    const launch = vi.fn(async () => fakeBrowser());

    const result = await investigate(
      "Has invoice INV-4411 been paid?",
      { analyst, specialist },
      {
        braveKey: "",
        browser: launch,
        // The specialist's own call and 2 of the browser's reach the limit.
        limits: { specialist: { dollars: 2.5 * SPECIALIST_CALL } },
      },
    );

    expect(specialist.doGenerateCalls).toHaveLength(3);
    // No second attempt once the budget is spent.
    expect(launch).toHaveBeenCalledTimes(1);
    expect(result.log.map(shape)).toEqual([
      "web tool browse_site",
      "web done",
      "analyst tool ask_web",
      "analyst tool write_report",
      "analyst done",
    ]);
    expect(result.log[0]).toMatchObject({
      failed: true,
      result: "browse_site failed: The web specialist reached its cost limit.",
    });
    expect(result.log[1]).toMatchObject({ outcome: "dollars", steps: 1 });
    expect(result.log[2]).toMatchObject({
      result:
        "The web specialist stopped at its cost limit before it answered. It saved no findings.",
    });
    expect(result.cost.web).toBeCloseTo(3 * SPECIALIST_CALL, 10);
  });

  test("opens no browser once the web specialist's own call has spent its dollars", async () => {
    const { analyst, specialist } = models(
      [
        step("", "ask_web", { question: `INV-4411's status, at ${PORTAL}?` }),
        step("", "write_report", { report: "The portal couldn't be read." }),
      ],
      [step("", "browse_site", { url: PORTAL, task: "Find INV-4411." })],
    );
    const launch = vi.fn(async () => fakeBrowser());

    const result = await investigate(
      "Has invoice INV-4411 been paid?",
      { analyst, specialist },
      {
        braveKey: "",
        browser: launch,
        limits: { specialist: { dollars: 0.5 * SPECIALIST_CALL } },
      },
    );

    expect(launch).not.toHaveBeenCalled();
    expect(specialist.doGenerateCalls).toHaveLength(1);
    expect(result.log[0]).toMatchObject({
      name: "browse_site",
      failed: true,
      result: "browse_site failed: The web specialist reached its cost limit.",
    });
    expect(result.log[1]).toMatchObject({ outcome: "dollars", steps: 1 });
  });
});

// One priced model for the one-agent design, which runs the browser agent's
// steps on the same model: Sonnet, $2 and $10 per million tokens.
function alone(steps: GenerateResult[]) {
  return new MockLanguageModelV4({
    modelId: "claude-sonnet-5-5",
    doGenerate: steps,
  });
}

describe("investigateAlone, one agent with every tool", () => {
  test("searches the knowledge base, saves the finding and reports it", async () => {
    const model = alone([
      step("I'll search the knowledge base for who approves refunds.", "find", {
        query: "Who approves a refund?",
      }),
      step("", "cat", { path: source }),
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", {
        report: `Yes: a support agent can approve a $250 refund alone.\n\n1. ${limit} [${source}]`,
      }),
    ]);

    const result = await investigateAlone(QUESTION, model, { braveKey: "" });

    expect(result.stopped).toBe("answered");
    expect(result.report).toContain(`[${source}]`);
    expect(result.findings).toEqual([{ text: limit, source }]);
    expect(result.log.map(shape)).toEqual([
      "analyst thought",
      "analyst tool find",
      "analyst tool cat",
      "analyst tool save_finding",
      "analyst tool write_report",
      "analyst done",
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
    expect(result.total).toBeCloseTo(4 * ANALYST_CALL, 10);
    expect(result.cost.analyst).toBe(result.total);
  });

  test("reads the page's text when the browser gives up, and the report cites the page", async () => {
    const text = "Invoice INV-4411: paid on 2026-09-10.";
    const model = alone([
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

    const result = await investigateAlone(
      "Has invoice INV-4411 been paid?",
      model,
      {
        braveKey: "",
        browser: async () => fakeBrowser(),
        fetch,
      },
    );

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
    expect(result.total).toBeCloseTo(4 * ANALYST_CALL, 10);
  });

  test("launches a browser that crashed again, with both attempts on the bill", async () => {
    const model = alone([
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

    const result = await investigateAlone(
      "Has invoice INV-4411 been paid?",
      model,
      {
        braveKey: "",
        browser: launch,
      },
    );

    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.log[0]).toMatchObject({
      kind: "tool",
      name: "browse_site",
      failed: false,
      result: STATUS,
    });
    expect(model.doGenerateCalls).toHaveLength(4);
    expect(result.total).toBeCloseTo(4 * ANALYST_CALL, 10);
    expect(result.stopped).toBe("answered");
  });

  test("refuses a page on a private address, and goes on to its report", async () => {
    const fetch = vi.fn<Fetch>();
    const model = alone([
      step("", "read_url", { url: "http://127.0.0.1:3100/admin" }),
      step("", "write_report", {
        report: "The page is on a private network, so it couldn't be read.",
      }),
    ]);

    const result = await investigateAlone(
      "What does the admin page say?",
      model,
      {
        braveKey: "",
        fetch,
      },
    );

    expect(result.log[0]).toMatchObject({
      kind: "tool",
      name: "read_url",
      failed: true,
    });
    expect(result.log[0].kind === "tool" && result.log[0].result).toContain(
      "is on a private network, so it can't be read.",
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(result.stopped).toBe("answered");
  });

  test("stops at its limits, with the findings saved by then", async () => {
    const steps = alone([
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", { report: "Never reached." }),
    ]);
    const cut = await investigateAlone(QUESTION, steps, {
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
    const dollars = alone([
      step("", "save_finding", { text: limit, source }),
      step("", "write_report", { report: "Never reached." }),
    ]);
    const spent = await investigateAlone(QUESTION, dollars, {
      braveKey: "",
      limits: { dollars: ANALYST_CALL / 2 },
    });
    expect(spent.stopped).toBe("dollars");
    expect(dollars.doGenerateCalls).toHaveLength(1);
    expect(spent.findings).toEqual([{ text: limit, source }]);
  });
});
