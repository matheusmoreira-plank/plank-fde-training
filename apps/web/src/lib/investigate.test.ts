import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { investigate } from "@/lib/investigate";
import type { ToolCall } from "@/lib/tool";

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

const source = "policies/customer-refunds#Refund approval limits";

const fullPath = [
  step("I'll find the sections on refund approval.", "find", {
    query: "Who approves a refund?",
  }),
  step("The refunds policy's limits look right; I'll read them.", "cat", {
    path: "policies/customer-refunds#Refund approval limits",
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
      "Yes: a support agent can approve a $250 refund alone.\n1. Up to $500: any support agent (policies/customer-refunds#Refund approval limits)",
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
      "Yes: a support agent can approve a $250 refund alone.\n1. Up to $500: any support agent (policies/customer-refunds#Refund approval limits)",
    );
    expect(result.findings).toEqual([
      { text: "Any support agent can approve a refund of up to $500.", source },
      {
        text: "A refund from $500 to $5,000 needs a support team lead.",
        source,
      },
    ]);
    expect(thoughts[0]).toBe("I'll find the sections on refund approval.");
    expect(calls.map((call) => call.name)).toEqual([
      "find",
      "cat",
      "save_finding",
      "save_finding",
      "write_report",
    ]);
    // find found the refunds policy's limits, and cat read them.
    expect(calls[0].result).toContain(
      "policies/customer-refunds#Refund approval limits",
    );
    expect(calls[1].result).toContain("- Up to $500: any support agent.");
    // The prompt and the question reached the model.
    const [first] = model.doGenerateCalls;
    expect(JSON.stringify(first.prompt)).toContain(
      "Find the sections that could answer it with find",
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
      "The investigation stopped (steps) before a report was written.\n\nFindings so far:\n1. Any support agent can approve a refund of up to $500. (policies/customer-refunds#Refund approval limits)",
    );
    expect(result.findings).toHaveLength(1);
  });

  test("goes on after reading a document that doesn't exist", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        step("I'll read the refunds policy.", "cat", {
          path: "policies/refunds",
        }),
        step("That path was wrong; I'll find it.", "find", {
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
      name: "cat",
      failed: true,
      result:
        "cat failed: There is no document at policies/refunds. Use ls or find to see the paths.",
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
      "find",
      "ls",
      "cat",
      "grep",
      "save_finding",
      "write_report",
    ]);
    expect(await tools("brave-key")).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
      "web_search",
      "save_finding",
      "write_report",
    ]);
  });
});
