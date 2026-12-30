import { beforeAll, describe, expect, test, vi } from "vitest";
import { maxDuration, POST } from "./route";
import { errorResponse, MAX_ELEMENTS } from "./types";
import { bearer } from "@/lib/fixtures/auth";

const ROOT = '{"op":"add","path":"/root","value":"page"}';

// The route runs on a mock model: the Anthropic adapter returns one that
// writes one patch, and the config has a key, so no request leaves.
vi.mock("@ai-sdk/anthropic", async () => {
  const { simulateReadableStream } = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "text-1" },
          { type: "text-delta", id: "text-1", delta: `${ROOT}\n` },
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

// Each request signs in as an agent, with a real key (src/lib/auth.ts).
let auth: Record<string, string> = {};
beforeAll(async () => {
  auth = await bearer("agent");
});

function post(body: string) {
  return POST(
    new Request("http://localhost/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body,
    }),
  );
}

async function fieldErrors(response: Response) {
  expect(response.status).toBe(400);
  const body = errorResponse.parse(await response.json());
  expect(body.error).toBe("Invalid page request");
  return body.errors;
}

describe("/api/generate", () => {
  test("POST streams the page's patches as text, from the body useUIStream sends", async () => {
    const response = await post(
      JSON.stringify({
        prompt: "An operations dashboard",
        context: {},
        currentSpec: { root: "", elements: {} },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect((await response.text()).trim()).toBe(ROOT);
  });

  test("POST answers 400 to a body that isn't JSON", async () => {
    const response = await post("{");

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "Body is not JSON",
    );
  });

  test("POST answers 400 to a blank prompt", async () => {
    const errors = await fieldErrors(
      await post(JSON.stringify({ prompt: " " })),
    );

    expect(Object.keys(errors)).toEqual(["prompt"]);
  });

  test("POST answers 400 to a page that isn't a spec", async () => {
    const errors = await fieldErrors(
      await post(
        JSON.stringify({
          prompt: "Make it a pie",
          currentSpec: { root: "page", elements: { page: { props: {} } } },
        }),
      ),
    );

    expect(Object.keys(errors)).toEqual(["currentSpec"]);
  });

  test("POST answers 400 to a page too large to send to the model", async () => {
    const elements = Object.fromEntries(
      Array.from({ length: MAX_ELEMENTS + 1 }, (_, i) => [
        `text-${i}`,
        { type: "Text", props: { text: "x", tone: null }, children: [] },
      ]),
    );

    const errors = await fieldErrors(
      await post(
        JSON.stringify({
          prompt: "Shorter, please",
          currentSpec: { root: "text-0", elements },
        }),
      ),
    );

    expect(errors.currentSpec).toEqual([
      `A page can have at most ${MAX_ELEMENTS} elements.`,
    ]);
  });

  test("gives a large page five minutes before Vercel stops it", () => {
    expect(maxDuration).toBe(300);
  });
});
