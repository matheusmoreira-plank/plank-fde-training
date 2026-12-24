import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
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
// requests carry no visitor cookie, as a curl wouldn't, so no memory is read.
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => undefined })),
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
});

describe("/api/chat", () => {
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
