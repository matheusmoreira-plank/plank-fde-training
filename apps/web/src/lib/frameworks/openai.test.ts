import { InputGuardrailTripwireTriggered } from "@openai/agents";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { remitOf, runOpenAI, withinRemit } from "@/lib/frameworks/openai";
import { readTopics } from "@/lib/frameworks/researcher";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const usage = {
  inputTokens: {
    total: 1_000,
    noCache: 800,
    cacheRead: 200,
    cacheWrite: undefined,
  },
  outputTokens: { total: 100, text: 100, reasoning: undefined },
};

// Each call's id is its own, as the SDK refuses one used twice.
let ids = 0;

function call(toolName: string, input: object): GenerateResult {
  ids += 1;
  return {
    content: [
      {
        type: "tool-call",
        toolCallId: `call-${toolName}-${ids}`,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    finishReason: { unified: "tool-calls", raw: undefined },
    usage,
    warnings: [],
  };
}

const tools = { braveKey: undefined, embedder: undefined };

const FINDING = {
  text: "Any support agent can approve a refund of up to $500.",
  source: "Customer refunds",
};
const REPORT = "Any support agent can approve up to $500. [Customer refunds]";

describe("the OpenAI Agents SDK research agent", () => {
  test("refuses a question outside the remit before any model call", async () => {
    const model = new MockLanguageModelV4({ modelId: "claude-haiku-5-5" });
    for (const question of [
      "What is the capital of France?",
      "What is the order of the planets?",
      "What causes water retention?",
    ]) {
      await expect(
        runOpenAI({ topic: "geography", question, model, tools }),
      ).rejects.toThrow(InputGuardrailTripwireTriggered);
    }
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("prices each call at the run's own model", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-sonnet-5-5",
      doGenerate: async () => ({
        content: [{ type: "text", text: "The sources don't answer it." }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
    const result = await runOpenAI({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      model,
      tools,
    });
    // Sonnet's $2 in, $0.10 a cached million and $10 out.
    expect(result.dollars).toBeCloseTo(
      (800 * 2 + 200 * 0.1 + 100 * 10) / 1_000_000,
      8,
    );
  });

  test("ends without a report, and without the Writer, when nothing is found", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => ({
        content: [
          { type: "text", text: "The sources don't answer the question." },
        ],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
    const result = await runOpenAI({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      model,
      tools,
    });
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(result.lastAgent).toBe("Researcher");
    expect(result.report).toBeUndefined();
  });

  test("stops the Writer after one try when no finding was saved", async () => {
    const script = [
      call("transfer_to_Writer", {}),
      call("write_report", { report: REPORT }),
    ];
    let next = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => script[next++] ?? call("write_report", {}),
    });
    const result = await runOpenAI({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      model,
      tools,
    });
    // The handoff and one refused report, not 20 turns.
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(result.lastAgent).toBe("Writer");
    expect(result.report).toBeUndefined();
  });

  test("ends at the turn limit on the agent it reached", async () => {
    const script = [
      call("save_finding", FINDING),
      call("transfer_to_Writer", {}),
    ];
    let next = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      // Every report after the handoff is blank, which write_report refuses.
      doGenerate: async () =>
        script[next++] ?? call("write_report", { report: " " }),
    });
    const result = await runOpenAI({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      model,
      tools,
    });
    expect(model.doGenerateCalls).toHaveLength(20);
    expect(result.lastAgent).toBe("Writer");
    expect(result.report).toBeUndefined();
  });

  test("reads the remit's subjects as whole words, in the plural too", async () => {
    expect(remitOf("Which plans include priority support?")).toEqual([
      "plan",
      "support",
    ]);
    expect(remitOf("Late deliveries and refunds")).toEqual([
      "delivery",
      "refund",
    ]);
    expect(remitOf("How far away is the nearest planet?")).toEqual([]);
    expect(remitOf("How do planes fly?")).toEqual([]);
    // Every topic the frameworks run on is within the remit.
    for (const topic of await readTopics()) {
      expect(withinRemit(remitOf(topic.question)), topic.id).toBe(true);
    }
    // A word with another everyday sense needs a second subject.
    expect(withinRemit(remitOf("What is the order of the planets?"))).toBe(
      false,
    );
    expect(withinRemit(remitOf("How do I plan a birthday party?"))).toBe(false);
    expect(withinRemit(remitOf("Which plans include priority support?"))).toBe(
      true,
    );
  });

  test("hands off from the Researcher to the Writer, who writes the report", async () => {
    // The first call thinks before it calls, as Haiku 5.5 does.
    const thinking = call("save_finding", FINDING);
    thinking.content.unshift({
      type: "reasoning",
      text: "The policy names the limit.",
      providerMetadata: { anthropic: { signature: "signed" } },
    });
    const script = [
      // A finding past save_finding's 500 characters, which the SDK refuses
      // before the tool runs, then the right one.
      call("save_finding", { text: "x".repeat(501), source: "Refunds" }),
      thinking,
      call("transfer_to_Writer", {}),
      call("write_report", { report: REPORT }),
    ];
    let next = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => script[next++],
    });
    const result = await runOpenAI({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      model,
      tools,
    });
    expect(result.lastAgent).toBe("Writer");
    // The Researcher had the same tools on each call, the handoff too, as
    // Anthropic binds its thinking to the tool list.
    const toolNames = (index: number) =>
      model.doGenerateCalls[index].tools?.map((entry) => entry.name);
    expect(toolNames(0)).toContain("transfer_to_Writer");
    expect(toolNames(1)).toEqual(toolNames(0));
    expect(toolNames(2)).toEqual(toolNames(0));
    expect(result.findings).toEqual([FINDING]);
    expect(result.report).toBe(REPORT);
    // Both tries at save_finding, the refused one too, and write_report;
    // the handoff isn't one of the 4 tools.
    expect(result.toolCalls).toBe(3);
    // The Writer got only write_report, and was made to call it.
    const writerCall = model.doGenerateCalls[3];
    expect(writerCall.tools?.map((entry) => entry.name)).toEqual([
      "write_report",
    ]);
    expect(writerCall.toolChoice).toEqual({
      type: "tool",
      toolName: "write_report",
    });
    // The Researcher's next call keeps its thinking; the Writer's, with
    // another prompt and tools, gets none, as Anthropic would refuse it.
    const hasReasoning = (index: number) =>
      model.doGenerateCalls[index].prompt.some(
        (message) =>
          message.role === "assistant" &&
          message.content.some((part) => part.type === "reasoning"),
      );
    expect(hasReasoning(2)).toBe(true);
    expect(hasReasoning(3)).toBe(false);
    // Each call counted once, with its cached tokens.
    expect(result.usage).toEqual({
      inputTokens: 4_000,
      outputTokens: 400,
      cacheReadTokens: 800,
      cacheWriteTokens: 0,
    });
    expect(result.dollars).toBeGreaterThan(0);
  });
});
