import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import {
  type Completion,
  type Model,
  type Provider,
  type ToolCall,
  UnansweredError,
  type Usage,
} from "@/lib/providers";
import { Session, type SessionCall } from "@/lib/session";
import { tool } from "@/lib/tool";

// A provider that answers from a script and records every completion it
// was asked for, so the session can be tested without a network.
function fakeProvider(
  name: Provider["name"],
  models: Model[],
  answer: (completion: Completion) => {
    text: string[];
    usage: Usage[];
    calls?: ToolCall[];
  },
) {
  const asked: Completion[] = [];
  const provider: Provider = {
    name,
    models,
    small: models.at(-1)?.id ?? "",
    efforts: ["low", "high"],
    async stream(completion, events) {
      // The tools hold functions, which structuredClone can't copy.
      const { tools, ...rest } = completion;
      asked.push({ ...structuredClone(rest), ...(tools && { tools }) });
      const { text, usage, calls = [] } = answer(completion);
      for (const call of calls) events.tool?.(call);
      for (const chunk of text) events.text(chunk);
      return usage;
    },
  };
  return { provider, asked };
}

// One request's usage; a turn without tools makes one request.
const usage = [{ inputTokens: 1_000, outputTokens: 100 }];

// For turns whose streamed text the test doesn't read.
const quiet = { text: () => {} };

const claude = fakeProvider(
  "anthropic",
  [
    { id: "big", price: { input: 4, output: 20 } },
    { id: "small", price: { input: 1, output: 5 } },
  ],
  () => ({ text: ["Ask ", "Finance."], usage }),
);

function session(provider: Provider = claude.provider) {
  return new Session({
    provider,
    system: "You are WorkBot.",
    settings: { maxTokens: 512, effort: "low" },
  });
}

describe("Session", () => {
  test("starts on the provider's default model", () => {
    expect(session().model).toBe("big");
  });

  test("streams the reply and keeps both messages for the next turn", async () => {
    const { provider, asked } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => ({ text: ["Ask ", "Finance."], usage }),
    );
    const chat = session(provider);
    const chunks: string[] = [];

    await chat.send("Who approves refunds?", {
      text: (text) => void chunks.push(text),
    });
    await chat.send("And their limit?", quiet);

    expect(chunks).toEqual(["Ask ", "Finance."]);
    expect(asked[1]).toEqual({
      model: "big",
      system: "You are WorkBot.",
      maxTokens: 512,
      effort: "low",
      messages: [
        { role: "user", content: "Who approves refunds?" },
        { role: "assistant", content: "Ask Finance." },
        { role: "user", content: "And their limit?" },
      ],
    });
    expect(chat.messages).toHaveLength(4);
  });

  test("leaves the history and the cost unchanged when a turn fails", async () => {
    let fail = false;
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => {
        if (fail) throw new Error("Overloaded");
        return { text: ["Ask Finance."], usage };
      },
    );
    const chat = session(provider);
    await chat.send("Who approves refunds?", quiet);
    fail = true;

    await expect(chat.send("And their limit?", quiet)).rejects.toThrow(
      "Overloaded",
    );
    expect(chat.messages.map((message) => message.content)).toEqual([
      "Who approves refunds?",
      "Ask Finance.",
    ]);
    expect(chat.turns).toHaveLength(1);
  });

  test("counts a reply with no text but keeps it out of the history", async () => {
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => ({ text: [], usage }),
    );
    const chat = session(provider);

    await expect(chat.send("Hello?", quiet)).rejects.toThrow("sent no text");
    expect(chat.messages).toEqual([]);
    expect(chat.cost().outputTokens).toBe(100);
  });

  test("counts a declined reply but keeps it out of the history", async () => {
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => {
        throw new UnansweredError("Claude declined to answer.", usage);
      },
    );
    const chat = session(provider);

    await expect(chat.send("Hello?", quiet)).rejects.toThrow(
      "Claude declined to answer.",
    );
    expect(chat.messages).toEqual([]);
    expect(chat.cost()).toMatchObject({
      inputTokens: 1_000,
      outputTokens: 100,
    });
  });

  test("continues the same conversation on another provider after use()", async () => {
    const gpt = fakeProvider(
      "openai",
      [{ id: "mini", price: { input: 0.75, output: 4.5 } }],
      () => ({ text: ["Finance sets it."], usage }),
    );
    const chat = session();
    await chat.send("Who approves refunds?", quiet);

    chat.use(gpt.provider);
    await chat.send("And their limit?", quiet);

    expect(chat.model).toBe("mini");
    expect(gpt.asked[0].messages).toEqual([
      { role: "user", content: "Who approves refunds?" },
      { role: "assistant", content: "Ask Finance." },
      { role: "user", content: "And their limit?" },
    ]);
  });

  test("prices each turn by the model that answered it", async () => {
    const chat = session();
    await chat.send("One", quiet);
    chat.use(claude.provider, "small");
    await chat.send("Two", quiet);

    // 1,000 input and 100 output tokens at $4/$20, then at $1/$5, per million.
    expect(chat.cost()).toEqual({
      inputTokens: 2_000,
      outputTokens: 200,
      dollars: expect.closeTo(0.006 + 0.0015, 10),
      unpriced: [],
    });
  });

  test("names a model without a published price instead of guessing", async () => {
    const chat = session();
    await chat.send("One", quiet);
    chat.use(claude.provider, "claude-preview-x");
    await chat.send("Two", quiet);

    const cost = chat.cost();
    expect(cost.unpriced).toEqual(["claude-preview-x"]);
    expect(cost.dollars).toBeCloseTo(0.006, 10);
    expect(cost.inputTokens).toBe(2_000);
  });

  test("prices a call recorded on another provider's model", () => {
    // A session on OpenAI, whose list doesn't hold Anthropic's models.
    const gpt = fakeProvider(
      "openai",
      [{ id: "gpt-x", price: { input: 2, output: 8 } }],
      () => ({ text: ["Hi."], usage }),
    );
    const chat = session(gpt.provider);
    // The research chain's specialist, routed to Anthropic's small model,
    // which the session's own list doesn't hold.
    chat.record(usage, "claude-haiku-5-5", { traced: true });
    expect(chat.turns.at(-1)?.provider).toBe("anthropic");
    const cost = chat.cost();
    expect(cost.unpriced).toEqual([]);
    // Haiku 5.5's $0.10 in and $0.50 out a million.
    expect(cost.dollars).toBeCloseTo((1_000 * 0.1 + 100 * 0.5) / 1_000_000, 10);
  });

  test("gives the provider its tools and passes each call on", async () => {
    const tools = [
      tool({
        name: "calculator",
        access: "public",
        description: "Evaluates an arithmetic expression.",
        input: z.object({ expression: z.string() }),
        run: async () => "4",
      }),
    ];
    const call: ToolCall = {
      name: "calculator",
      input: { expression: "2 + 2" },
      result: "4",
      failed: false,
    };
    const { provider, asked } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => ({ text: ["It is 4."], usage, calls: [call] }),
    );
    const chat = new Session({
      provider,
      system: "You are WorkBot.",
      settings: { maxTokens: 512, tools },
    });
    const calls: ToolCall[] = [];

    await chat.send("What is 2 + 2?", {
      ...quiet,
      tool: (made) => calls.push(made),
    });

    expect(asked[0].tools).toBe(tools);
    expect(calls).toEqual([call]);
    // The calls stay out of the history; the answer they led to stays in.
    expect(chat.messages.map((message) => message.content)).toEqual([
      "What is 2 + 2?",
      "It is 4.",
    ]);
  });

  test("prices each request of a turn on its own", async () => {
    // Two requests of 60,000 prompt tokens each: neither is over the
    // 100,000-token long-prompt threshold, though together they are.
    const { provider } = fakeProvider(
      "anthropic",
      [
        {
          id: "small",
          price: {
            input: 0.1,
            output: 0.5,
            longPrompt: { above: 100_000, input: 0.5, output: 2.5 },
          },
        },
      ],
      () => ({
        text: ["Done."],
        usage: [
          { inputTokens: 60_000, outputTokens: 0 },
          { inputTokens: 60_000, outputTokens: 0 },
        ],
      }),
    );
    const chat = session(provider);

    await chat.send("Go", quiet);

    expect(chat.cost()).toMatchObject({
      inputTokens: 120_000,
      dollars: expect.closeTo(0.012, 10),
    });
  });

  test("records a chain's calls on their own models, and remembers its answer", () => {
    const chat = session();

    chat.record([{ inputTokens: 1_000, outputTokens: 100 }], "small");
    chat.remember("Refund limit?", "Up to $500 [1].");

    // 1,000 input and 100 output tokens at $1/$5 per million.
    expect(chat.cost().dollars).toBeCloseTo(0.0015, 10);
    expect(chat.turns[0].model).toBe("small");
    expect(chat.messages).toEqual([
      { role: "user", content: "Refund limit?" },
      { role: "assistant", content: "Up to $500 [1]." },
    ]);
  });
});

describe("Session's traces", () => {
  function tracedSession(provider: Provider) {
    const calls: SessionCall[] = [];
    const chat = new Session({
      provider,
      system: "You are WorkBot.",
      settings: { maxTokens: 512 },
      trace: (call) => calls.push(call),
    });
    return { chat, calls };
  }

  test("traces each request of a turn, timed when it was the only one", async () => {
    const one = tracedSession(claude.provider);
    await one.chat.send("Who approves refunds?", quiet);
    expect(one.calls).toEqual([
      {
        name: "chat",
        model: "big",
        usage: usage[0],
        ms: expect.any(Number),
        error: undefined,
      },
    ]);

    // 2 rounds of tool calls: each request is its own trace, untimed.
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => ({ text: ["Done."], usage: [usage[0], usage[0]] }),
    );
    const two = tracedSession(provider);
    await two.chat.send("Multiply twice.", quiet);
    expect(two.calls.map((call) => call.ms)).toEqual([null, null]);
  });

  test("traces a failed turn, billed or not", async () => {
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => {
        throw new Error("Connection reset");
      },
    );
    const { chat, calls } = tracedSession(provider);

    await expect(chat.send("Hello?", quiet)).rejects.toThrow();

    expect(calls).toEqual([
      {
        name: "chat",
        model: "big",
        usage: { inputTokens: 0, outputTokens: 0 },
        ms: expect.any(Number),
        error: new Error("Connection reset"),
      },
    ]);
    expect(chat.cost().dollars).toBe(0);
  });

  test("fails a turn in a rehearsed outage before the network, traced", async () => {
    vi.stubEnv("OUTAGE", "anthropic");
    vi.resetModules();
    const { Session: Fresh } = await import("@/lib/session");
    const { provider, asked } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => ({ text: ["Never."], usage }),
    );
    const calls: SessionCall[] = [];
    const chat = new Fresh({
      provider,
      system: "You are WorkBot.",
      settings: { maxTokens: 512 },
      trace: (call) => calls.push(call),
    });

    await expect(chat.send("Hello?", quiet)).rejects.toThrow(
      "Simulated outage of big",
    );
    expect(asked).toEqual([]);
    expect(calls).toEqual([
      expect.objectContaining({
        name: "chat",
        model: "big",
        error: expect.objectContaining({ message: "Simulated outage of big" }),
      }),
    ]);
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test("traces a response that failed after it was billed as one failed call", () => {
    const { chat, calls } = tracedSession(claude.provider);
    const crashed = Object.assign(new Error("The model crashed."), {
      code: "server_error",
    });
    chat.recordFailure(
      new UnansweredError("The model crashed.", [usage[0]], {
        cause: crashed,
        lastFailed: true,
      }),
      "big",
    );
    expect(calls).toEqual([
      expect.objectContaining({
        model: "big",
        usage: usage[0],
        error: crashed,
      }),
    ]);
    expect(chat.cost().dollars).toBeGreaterThan(0);
  });

  test("traces a declined reply as its billed request, failed", async () => {
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => {
        throw new UnansweredError("Claude declined to answer.", usage);
      },
    );
    const { chat, calls } = tracedSession(provider);

    await expect(chat.send("Hello?", quiet)).rejects.toThrow();

    expect(calls).toEqual([
      {
        name: "chat",
        model: "big",
        usage: usage[0],
        ms: expect.any(Number),
        error: expect.objectContaining({ name: "UnansweredError" }),
      },
    ]);
  });

  test("traces a round that failed after a billed one as a call of its own", async () => {
    // The first round called a tool and was billed; the second request
    // failed before it returned any usage.
    const reset = new Error("Connection reset");
    const { provider } = fakeProvider(
      "anthropic",
      [{ id: "big", price: { input: 4, output: 20 } }],
      () => {
        throw new UnansweredError(reset.message, usage, { cause: reset });
      },
    );
    const { chat, calls } = tracedSession(provider);

    await expect(chat.send("Multiply twice.", quiet)).rejects.toThrow();

    expect(calls).toEqual([
      {
        name: "chat",
        model: "big",
        usage: usage[0],
        ms: null,
        error: undefined,
      },
      {
        name: "chat",
        model: "big",
        usage: { inputTokens: 0, outputTokens: 0 },
        ms: null,
        error: reset,
      },
    ]);
    expect(chat.cost().inputTokens).toBe(1_000);
  });

  test("traces a command's calls under its name, and not calls traced already", () => {
    const { chat, calls } = tracedSession(claude.provider);

    chat.record([usage[0]], "small", { name: "research" });
    chat.record([usage[0]], "small", { traced: true });

    expect(calls).toEqual([
      expect.objectContaining({ name: "research", model: "small", ms: null }),
    ]);
    // Both count in /cost.
    expect(chat.cost().inputTokens).toBe(2_000);
  });

  test("traces a command's failed calls, billed or not", () => {
    const { chat, calls } = tracedSession(claude.provider);
    const declined = new UnansweredError("Claude declined to answer.", usage);
    const down = new Error("Overloaded.");

    chat.recordFailure(declined, "small", { name: "research" });
    chat.recordFailure(down, "small", { name: "research" });

    expect(calls).toEqual([
      {
        name: "research",
        model: "small",
        usage: usage[0],
        ms: null,
        error: declined,
      },
      {
        name: "research",
        model: "small",
        usage: { inputTokens: 0, outputTokens: 0 },
        ms: null,
        error: down,
      },
    ]);
    // The declined call was billed, and counts.
    expect(chat.cost().inputTokens).toBe(1_000);
  });
});
