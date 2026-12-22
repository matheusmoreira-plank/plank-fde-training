import { beforeEach, describe, expect, test, vi } from "vitest";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { listRequests } from "@/lib/requests";
import { POST } from "./route";
import { errorResponse, voiceResponse } from "./types";

// The route runs on a mock small model, which gives the replies in `replies`
// in turn, and the config has a key, so no request leaves.
let replies: string[] = [];
vi.mock("@ai-sdk/anthropic", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: replies.shift() ?? "" }],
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

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const report = {
  role: "caller",
  text: "The printer on the second floor jams on every page.",
};

function post(body: string) {
  return POST(
    new Request("http://localhost/api/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  );
}

beforeEach(async () => {
  await query("delete from requests");
  replies = [];
  vi.mocked(track).mockClear();
});

describe("POST /api/voice", () => {
  test("answers the caller with WorkBot's next line", async () => {
    replies = [JSON.stringify({ say: "Which office is it in?", done: false })];

    const response = await post(JSON.stringify({ turns: [report] }));

    expect(response.status).toBe(200);
    expect(voiceResponse.parse(await response.json())).toEqual({
      say: "Which office is it in?",
      done: false,
      request: null,
    });
    expect(track).not.toHaveBeenCalled();
  });

  test("files the request on the call's last turn, and counts it in the funnel", async () => {
    replies = [
      JSON.stringify({ say: "Thanks.", done: true }),
      JSON.stringify({
        title: "Printer on the 2nd floor of the Lisbon office jams",
        body: "The printer on the second floor jams on every page.",
        team: "operations",
        priority: "high",
      }),
    ];

    const response = await post(JSON.stringify({ turns: [report] }));

    expect(response.status).toBe(201);
    const { say, done, request } = voiceResponse.parse(await response.json());
    expect(done).toBe(true);
    expect(say).toContain(
      '"Printer on the 2nd floor of the Lisbon office jams"',
    );
    expect((await listRequests()).map((filed) => filed.id)).toEqual([
      request?.id,
    ]);
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request?.id,
      team: "operations",
      priority: "high",
      channel: "voice",
    });
  });

  test.each([
    ["a body that isn't JSON", "{"],
    ["no turns", JSON.stringify({ turns: [] })],
    [
      "a call that ends with WorkBot's turn",
      JSON.stringify({
        turns: [report, { role: "workbot", text: "Which office?" }],
      }),
    ],
    [
      "an empty turn",
      JSON.stringify({ turns: [{ role: "caller", text: " " }] }),
    ],
  ])("rejects %s with 400", async (_, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    errorResponse.parse(await response.json());
    expect(await listRequests()).toEqual([]);
  });

  test.each([
    ["isn't JSON", "not JSON"],
    ["is blank", JSON.stringify({ say: " ", done: false })],
  ])("answers 502 when the model's line %s", async (_, line) => {
    replies = [line];

    const response = await post(JSON.stringify({ turns: [report] }));

    expect(response.status).toBe(502);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "WorkBot's reply came back unreadable",
    );
  });
});
