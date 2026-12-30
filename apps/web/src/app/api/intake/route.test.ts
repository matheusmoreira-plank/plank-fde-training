import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { listRequests } from "@/lib/requests";
import { POST } from "./route";
import { errorResponse, intakeResponse } from "./types";
import { bearer } from "@/lib/fixtures/auth";

// The route runs on a mock small model: the Anthropic adapter returns one
// that triages every message as a printer problem, and the config has a key,
// so no request leaves.
let triaged: Record<string, unknown> | string = {};
vi.mock("@ai-sdk/anthropic", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        {
          type: "text",
          text: typeof triaged === "string" ? triaged : JSON.stringify(triaged),
        },
      ],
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

const printer = {
  title: "Label printer in the Porto warehouse jams on every job",
  body: "The label printer jams on every job.",
  team: "operations",
  priority: "high",
};

// Each request signs in as an agent, with a real key (src/lib/auth.ts).
let auth: Record<string, string> = {};
beforeAll(async () => {
  auth = await bearer("agent");
});

function post(body: string) {
  return POST(
    new Request("http://localhost/api/intake", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body,
    }),
  );
}

beforeEach(async () => {
  await query("delete from requests");
  await query("delete from traces");
  triaged = printer;
  vi.mocked(track).mockClear();
});

describe("/api/intake", () => {
  test("POST triages the message and answers 201 with the request", async () => {
    const response = await post(
      JSON.stringify({
        message: "Hi team, the label printer jams on every job. Thanks, Rita",
      }),
    );

    expect(response.status).toBe(201);
    const { request } = intakeResponse.parse(await response.json());
    expect(request).toMatchObject({
      title: printer.title,
      details: printer.body,
      team: "operations",
      priority: "high",
    });
    expect((await listRequests()).map((filed) => filed.id)).toEqual([
      request.id,
    ]);
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "high",
      channel: "api",
    });
    expect(await query("select tenant, name, ok from traces")).toEqual([
      { tenant: "api", name: "intake", ok: true },
    ]);
  });

  test("POST answers 400 to a body that isn't JSON", async () => {
    const response = await post("{");

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "Body is not JSON",
    );
  });

  test("POST answers 400 to a message under 10 or over 10,000 characters", async () => {
    for (const message of ["Printer?", "x".repeat(10_001)]) {
      const response = await post(JSON.stringify({ message }));

      expect(response.status).toBe(400);
      const body = errorResponse.parse(await response.json());
      expect(Object.keys(body.errors)).toEqual(["message"]);
    }
    expect(await listRequests()).toEqual([]);
  });

  test("POST answers 502 when the triage doesn't make a valid request", async () => {
    triaged = { ...printer, title: "x".repeat(121) };

    const response = await post(
      JSON.stringify({ message: "The label printer jams on every job." }),
    );

    expect(response.status).toBe(502);
    const body = errorResponse.parse(await response.json());
    expect(body.errors).toEqual({
      title: ["Keep the title to 120 characters or fewer."],
    });
    expect(track).not.toHaveBeenCalled();
  });

  test("POST answers 502 when the model's triage can't be read", async () => {
    triaged = '{"title": "Label printer';

    const response = await post(
      JSON.stringify({ message: "The label printer jams on every job." }),
    );

    expect(response.status).toBe(502);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "The triage came back unreadable",
    );
    expect(await listRequests()).toEqual([]);
  });
});
