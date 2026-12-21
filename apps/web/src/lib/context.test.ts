import type { UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import {
  compact,
  fitContext,
  sizeOf,
  summaryNote,
  transcriptOf,
} from "@/lib/context";

function said(id: string, role: "user" | "assistant", text: string): UIMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

// A turn: the person's message and WorkBot's reply, each about `tokens` long.
function turn(n: number, tokens = 100): UIMessage[] {
  return [
    said(`u${n}`, "user", `Question ${n}. ${"q".repeat(tokens * 4)}`),
    said(`a${n}`, "assistant", `Answer ${n}. ${"a".repeat(tokens * 4)}`),
  ];
}

// A reply that read a page: the call and its long result sit in one message.
function pageRead(n: number, characters: number): UIMessage {
  return {
    id: `p${n}`,
    role: "assistant",
    parts: [
      {
        type: "tool-read_url",
        toolCallId: `call-${n}`,
        state: "output-available",
        input: { url: `https://example.com/${n}` },
        output: `Page ${n}: ${"x".repeat(characters)}`,
      },
      { type: "text", text: `Read page ${n}.` },
    ],
  };
}

const ids = (messages: readonly UIMessage[]) =>
  messages.map((message) => message.id);

describe("sizeOf", () => {
  test("counts about 4 characters a token", () => {
    expect(sizeOf(said("u1", "user", "x".repeat(400)))).toBe(100);
  });

  test("counts a tool call's input and result", () => {
    expect(sizeOf(pageRead(1, 8_000))).toBeGreaterThan(2_000);
  });
});

describe("fitContext", () => {
  test("leaves a history within the budget untouched", () => {
    const messages = [...turn(1), ...turn(2)];

    const { kept, dropped } = fitContext(messages, 1_000);

    expect(kept).toEqual(messages);
    expect(dropped).toEqual([]);
  });

  test("over the budget, keeps the first message and the latest turns", () => {
    const messages = [...turn(1), ...turn(2), ...turn(3), ...turn(4)];

    const { kept, dropped } = fitContext(messages, 450);

    expect(ids(kept)).toEqual(["u1", "u4", "a4"]);
    expect(ids(dropped)).toEqual(["a1", "u2", "a2", "u3", "a3"]);
  });

  test("counts a large tool result, so a page read pushes the history out", () => {
    const messages = [
      ...turn(1, 10),
      said("u2", "user", "Read the page."),
      pageRead(2, 8_000),
      ...turn(3, 10),
    ];

    const { kept, dropped } = fitContext(messages, 1_000);

    expect(ids(kept)).toEqual(["u1", "u3", "a3"]);
    expect(ids(dropped)).toEqual(["a1", "u2", "p2"]);
  });

  test("cuts between turns, so a reply never stays without its question", () => {
    const messages = [...turn(1), ...turn(2), ...turn(3)];
    const [u1, , , a2, u3, a3] = messages;
    // Room for the first message, the newest turn and a2, but not u2 too.
    const budget = [u1, u3, a3, a2].reduce((sum, m) => sum + sizeOf(m), 0);

    const { kept, dropped } = fitContext(messages, budget);

    expect(ids(kept)).toEqual(["u1", "u3", "a3"]);
    expect(ids(dropped)).toEqual(["a1", "u2", "a2"]);
  });

  test("keeps the newest turn even when it alone is over the budget", () => {
    const messages = [...turn(1), ...turn(2), ...turn(3, 1_000)];

    const { kept } = fitContext(messages, 500);

    expect(ids(kept)).toEqual(["u1", "u3", "a3"]);
  });
});

describe("transcriptOf", () => {
  test("cuts each tool result to 500 characters", () => {
    const transcript = transcriptOf([pageRead(1, 8_000)]);

    expect(transcript).toContain(
      '[read_url {"url":"https://example.com/1"} → Page 1: ',
    );
    expect(transcript.length).toBeLessThan(700);
  });

  test("past its budget, keeps the newest part and says the rest is left out", () => {
    const transcript = transcriptOf([...turn(1), ...turn(2), ...turn(3)], 250);

    expect(transcript.startsWith("(Earlier messages are left out.)")).toBe(
      true,
    );
    expect(transcript).toContain("Answer 3.");
    expect(transcript).not.toContain("Question 1.");
  });
});

describe("transcriptOf, oversized", () => {
  test("keeps the start of a newest message that alone is over its budget", () => {
    const huge = said(
      "u9",
      "user",
      `Remember the badge reader. ${"z".repeat(5_000)}`,
    );

    const transcript = transcriptOf([...turn(1), huge], 250);

    expect(transcript.startsWith("(Earlier messages are left out.)")).toBe(
      true,
    );
    expect(transcript).toContain("The person: Remember the badge reader.");
    expect(transcript.length).toBeLessThan(1_100);
  });

  test("says nothing is left out when the only message is cut to fit", () => {
    const huge = said(
      "u9",
      "user",
      `Remember the badge reader. ${"z".repeat(5_000)}`,
    );

    const transcript = transcriptOf([huge], 250);

    expect(
      transcript.startsWith("The person: Remember the badge reader."),
    ).toBe(true);
  });
});

describe("compact", () => {
  function summarizer(text: string) {
    return new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 5, text: 5, reasoning: undefined },
        },
        warnings: [],
      }),
    });
  }

  test("summarizes only what was dropped", async () => {
    const model = summarizer("The person asked questions 1 to 3.");
    const messages = [...turn(1), ...turn(2), ...turn(3), ...turn(4)];

    const { messages: kept, summary } = await compact(model, messages, 450);

    expect(ids(kept)).toEqual(["u1", "u4", "a4"]);
    expect(summary).toBe("The person asked questions 1 to 3.");
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("Question 2.");
    expect(prompt).toContain("Answer 3.");
    expect(prompt).not.toContain("Question 1.");
    expect(prompt).not.toContain("Question 4.");
    expect(prompt).toContain("under 150 words");
  });

  test("passes the request's abort signal to the summary", async () => {
    const model = summarizer("A summary.");
    const controller = new AbortController();

    await compact(
      model,
      [...turn(1), ...turn(2), ...turn(3), ...turn(4)],
      450,
      controller.signal,
    );

    expect(model.doGenerateCalls[0].abortSignal).toBe(controller.signal);
  });

  test("calls no model for a history within the budget", async () => {
    const model = summarizer("unused");

    const { messages, summary } = await compact(model, turn(1), 1_000);

    expect(ids(messages)).toEqual(["u1", "a1"]);
    expect(summary).toBeUndefined();
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});

describe("summaryNote", () => {
  test("says the summary is an account, not the person's words", () => {
    expect(summaryNote("The person read three pages.")).toBe(
      "Earlier in this conversation (a summary of messages no longer shown, written by an assistant, not the person's own words; their first message is still above): The person read three pages.",
    );
  });
});
