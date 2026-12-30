import { beforeEach, describe, expect, test, vi } from "vitest";
import { createAnthropic } from "@ai-sdk/anthropic";
import type { UIMessage } from "ai";
import type { MockLanguageModelV4 } from "ai/test";
import { query } from "@/lib/db";
import { loadConversation, saveConversation } from "@/lib/history";
import { addVersion, seedPrompt, setShares } from "@/lib/prompts";
import { resetRateLimits } from "@/lib/rate-limit";
import { maxDuration, POST } from "./route";
import { errorResponse } from "./types";

// The route runs on a mock model: the Anthropic adapter returns one that
// writes a fixed reply, and the config has a key, so no request leaves.
vi.mock("@ai-sdk/anthropic", async () => {
  const { simulateReadableStream } = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "text-1" },
          { type: "text-delta", id: "text-1", delta: "Hello." },
          { type: "text-end", id: "text-1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: {
              inputTokens: {
                total: 3,
                noCache: 3,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: { total: 2, text: 2, reasoning: undefined },
            },
          },
        ],
      }),
    }),
  });
  return { createAnthropic: () => () => model };
});

// cookies() needs a request scope, which a unit test doesn't have. These
// requests carry no visitor cookie, as a curl wouldn't, so no memory is read,
// unless a test sets one.
const visitor = vi.hoisted(() => ({ id: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "visitor" && visitor.id ? { value: visitor.id } : undefined,
  })),
}));

// after() needs a request scope too: it keeps the callback for the test to
// run, as Next.js would once the response is done.
const pending = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn((callback: () => unknown) => {
    pending.push(callback);
  }),
}));

vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...actual.config,
      anthropicApiKey: "test-key",
      chat: { provider: "anthropic", model: undefined },
    },
  };
});

function post(body: string) {
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  );
}

const hello = {
  id: "m1",
  role: "user",
  parts: [{ type: "text", text: "Hello" }],
};

// Every request here is anonymous, so they share one bucket.
beforeEach(() => {
  resetRateLimits();
  visitor.id = undefined;
  pending.length = 0;
});

describe("/api/chat", () => {
  test("POST starts from the server's copy, so a conversation's WhatsApp turns reach the model, and keeps the reply", async () => {
    visitor.id = crypto.randomUUID();
    const id = crypto.randomUUID();
    await saveConversation(id, `visitor:${visitor.id}`, [
      hello as UIMessage,
      {
        id: "SM-1",
        role: "user",
        parts: [{ type: "text", text: "Sent from WhatsApp: order SO-58214" }],
        metadata: { channel: "whatsapp" },
      },
    ]);
    const model = createAnthropic({ apiKey: "x" })("claude");
    const before = (model as MockLanguageModelV4).doStreamCalls.length;

    // The browser sends only its own older message and the new question.
    const response = await post(
      JSON.stringify({
        id,
        messages: [
          hello,
          {
            id: "m2",
            role: "user",
            parts: [{ type: "text", text: "And now?" }],
          },
        ],
      }),
    );
    await response.text();

    const prompt = JSON.stringify(
      (model as MockLanguageModelV4).doStreamCalls[before].prompt,
    );
    expect(prompt).toContain("Sent from WhatsApp: order SO-58214");
    expect(prompt).toContain("And now?");
    for (const task of pending) await task();
    const saved = await loadConversation(id, `visitor:${visitor.id}`);
    expect(saved?.map((message) => message.id).slice(0, 3)).toEqual([
      "m1",
      "SM-1",
      "m2",
    ]);
    expect(saved).toHaveLength(4);
  });

  test("POST twice in a row keeps each reply once, as the browser and the server share its id", async () => {
    visitor.id = crypto.randomUUID();
    const id = crypto.randomUUID();
    const first = await post(JSON.stringify({ id, messages: [hello] }));
    const start = (await first.text())
      .split("\n\n")
      .map((event) => event.replace(/^data: /, ""))
      .find((event) => event.includes('"type":"start"'));
    const replyId = JSON.parse(start ?? "{}").messageId as string;
    expect(replyId).toMatch(/^[0-9a-f-]{36}$/);
    for (const task of pending.splice(0)) await task();

    // The browser sends its copy, with the reply under the id it was given.
    const second = await post(
      JSON.stringify({
        id,
        messages: [
          hello,
          {
            id: replyId,
            role: "assistant",
            parts: [{ type: "text", text: "Hello." }],
          },
          { id: "m2", role: "user", parts: [{ type: "text", text: "Thanks" }] },
        ],
      }),
    );
    await second.text();
    for (const task of pending.splice(0)) await task();

    const saved = await loadConversation(id, `visitor:${visitor.id}`);
    expect(saved?.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(saved?.[1].id).toBe(replyId);
  });

  test("POST with another person's conversation id neither reads nor overwrites it", async () => {
    const id = crypto.randomUUID();
    await saveConversation(id, "visitor:someone-else", [hello as UIMessage]);
    visitor.id = crypto.randomUUID();

    const response = await post(
      JSON.stringify({
        id,
        messages: [
          { id: "x1", role: "user", parts: [{ type: "text", text: "Hi" }] },
        ],
      }),
    );
    await response.text();
    for (const task of pending) await task();

    expect(await loadConversation(id, "visitor:someone-else")).toEqual([hello]);
  });

  test("POST streams the reply as a UI message stream", async () => {
    const response = await post(
      JSON.stringify({ id: "conversation-1", messages: [hello] }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const text = await response.text();
    expect(text).toContain('"type":"text-delta"');
    expect(text).toContain('"delta":"Hello."');
    expect(text.trimEnd().endsWith("data: [DONE]")).toBe(true);
  });

  test("POST traces the reply's call, charged to anonymous without a visitor", async () => {
    await query("delete from traces");
    await query("delete from prompts");

    const response = await post(
      JSON.stringify({ id: "conversation-1", messages: [hello] }),
    );
    await response.text();

    expect(
      await query("select tenant, name, prompt, input, output, ok from traces"),
    ).toEqual([
      {
        tenant: "anonymous",
        name: "chat",
        // Version 1, seeded from the code on the first request.
        prompt: "workbot/system@1",
        input: 3,
        output: 2,
        ok: true,
      },
    ]);
  });

  test("POST answers on the version the tenant's bucket picks, and traces it", async () => {
    await query("delete from traces");
    await query("delete from prompts");
    await seedPrompt("workbot/system", "You are WorkBot.");
    await addVersion("workbot/system", "You are WorkBot, briefly.", "Shorter");
    await setShares("workbot/system", { 2: 100 });

    const response = await post(
      JSON.stringify({ id: "conversation-1", messages: [hello] }),
    );
    await response.text();

    expect(await query("select prompt from traces")).toEqual([
      { prompt: "workbot/system@2" },
    ]);
  });

  test("POST answers a 21st message in a row with 429, saying when to try again", async () => {
    const body = JSON.stringify({ id: "conversation-1", messages: [hello] });
    for (let index = 0; index < 20; index++) {
      const response = await post(body);
      expect(response.status).toBe(200);
      await response.text();
    }

    const response = await post(body);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("15");
    expect(errorResponse.parse(await response.json())).toEqual({
      error:
        "That's more messages than WorkBot answers at once: up to 20 in a row, then one every 15 seconds. Try again in 15 seconds.",
      errors: {},
    });
  });

  test("POST answers 400 to a body that isn't JSON", async () => {
    const response = await post("{");

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "Body is not JSON",
    );
  });

  test("POST answers 400 to a body without an id", async () => {
    const response = await post(JSON.stringify({ messages: [hello] }));

    expect(response.status).toBe(400);
    const body = errorResponse.parse(await response.json());
    expect(body.error).toBe("Invalid chat request");
    expect(Object.keys(body.errors)).toEqual(["id"]);
  });

  test("POST answers 400 to a message without parts", async () => {
    const response = await post(
      JSON.stringify({
        id: "conversation-1",
        messages: [{ id: "m1", role: "user" }],
      }),
    );

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "The messages aren't valid: messages[0].parts: Invalid input: expected array, received undefined",
    );
  });

  test("gives a tool loop five minutes before Vercel stops it", () => {
    expect(maxDuration).toBe(300);
  });
});
