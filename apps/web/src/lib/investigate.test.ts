import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { investigate } from "@/lib/investigate";
import type { ToolCall } from "@/lib/tools";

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

// One scripted step: a sentence, then one tool call.
function step(text: string, toolName: string, input: object): GenerateResult {
  const content: Content[] = [
    { type: "text", text },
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

const source = "content/knowledge/policies/customer-refunds.md";

const fullPath = [
  step(
    "I'll search the knowledge base for refund approval.",
    "search_knowledge_base",
    {
      query: "refund approve support agent",
    },
  ),
  step("The refunds policy matches; I'll read it.", "read_policy", {
    slug: "customer-refunds",
  }),
  step("I'll save the limit.", "save_finding", {
    text: "Any support agent can approve a refund of up to $500.",
    source,
  }),
  step("I'll save who approves more.", "save_finding", {
    text: "A refund from $500 to $5,000 needs a support team lead.",
    source,
  }),
  step("I have what I need; I'll write the report.", "write_report", {
    report:
      "Yes: a support agent can approve a $250 refund alone.\n1. Up to $500: any support agent (content/knowledge/policies/customer-refunds.md)",
  }),
];

describe("investigate", () => {
  test("searches, reads, saves findings and ends with the report", async () => {
    const model = new MockLanguageModelV4({ doGenerate: fullPath });
    const thoughts: string[] = [];
    const calls: ToolCall[] = [];

    const result = await investigate(
      "Can a support agent approve a $250 refund alone?",
      {
        model,
        braveKey: "",
        on: {
          thought: (text) => thoughts.push(text),
          tool: (call) => calls.push(call),
        },
      },
    );

    expect(result.stopped).toBe("answered");
    expect(result.report).toBe(
      "Yes: a support agent can approve a $250 refund alone.\n1. Up to $500: any support agent (content/knowledge/policies/customer-refunds.md)",
    );
    expect(result.findings).toEqual([
      { text: "Any support agent can approve a refund of up to $500.", source },
      {
        text: "A refund from $500 to $5,000 needs a support team lead.",
        source,
      },
    ]);
    expect(thoughts[0]).toBe(
      "I'll search the knowledge base for refund approval.",
    );
    expect(calls.map((call) => call.name)).toEqual([
      "search_knowledge_base",
      "read_policy",
      "save_finding",
      "save_finding",
      "write_report",
    ]);
    // The search found the refunds policy first, and read_policy returned it.
    expect(
      calls[0].result.startsWith("customer-refunds: Customer refunds"),
    ).toBe(true);
    expect(calls[1].result).toContain("- Up to $500: any support agent.");
    // The prompt and the question reached the model.
    const [first] = model.doGenerateCalls;
    expect(JSON.stringify(first.prompt)).toContain(
      "Search the knowledge base first",
    );
    expect(JSON.stringify(first.prompt)).toContain(
      "The question from the ticket: Can a support agent approve a $250 refund alone?",
    );
  });

  test("a run cut off before the report returns the findings it saved", async () => {
    const model = new MockLanguageModelV4({ doGenerate: fullPath });

    const result = await investigate(
      "Can a support agent approve a $250 refund?",
      {
        model,
        braveKey: "",
        limits: { steps: 3 },
      },
    );

    expect(result.stopped).toBe("steps");
    expect(result.report).toBe(
      "The investigation stopped (steps) before a report was written.\n\nFindings so far:\n1. Any support agent can approve a refund of up to $500. (content/knowledge/policies/customer-refunds.md)",
    );
    expect(result.findings).toHaveLength(1);
  });

  test("goes on after reading a policy that doesn't exist", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        step("I'll read the refunds policy.", "read_policy", {
          slug: "refunds",
        }),
        step("That slug was wrong; I'll search.", "search_knowledge_base", {
          query: "refund",
        }),
        step("Done.", "write_report", { report: "See the refunds policy." }),
      ],
    });
    const calls: ToolCall[] = [];

    const result = await investigate("Who approves refunds?", {
      model,
      braveKey: "",
      on: { tool: (call) => calls.push(call) },
    });

    expect(calls[0]).toMatchObject({
      name: "read_policy",
      failed: true,
      result:
        'read_policy failed: There is no policy "refunds". Search the knowledge base for its slug.',
    });
    expect(result.stopped).toBe("answered");
    expect(result.report).toBe("See the refunds policy.");
  });

  test("offers the web tools only with a Brave Search key", async () => {
    const tools = async (braveKey: string) => {
      const model = new MockLanguageModelV4({
        doGenerate: [step("Done.", "write_report", { report: "Done." })],
      });
      await investigate("Who approves refunds?", { model, braveKey });
      return (model.doGenerateCalls[0].tools ?? []).map((entry) => entry.name);
    };

    expect(await tools("")).toEqual([
      "search_knowledge_base",
      "read_policy",
      "save_finding",
      "write_report",
    ]);
    expect(await tools("brave-key")).toEqual([
      "search_knowledge_base",
      "read_policy",
      "read_url",
      "web_search",
      "save_finding",
      "write_report",
    ]);
  });
});
