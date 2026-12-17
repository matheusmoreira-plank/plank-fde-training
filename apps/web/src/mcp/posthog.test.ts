import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { posthogServer } from "@/mcp/posthog";

// A fake fetch records each request and answers with the JSON the test
// gives it, so the test checks the URLs the server builds and the shape it
// returns without a network.
let answer: { status: number; body: unknown };
// Answers for the next calls, in order, before falling back to answer.
const queue: { status: number; body: unknown }[] = [];
const requests: { url: URL; headers: Headers }[] = [];
const fakeFetch = vi.fn(
  async (input: URL | RequestInfo, init?: RequestInit) => {
    requests.push({
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
    });
    const { status, body } = queue.shift() ?? answer;
    return new Response(JSON.stringify(body), { status });
  },
) as unknown as typeof fetch;

const NOW = new Date("2026-12-17T18:00:00.000Z");

async function call(name: string, args: Record<string, unknown> = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await posthogServer({
    host: "https://eu.posthog.com",
    projectId: "4821",
    personalKey: "phx_test",
    fetch: fakeFetch,
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { isError: result.isError ?? false, text: result.content[0].text };
}

const submitted = {
  event: "request_submitted",
  distinct_id: "6c1f2e4a-1b2c-4d3e-8f90-123456789abc",
  timestamp: "2026-12-17T17:58:30.000Z",
  properties: {
    requestId: "d364c4c2-579c-4317-b1b5-947f1a0039a5",
    team: "operations",
    $lib: "web",
    $ip: "203.0.113.7",
    $process_person_profile: false,
  },
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  requests.length = 0;
  queue.length = 0;
  answer = { status: 200, body: { results: [] } };
});

afterEach(() => {
  vi.useRealTimers();
});

test("offers the 3 tools, all read-only", async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await posthogServer({
    host: "https://eu.posthog.com",
    projectId: "4821",
    personalKey: "phx_test",
    fetch: fakeFetch,
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);

  const { tools } = await client.listTools();

  expect(tools.map((tool) => tool.name).toSorted()).toEqual([
    "check-event-fired",
    "get-event-definitions",
    "get-events",
  ]);
  expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
});

describe("get-events", () => {
  test("asks the project's events API with the filters and the personal key", async () => {
    await call("get-events", {
      event: "request_submitted",
      distinctId: submitted.distinct_id,
      minutes: 30,
      limit: 5,
    });

    const [{ url, headers }] = requests;
    expect(url.origin + url.pathname).toBe(
      "https://eu.posthog.com/api/projects/4821/events/",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      event: "request_submitted",
      distinct_id: submitted.distinct_id,
      after: "2026-12-17T17:30:00.000Z",
      limit: "5",
    });
    expect(headers.get("authorization")).toBe("Bearer phx_test");
  });

  test("defaults to the last hour and 20 events, with no other filter", async () => {
    await call("get-events");

    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      after: "2026-12-17T17:00:00.000Z",
      limit: "20",
    });
  });

  test("returns each event without PostHog's own $ properties", async () => {
    answer = { status: 200, body: { next: null, results: [submitted] } };

    const { text } = await call("get-events");

    expect(JSON.parse(text)).toEqual([
      {
        event: "request_submitted",
        distinctId: submitted.distinct_id,
        timestamp: submitted.timestamp,
        properties: {
          requestId: submitted.properties.requestId,
          team: "operations",
        },
      },
    ]);
  });

  test("returns an error PostHog answers as a result the model can read", async () => {
    answer = { status: 401, body: { detail: "Invalid personal API key." } };

    const result = await call("get-events");

    expect(result.isError).toBe(true);
    expect(result.text).toBe(
      'PostHog answered 401: {"detail":"Invalid personal API key."}',
    );
    expect(result.text).not.toContain("phx_test");
  });

  test("returns an answer of another shape as a readable error", async () => {
    answer = { status: 200, body: { status: "Ok" } };

    const result = await call("get-events");

    expect(result.isError).toBe(true);
    expect(result.text).toContain(
      "PostHog's answer from /api/projects/4821/events/ had an unexpected shape",
    );
    expect(result.text).toContain("results");
  });
});

describe("get-event-definitions", () => {
  const definition = (name: string) => ({
    id: name,
    name,
    last_seen_at: "2026-12-17T17:58:30Z",
  });
  const page = (next: string | null, names: string[]) => ({
    status: 200,
    body: { count: 3, next, results: names.map(definition) },
  });
  const nextPage = (offset: number) =>
    `https://eu.posthog.com/api/projects/4821/event_definitions/?limit=200&offset=${offset}`;

  test("lists each event name with when it was last seen", async () => {
    answer = {
      status: 200,
      body: {
        count: 2,
        next: null,
        results: [
          definition("request_submitted"),
          { ...definition("request_viewed"), last_seen_at: null },
        ],
      },
    };

    const { text } = await call("get-event-definitions");

    const { url } = requests[0];
    expect(url.origin + url.pathname).toBe(
      "https://eu.posthog.com/api/projects/4821/event_definitions/",
    );
    expect(url.searchParams.get("limit")).toBe("200");
    expect(JSON.parse(text)).toEqual({
      definitions: [
        { name: "request_submitted", lastSeenAt: "2026-12-17T17:58:30Z" },
        { name: "request_viewed", lastSeenAt: null },
      ],
      truncated: false,
    });
  });

  test("follows PostHog's next pages until the last", async () => {
    queue.push(
      page(nextPage(200), ["request_form_viewed"]),
      page(nextPage(400), ["request_submitted"]),
      page(null, ["request_viewed"]),
    );

    const { text } = await call("get-event-definitions");

    expect(requests.map(({ url }) => url.searchParams.get("offset"))).toEqual([
      null,
      "200",
      "400",
    ]);
    expect(
      JSON.parse(text).definitions.map((d: { name: string }) => d.name),
    ).toEqual(["request_form_viewed", "request_submitted", "request_viewed"]);
  });

  test("stops after 10 pages and says there are more", async () => {
    answer = page(nextPage(200), ["request_viewed"]);

    const { text } = await call("get-event-definitions");

    expect(requests).toHaveLength(10);
    expect(JSON.parse(text)).toMatchObject({ truncated: true });
  });

  test("never sends the key to a next page on another host", async () => {
    queue.push(page("https://evil.example/steal?offset=200", ["a"]));

    const result = await call("get-event-definitions");

    expect(result.isError).toBe(true);
    expect(result.text).toBe(
      "Refused to send the personal key to https://evil.example.",
    );
    expect(requests).toHaveLength(1);
  });
});

describe("check-event-fired", () => {
  test("says yes in one sentence, with how often and when last", async () => {
    answer = {
      status: 200,
      body: {
        results: [
          submitted,
          { ...submitted, timestamp: "2026-12-17T17:55:00.000Z" },
        ],
      },
    };

    const { text } = await call("check-event-fired", {
      event: "request_submitted",
    });

    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      event: "request_submitted",
      after: "2026-12-17T17:50:00.000Z",
      limit: "100",
    });
    expect(text).toBe(
      "Yes: request_submitted fired 2 times in the last 10 minutes, most recently at 2026-12-17T17:58:30.000Z.",
    );
  });

  test("says no in one sentence", async () => {
    const { text } = await call("check-event-fired", {
      event: "request_status_changed",
      minutes: 1,
    });

    expect(text).toBe(
      "No: request_status_changed was not captured in the last 1 minute.",
    );
  });
});
