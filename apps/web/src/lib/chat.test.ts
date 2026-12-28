import { APICallError, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { after } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { CHAT_FAILURE, chatTools, learn, streamChat } from "@/lib/chat";
import { query } from "@/lib/db";
import { listMemories, remember } from "@/lib/memory";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";
import { employeeTools } from "@/lib/tools";

// after() needs a Next.js request scope, which a unit test doesn't have: it
// keeps the callback for the test to run, as Next.js would once the response
// is done.
const pending: (() => unknown)[] = [];
vi.mock("next/server", () => ({
  after: vi.fn((callback: () => unknown) => {
    pending.push(callback);
  }),
}));

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

function finish(reason: "stop" | "tool-calls"): StreamPart {
  return {
    type: "finish",
    finishReason: { unified: reason, raw: undefined },
    usage,
  };
}

// One step of a scripted model: a tool call, after any parts given, or a
// reply's text.
function toolStep(
  name: string,
  input: object,
  before: StreamPart[] = [],
): StreamResult {
  return stream([
    ...before,
    {
      type: "tool-call",
      toolCallId: "call-1",
      toolName: name,
      input: JSON.stringify(input),
    },
    finish("tool-calls"),
  ]);
}

function textStep(text: string): StreamResult {
  return stream([
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: text },
    { type: "text-end", id: "text-1" },
    finish("stop"),
  ]);
}

function stream(chunks: StreamPart[]): StreamResult {
  return { stream: simulateReadableStream({ chunks }) };
}

const question = [
  {
    id: "m1",
    role: "user",
    parts: [{ type: "text", text: "What is 1234 * 5678?" }],
  },
];

// The UI message stream's chunks, as useChat reads them from the response.
async function chunksOf(response: Response) {
  const events = (await response.text()).split("\n\n").filter(Boolean);
  expect(events.at(-1)).toBe("data: [DONE]");
  return events
    .slice(0, -1)
    .map((event) => JSON.parse(event.replace(/^data: /, "")));
}

async function answer(model: MockLanguageModelV4) {
  const result = await streamChat(question, { model });
  if (!result.ok) throw new Error(result.error);
  return result.response;
}

describe("streamChat", () => {
  test("streams a tool call, its result and then the answer", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        // Reasoning and a provider's own part, which stay on the server.
        toolStep("calculator", { expression: "1234 * 5678" }, [
          {
            type: "custom",
            kind: "anthropic.message_start",
            providerMetadata: { anthropic: { id: "msg_1" } },
          },
          { type: "reasoning-start", id: "reasoning-1" },
          { type: "reasoning-delta", id: "reasoning-1", delta: "Multiply." },
          { type: "reasoning-end", id: "reasoning-1" },
        ]),
        textStep("It's **7,006,652**."),
      ],
    });

    const response = await answer(model);

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    const chunks = await chunksOf(response);
    expect(chunks.map((chunk) => chunk.type)).toEqual([
      "start",
      "start-step",
      "tool-input-available",
      "tool-output-available",
      "finish-step",
      "start-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish-step",
      "finish",
    ]);
    expect(chunks[2]).toMatchObject({
      toolCallId: "call-1",
      toolName: "calculator",
      input: { expression: "1234 * 5678" },
    });
    expect(chunks[3]).toMatchObject({
      toolCallId: "call-1",
      output: "7006652",
    });
    expect(chunks[7]).toMatchObject({ delta: "It's **7,006,652**." });

    // The model gets WorkBot's system prompt, alone and marked for
    // Anthropic's cache, and the result comes back to it.
    const [first, second] = model.doStreamCalls;
    expect(first.prompt[0]).toEqual({
      role: "system",
      content: SYSTEM_PROMPT,
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    });
    expect(first.prompt[1].role).not.toBe("system");
    expect(second.prompt.at(-1)).toMatchObject({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolName: "calculator",
          output: { type: "text", value: "7006652" },
        },
      ],
    });
  });

  test("sends a failed call to the model and to the page as an error", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        toolStep("calculator", { expression: "1 / 0" }),
        textStep("That has no answer."),
      ],
    });

    const chunks = await chunksOf(await answer(model));

    const failed = chunks.find((chunk) => chunk.type === "tool-output-error");
    expect(failed.errorText).toMatch(/^calculator failed: /);
    expect(model.doStreamCalls[1].prompt.at(-1)).toMatchObject({
      role: "tool",
      content: [
        {
          type: "tool-result",
          output: { type: "error-text", value: failed.errorText },
        },
      ],
    });
  });

  test("runs up to 8 steps, and the last may call no tool", async () => {
    const model = new MockLanguageModelV4({
      doStream: async (options) =>
        options.toolChoice?.type === "none"
          ? textStep("Here is what I found.")
          : toolStep("calculator", { expression: "1 + 1" }),
    });

    const chunks = await chunksOf(await answer(model));

    expect(model.doStreamCalls).toHaveLength(8);
    expect(model.doStreamCalls[6].toolChoice).toEqual({ type: "auto" });
    expect(model.doStreamCalls[7].toolChoice).toEqual({ type: "none" });
    expect(chunks.filter((chunk) => chunk.type === "start-step")).toHaveLength(
      8,
    );
    expect(chunks.at(-1)).toMatchObject({ type: "finish" });
  });

  test("goes on after a reply stopped between a tool's input and its result", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Hello.")] });

    const result = await streamChat(
      [
        ...question,
        {
          id: "m2",
          role: "assistant",
          parts: [
            { type: "text", text: "Let me work that out." },
            {
              type: "tool-calculator",
              toolCallId: "call-1",
              state: "input-available",
              input: { expression: "1234 * 5678" },
            },
          ],
        },
        { id: "m3", role: "user", parts: [{ type: "text", text: "Hello?" }] },
      ],
      { model },
    );
    if (!result.ok) throw new Error(result.error);

    expect((await chunksOf(result.response)).at(-1)).toEqual({
      type: "finish",
      finishReason: "stop",
    });
    // The call with no result is left out; the text around it stays.
    const prompt = model.doStreamCalls[0].prompt;
    expect(prompt.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(prompt)).not.toContain("call-1");
  });

  test("refuses a part the model can't take, such as a malformed file URL", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Hi.")] });

    const result = await streamChat(
      [
        {
          id: "m1",
          role: "user",
          parts: [
            { type: "file", mediaType: "image/png", url: "not a url" },
            { type: "text", text: "What is this?" },
          ],
        },
      ],
      { model },
    );

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(!result.ok && result.error).toMatch(
      /^The messages can't be sent to the model: /,
    );
    expect(model.doStreamCalls).toHaveLength(0);
  });

  test("refuses a message without parts before calling the model", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Hi.")] });

    const result = await streamChat([{ id: "m1", role: "user" }], { model });

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(!result.ok && result.error).toMatch(/parts/);
    expect(model.doStreamCalls).toHaveLength(0);
  });

  test("refuses a call to a tool WorkBot doesn't have", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Hi.")] });

    const result = await streamChat(
      [
        ...question,
        {
          id: "m2",
          role: "assistant",
          parts: [
            {
              type: "tool-delete_everything",
              toolCallId: "call-1",
              state: "output-available",
              input: {},
              output: "Deleted.",
            },
          ],
        },
      ],
      { model },
    );

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: "The messages call tools WorkBot doesn't have: delete_everything.",
    });
    expect(model.doStreamCalls).toHaveLength(0);
  });

  test("goes on with a saved conversation that called a tool the web chat no longer has", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Noted.")] });
    const saved = [
      {
        id: "m1",
        role: "user",
        parts: [
          { type: "text", text: "Remember that I'm on the finance team." },
        ],
      },
      {
        id: "m2",
        role: "assistant",
        parts: [
          {
            type: "tool-save_note",
            toolCallId: "call-1",
            state: "output-available",
            input: { title: "", body: "On the finance team." },
            output: "Saved note 1.",
          },
          { type: "text", text: "I'll remember that." },
        ],
      },
      {
        id: "m3",
        role: "user",
        parts: [{ type: "text", text: "Thanks!" }],
      },
    ];

    const result = await streamChat(saved, { model });
    if (!result.ok) throw new Error(result.error);
    await result.response.text();

    const prompt = JSON.stringify(model.doStreamCalls[0].prompt);
    expect(prompt).toContain("I'll remember that.");
    expect(prompt).not.toContain("save_note");
    expect(
      model.doStreamCalls[0].tools?.map((entry) => entry.name),
    ).not.toContain("save_note");
  });

  test("answers 503 when the provider has no key", async () => {
    // config reads the environment when it is imported, so the modules are
    // imported again after the key is cleared.
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.resetModules();
    const fresh = await import("@/lib/chat");

    const result = await fresh.streamChat(question);

    expect(result).toEqual({
      ok: false,
      status: 503,
      error:
        "claude-haiku-5-5 runs on Anthropic, and ANTHROPIC_API_KEY isn't set.",
    });
    vi.unstubAllEnvs();
  });
});

describe("chatTools", () => {
  test("holds the registry's tools, keyed by name", () => {
    const tools = employeeTools("brave-key");

    expect(Object.keys(chatTools(tools))).toEqual(
      tools.map((tool) => tool.name),
    );
    expect(chatTools(tools).calculator.description).toBe(
      tools.find((entry) => entry.name === "calculator")?.description,
    );
  });
});

describe("memory", () => {
  const visitor = "6c1f2e4a-1b2c-4d3e-8f90-123456789abc";
  const told = [
    {
      id: "m1",
      role: "user",
      parts: [
        {
          type: "text",
          text: "I'm on the finance team. Keep answers short. What's 2 + 2?",
        },
      ],
    },
  ];

  // The small model, answering extraction with the facts given.
  function extractor(memories: unknown[]) {
    return new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ memories }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
  }

  beforeEach(async () => {
    pending.length = 0;
    vi.mocked(after).mockClear();
    await query("delete from memories");
  });

  async function reply(
    options: Parameters<typeof streamChat>[1],
    messages: unknown = told,
  ) {
    const result = await streamChat(messages, options);
    if (!result.ok) throw new Error(result.error);
    await result.response.text();
  }

  test("puts what WorkBot remembers about the visitor in the instructions", async () => {
    await remember(visitor, [
      { kind: "preference", text: "The person wants short answers." },
    ]);
    const model = new MockLanguageModelV4({ doStream: [textStep("4.")] });

    await reply({ model, sideModel: extractor([]), visitor });

    // The memories follow in a second system message, after the cached
    // prompt, so they don't change its prefix.
    const [prompt, memory] = model.doStreamCalls[0].prompt;
    expect(prompt).toMatchObject({ role: "system", content: SYSTEM_PROMPT });
    expect(memory.role).toBe("system");
    expect(memory.content).toContain(
      "What you remember about the person from earlier conversations:\n- The person wants short answers.",
    );
    expect(memory).not.toHaveProperty("providerOptions.anthropic");
  });

  test("answers a turn whose models all failed with one sentence, and learns nothing", async () => {
    const down = new MockLanguageModelV4({
      doStream: async () => {
        throw new APICallError({
          message: "Overloaded: the provider's own words",
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode: 529,
        });
      },
    });
    const sideModel = extractor([]);
    // The AI SDK tries the call 3 times, with backoff, before the sentence
    // goes out: about 6 seconds.
    const result = await streamChat(told, {
      model: down,
      sideModel,
      visitor,
    });
    if (!result.ok) throw new Error(result.error);
    const body = await result.response.text();

    expect(body).toContain(CHAT_FAILURE);
    expect(body).not.toContain("the provider's own words");
    // A turn with no reply goes to no memory extraction.
    expect(pending).toHaveLength(0);
    expect(sideModel.doGenerateCalls).toHaveLength(0);
  });

  test("after the reply, extracts the exchange's facts and stores them", async () => {
    await remember(visitor, [
      { kind: "case", text: "The person owns the VPN rollout." },
    ]);
    const model = new MockLanguageModelV4({ doStream: [textStep("4.")] });
    const sideModel = extractor([
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);

    await reply({ model, sideModel, visitor });

    // Nothing is extracted until the response is done.
    expect(sideModel.doGenerateCalls).toHaveLength(0);
    expect(pending).toHaveLength(1);
    await pending[0]();

    const [call] = sideModel.doGenerateCalls;
    expect(JSON.stringify(call.prompt)).toContain(
      "The person: I'm on the finance team. Keep answers short. What's 2 + 2?",
    );
    expect(JSON.stringify(call.prompt)).toContain("WorkBot: 4.");
    expect(JSON.stringify(call.prompt)).toContain(
      "- The person owns the VPN rollout.",
    );
    expect((await listMemories(visitor)).map((entry) => entry.text)).toEqual([
      "The person owns the VPN rollout.",
      "The person works on the finance team.",
      "The person wants short answers.",
    ]);
  });

  test("reads and keeps nothing without a visitor", async () => {
    await remember(visitor, [
      { kind: "preference", text: "The person wants short answers." },
    ]);
    const model = new MockLanguageModelV4({ doStream: [textStep("4.")] });

    await reply({ model });

    const system = model.doStreamCalls[0].prompt.find(
      (message) => message.role === "system",
    );
    expect(system?.content).toBe(SYSTEM_PROMPT);
    expect(after).not.toHaveBeenCalled();
  });

  test("a failed extraction costs the memory, not the reply", async () => {
    const sideModel = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("overloaded");
      },
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    await learn(
      sideModel,
      visitor,
      { user: "I'm on the finance team.", assistant: "Noted." },
      [],
    );

    expect(await listMemories(visitor)).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "WorkBot couldn't extract memories:",
      expect.any(Error),
    );
    errors.mockRestore();
  });
});

describe("long conversations", () => {
  const long = "x".repeat(800);
  const history = [
    {
      id: "u1",
      role: "user",
      parts: [
        {
          type: "text",
          text: "I'm writing the Friday newsletter about Lisbon's trams.",
        },
      ],
    },
    ...[2, 3, 4].flatMap((n) => [
      {
        id: `a${n - 1}`,
        role: "assistant",
        parts: [{ type: "text", text: `Answer ${n - 1}. ${long}` }],
      },
      {
        id: `u${n}`,
        role: "user",
        parts: [{ type: "text", text: `Question ${n}. ${long}` }],
      },
    ]),
  ];

  function summarizer(text: string) {
    return new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
  }

  function sent(model: MockLanguageModelV4) {
    const { prompt } = model.doStreamCalls[0];
    return {
      // The system messages' text, the prompt's and the notes', together.
      system: prompt
        .flatMap((message) =>
          message.role === "system" ? [message.content] : [],
        )
        .join("\n\n"),
      texts: prompt
        .filter((message) => message.role !== "system")
        .map((message) => JSON.stringify(message.content)),
    };
  }

  test("sends the first message and the latest, with a summary of the rest", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Friday.")] });
    const sideModel = summarizer("The person asked questions 2 and 3.");

    const result = await streamChat(history, {
      model,
      sideModel,
      contextBudget: 400,
    });
    if (!result.ok) throw new Error(result.error);
    await result.response.text();

    const { system, texts } = sent(model);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Friday newsletter about Lisbon's trams");
    expect(texts[1]).toContain("Question 4.");
    expect(system).toContain(
      "Earlier in this conversation (a summary of messages no longer shown, written by an assistant, not the person's own words; their first message is still above): The person asked questions 2 and 3.",
    );
    expect(JSON.stringify(sideModel.doGenerateCalls[0].prompt)).toContain(
      "Question 3.",
    );
  });

  test("answers without a side task whose route can't be made", async () => {
    // Both side tasks routed to a provider with no key; the answer's still
    // can be made.
    vi.stubEnv("ROUTES", "summarize=openai/small extract=openai/small");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.resetModules();
    const fresh = await import("@/lib/chat");
    const model = new MockLanguageModelV4({ doStream: [textStep("Friday.")] });
    pending.length = 0;

    const result = await fresh.streamChat(history, {
      model,
      contextBudget: 400,
      visitor: "6c1f2e4a-1b2c-4d3e-8f90-123456789abc",
    });
    if (!result.ok) throw new Error(result.error);
    expect(await result.response.text()).toContain("Friday.");

    // The cut history went without a summary, and no memories were read.
    const { system } = sent(model);
    expect(system).not.toContain("Earlier in this conversation");
    expect(pending).toHaveLength(0);
    vi.unstubAllEnvs();
  });

  test("stops the summary when the person leaves, as the reply", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Friday.")] });
    const sideModel = summarizer("A summary.");
    const controller = new AbortController();

    const result = await streamChat(history, {
      model,
      sideModel,
      contextBudget: 400,
      abortSignal: controller.signal,
    });
    if (!result.ok) throw new Error(result.error);
    await result.response.text();

    expect(sideModel.doGenerateCalls[0].abortSignal).toBe(controller.signal);
  });

  test("a failed summary still gets a reply, from the messages that fit", async () => {
    const model = new MockLanguageModelV4({ doStream: [textStep("Friday.")] });
    const sideModel = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("overloaded");
      },
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await streamChat(history, {
      model,
      sideModel,
      contextBudget: 400,
    });
    if (!result.ok) throw new Error(result.error);
    await result.response.text();

    const { system, texts } = sent(model);
    expect(texts).toHaveLength(2);
    expect(system).toBe(SYSTEM_PROMPT);
    expect(errors).toHaveBeenCalledWith(
      "WorkBot couldn't summarize the earlier messages:",
      expect.any(Error),
    );
    errors.mockRestore();
  });
});
