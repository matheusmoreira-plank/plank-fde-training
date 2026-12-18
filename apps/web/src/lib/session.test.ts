import { describe, expect, test } from "vitest";
import {
  type Completion,
  type Model,
  type Provider,
  UnansweredError,
  type Usage,
} from "@/lib/providers";
import { Session } from "@/lib/session";

// A provider that answers from a script and records every completion it
// was asked for, so the session can be tested without a network.
function fakeProvider(
  name: Provider["name"],
  models: Model[],
  answer: (completion: Completion) => { text: string[]; usage: Usage },
) {
  const asked: Completion[] = [];
  const provider: Provider = {
    name,
    models,
    efforts: ["low", "high"],
    async stream(completion, onText) {
      asked.push(structuredClone(completion));
      const { text, usage } = answer(completion);
      for (const chunk of text) onText(chunk);
      return usage;
    },
  };
  return { provider, asked };
}

const usage = { inputTokens: 1_000, outputTokens: 100 };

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

    await chat.send("Who approves refunds?", (text) => chunks.push(text));
    await chat.send("And their limit?", () => {});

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
    await chat.send("Who approves refunds?", () => {});
    fail = true;

    await expect(chat.send("And their limit?", () => {})).rejects.toThrow(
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

    await expect(chat.send("Hello?", () => {})).rejects.toThrow("sent no text");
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

    await expect(chat.send("Hello?", () => {})).rejects.toThrow(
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
    await chat.send("Who approves refunds?", () => {});

    chat.use(gpt.provider);
    await chat.send("And their limit?", () => {});

    expect(chat.model).toBe("mini");
    expect(gpt.asked[0].messages).toEqual([
      { role: "user", content: "Who approves refunds?" },
      { role: "assistant", content: "Ask Finance." },
      { role: "user", content: "And their limit?" },
    ]);
  });

  test("prices each turn by the model that answered it", async () => {
    const chat = session();
    await chat.send("One", () => {});
    chat.use(claude.provider, "small");
    await chat.send("Two", () => {});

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
    await chat.send("One", () => {});
    chat.use(claude.provider, "claude-preview-x");
    await chat.send("Two", () => {});

    const cost = chat.cost();
    expect(cost.unpriced).toEqual(["claude-preview-x"]);
    expect(cost.dollars).toBeCloseTo(0.006, 10);
    expect(cost.inputTokens).toBe(2_000);
  });
});
