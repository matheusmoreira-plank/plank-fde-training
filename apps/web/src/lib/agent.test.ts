import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_LIMITS, runAgent } from "@/lib/agent";
import { tool, type ToolCall } from "@/lib/tool";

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

// One scripted step: the model's words, then any tool calls.
function step(text: string, ...calls: [string, object][]): GenerateResult {
  const content: Content[] = [];
  if (text) content.push({ type: "text", text });
  calls.forEach(([toolName, input], index) =>
    content.push({
      type: "tool-call",
      toolCallId: `call-${toolName}-${index}`,
      toolName,
      input: JSON.stringify(input),
    }),
  );
  return {
    content,
    finishReason: {
      unified: calls.length > 0 ? "tool-calls" : "stop",
      raw: undefined,
    },
    usage,
    warnings: [],
  };
}

function scripted(...steps: GenerateResult[]) {
  return new MockLanguageModelV4({ doGenerate: steps });
}

const lookup = tool({
  name: "lookup",
  access: "public",
  description: "Looks up a word.",
  input: z.object({ word: z.string() }),
  async run({ word }) {
    if (word === "boom") throw new Error("the dictionary is offline");
    return `${word}: a thing`;
  },
});

const finish = tool({
  name: "finish",
  access: "public",
  description: "Ends the task with the answer.",
  input: z.object({ answer: z.string() }),
  async run({ answer }) {
    return answer;
  },
});

const tools = [lookup, finish];

// The tool results the model received on a later call.
function resultsSent(model: MockLanguageModelV4, call: number) {
  return model.doGenerateCalls[call].prompt
    .filter((message) => message.role === "tool")
    .flatMap((message) => message.content);
}

describe("runAgent", () => {
  test("runs a tool, hands its result back, and ends when the done tool runs", async () => {
    const model = scripted(
      step("I'll look up the word first.", ["lookup", { word: "tram" }]),
      step("Now I can answer.", ["finish", { answer: "A tram is a thing." }]),
    );
    const thoughts: string[] = [];
    const seen: ToolCall[] = [];

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
      on: {
        thought: (text) => thoughts.push(text),
        tool: (call) => seen.push(call),
      },
    });

    expect(run.stopped).toBe("answered");
    expect(run.done?.result).toBe("A tram is a thing.");
    expect(run.steps).toBe(2);
    expect(run.usage).toEqual({ inputTokens: 200, outputTokens: 40 });
    expect(thoughts).toEqual([
      "I'll look up the word first.",
      "Now I can answer.",
    ]);
    expect(seen.map((call) => [call.name, call.result])).toEqual([
      ["lookup", "tram: a thing"],
      ["finish", "A tram is a thing."],
    ]);
    // The second call's prompt holds the first call's result.
    expect(resultsSent(model, 1)).toEqual([
      {
        type: "tool-result",
        toolCallId: "call-lookup-0",
        toolName: "lookup",
        output: { type: "text", value: "tram: a thing" },
      },
    ]);
    const system = model.doGenerateCalls[0].prompt[0];
    expect(system).toEqual({ role: "system", content: "You define words." });
  });

  test("hands a failing tool back as an error and goes on", async () => {
    const model = scripted(
      step("Looking it up.", ["lookup", { word: "boom" }]),
      step("The dictionary failed; I'll answer anyway.", [
        "finish",
        { answer: "Unknown." },
      ]),
    );

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "What is boom?",
      tools,
      done: "finish",
    });

    expect(run.stopped).toBe("answered");
    expect(run.calls[0]).toMatchObject({ name: "lookup", failed: true });
    expect(resultsSent(model, 1)).toEqual([
      {
        type: "tool-result",
        toolCallId: "call-lookup-0",
        toolName: "lookup",
        output: {
          type: "error-text",
          value: "lookup failed: the dictionary is offline",
        },
      },
    ]);
  });

  test("hands back a call to an unknown tool, or with bad input, as an error", async () => {
    const model = scripted(
      step(
        "Trying two things.",
        ["search", { q: "tram" }],
        ["lookup", { word: 3 }],
      ),
      step("Done.", ["finish", { answer: "A tram." }]),
    );

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
    });

    expect(run.stopped).toBe("answered");
    const results = resultsSent(model, 1);
    expect(results).toHaveLength(2);
    expect(
      results.map((part) => part.type === "tool-result" && part.output.type),
    ).toEqual(["error-text", "error-text"]);
    expect(JSON.stringify(results[0])).toContain(
      'There is no tool named \\"search\\"',
    );
    expect(JSON.stringify(results[1])).toContain("doesn't match its schema");
  });

  test("runs nothing after the done tool succeeds", async () => {
    const model = scripted(
      step(
        "Finishing.",
        ["finish", { answer: "A tram." }],
        ["lookup", { word: "late" }],
      ),
    );
    const seen: string[] = [];

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
      on: { tool: (call) => seen.push(call.name) },
    });

    expect(run.done?.result).toBe("A tram.");
    expect(seen).toEqual(["finish"]);
    expect(run.calls.map((call) => call.name)).toEqual(["finish"]);
  });

  test("ends when the model answers in text, without the done tool", async () => {
    const run = await runAgent({
      model: scripted(step("A tram is a thing.")),
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
    });

    expect(run).toMatchObject({
      stopped: "answered",
      text: "A tram is a thing.",
      done: undefined,
      steps: 1,
    });
  });

  test("stops at the step limit with what it has", async () => {
    const model = scripted(
      step("Once.", ["lookup", { word: "a" }]),
      step("Twice.", ["lookup", { word: "b" }]),
      step("Thrice.", ["lookup", { word: "c" }]),
    );

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "Define everything.",
      tools,
      done: "finish",
      limits: { steps: 2 },
    });

    expect(run.stopped).toBe("steps");
    expect(run.steps).toBe(2);
    expect(run.calls.map((call) => call.result)).toEqual([
      "a: a thing",
      "b: a thing",
    ]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
});

describe("limits", () => {
  test("stops once the run's cost reaches the dollar limit", async () => {
    // Claude Opus 5.5 at $4 in and $20 out per million tokens: each scripted
    // step, 100 in and 20 out, costs $0.0008.
    const model = new MockLanguageModelV4({
      modelId: "claude-opus-5-5",
      doGenerate: [
        step("One.", ["lookup", { word: "a" }]),
        step("Two.", ["lookup", { word: "b" }]),
        step("Three.", ["lookup", { word: "c" }]),
      ],
    });
    const spent: string[] = [];

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "Define everything.",
      tools,
      done: "finish",
      limits: { dollars: 0.001 },
      on: { spend: (_usage, id) => spent.push(id) },
    });

    expect(run.stopped).toBe("dollars");
    expect(run.steps).toBe(2);
    expect(run.dollars).toBeCloseTo(0.0016, 6);
    expect(run.calls.map((call) => call.result)).toEqual([
      "a: a thing",
      "b: a thing",
    ]);
    expect(spent).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
  });

  test("bills each step to the model that answered it", async () => {
    // A route whose first model, Haiku, was down: Opus answered, and says so.
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => ({
        ...step("Done.", ["finish", { answer: "Done." }]),
        response: { modelId: "claude-opus-5-5" },
      }),
    });
    const spent: string[] = [];
    const run = await runAgent({
      model,
      system: "You define words.",
      task: "Define nothing.",
      tools,
      done: "finish",
      on: { spend: (_usage, id) => spent.push(id) },
    });
    expect(spent).toEqual(["claude-opus-5-5"]);
    // 100 tokens in and 20 out at Opus's $4 and $20 a million, not Haiku's.
    expect(run.dollars).toBeCloseTo((100 * 4 + 20 * 20) / 1_000_000, 8);
  });

  test("counts what its tools spent on models of their own against the dollar limit", async () => {
    // $0.0008 a step, as above, and a tool whose own model call costs $0.0005.
    const model = new MockLanguageModelV4({
      modelId: "claude-opus-5-5",
      doGenerate: [
        step("One.", ["lookup", { word: "a" }]),
        step("Two.", ["lookup", { word: "b" }]),
      ],
    });
    let toolDollars = 0;
    const costly = tool({
      name: "lookup",
      access: "public",
      description: "Looks up a word with a model of its own.",
      input: z.object({ word: z.string() }),
      async run({ word }) {
        toolDollars += 0.0005;
        return `${word}: a thing`;
      },
    });

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "Define everything.",
      tools: [costly, finish],
      done: "finish",
      limits: { dollars: 0.001 },
      toolDollars: () => toolDollars,
    });

    // $0.0008 of its own and $0.0005 in its tool reach the $0.001 limit
    // after one step, where its own calls alone would take 2.
    expect(run.stopped).toBe("dollars");
    expect(run.steps).toBe(1);
    expect(run.dollars).toBeCloseTo(0.0008, 6);
  });

  test("stops a model call that runs past the deadline", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: ({ abortSignal }) =>
        new Promise((_, reject) => {
          abortSignal?.addEventListener("abort", () =>
            reject(abortSignal.reason),
          );
        }),
    });

    const started = Date.now();
    const run = await runAgent({
      model,
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
      limits: { seconds: 0.05 },
    });

    expect(run.stopped).toBe("time");
    expect(run.steps).toBe(1);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  test("stops at the deadline when its timer fires before the clock gets there", async () => {
    // A frozen clock never reaches the deadline, as a timer that fires a
    // millisecond early finds it.
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const model = new MockLanguageModelV4({
        doGenerate: ({ abortSignal }) =>
          new Promise((_, reject) => {
            abortSignal?.addEventListener("abort", () =>
              reject(abortSignal.reason),
            );
          }),
      });

      const run = await runAgent({
        model,
        system: "You define words.",
        task: "What is a tram?",
        tools,
        done: "finish",
        limits: { seconds: 0.05 },
      });

      expect(run.stopped).toBe("time");
    } finally {
      now.mockRestore();
    }
  });

  test("stops waiting for a tool that runs past the deadline", async () => {
    const stuck = tool({
      name: "lookup",
      access: "public",
      description: "Looks up a word, slowly.",
      input: z.object({ word: z.string() }),
      run: () => new Promise<string>(() => {}),
    });

    const run = await runAgent({
      model: scripted(step("Looking it up.", ["lookup", { word: "tram" }])),
      system: "You define words.",
      task: "What is a tram?",
      tools: [stuck, finish],
      done: "finish",
      limits: { seconds: 0.05 },
    });

    expect(run.stopped).toBe("time");
    expect(run.text).toBe("Looking it up.");
    expect(run.calls).toEqual([]);
  });

  test("checks the clock before each model call", async () => {
    // The tool finishes at once but moves the clock past the deadline, so
    // only the check before the next call can stop the run.
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const late = tool({
      name: "lookup",
      access: "public",
      description: "Looks up a word.",
      input: z.object({ word: z.string() }),
      async run() {
        clock.mockReturnValue(start + 60_000);
        return "found";
      },
    });
    const model = scripted(
      step("Once.", ["lookup", { word: "a" }]),
      step("Twice.", ["lookup", { word: "b" }]),
    );

    const run = await runAgent({
      model,
      system: "You define words.",
      task: "Define two words.",
      tools: [late, finish],
      done: "finish",
      limits: { seconds: 30 },
    });
    clock.mockRestore();

    expect(run.stopped).toBe("time");
    expect(run.calls.map((call) => call.result)).toEqual(["found"]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("starts no tool after the deadline", async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const ran: string[] = [];
    const late = tool({
      name: "lookup",
      access: "public",
      description: "Looks up a word.",
      input: z.object({ word: z.string() }),
      async run({ word }) {
        ran.push(word);
        clock.mockReturnValue(start + 60_000);
        return "found";
      },
    });

    const run = await runAgent({
      model: scripted(
        step(
          "Two at once.",
          ["lookup", { word: "a" }],
          ["lookup", { word: "b" }],
        ),
      ),
      system: "You define words.",
      task: "Define two words.",
      tools: [late, finish],
      done: "finish",
      limits: { seconds: 30 },
    });
    clock.mockRestore();

    expect(run.stopped).toBe("time");
    expect(ran).toEqual(["a"]);
  });

  test("prices a gateway model id as the bare id", async () => {
    const run = await runAgent({
      model: new MockLanguageModelV4({
        modelId: "openai/gpt-5.4-mini",
        doGenerate: [step("Done.")],
      }),
      system: "You define words.",
      task: "What is a tram?",
      tools,
      done: "finish",
    });

    // 100 in and 20 out at $0.75 and $4.50 per million tokens.
    expect(run.dollars).toBeCloseTo(0.000165, 9);
  });

  test("has defaults of 15 steps, $0.50 and 120 seconds", () => {
    expect(DEFAULT_LIMITS).toEqual({ steps: 15, dollars: 0.5, seconds: 120 });
  });
});
