import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { runAgent } from "@/lib/agent";
import { tool, type ToolCall } from "@/lib/tools";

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
  description: "Looks up a word.",
  input: z.object({ word: z.string() }),
  async run({ word }) {
    if (word === "boom") throw new Error("the dictionary is offline");
    return `${word}: a thing`;
  },
});

const finish = tool({
  name: "finish",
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
