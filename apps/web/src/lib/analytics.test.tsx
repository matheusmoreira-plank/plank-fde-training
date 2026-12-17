import { cookies, headers } from "next/headers";
import { after, connection } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { config } from "@/lib/config";
import { track, trackView } from "@/lib/analytics";

// after(), cookies() and headers() need a Next.js request scope, which a unit
// test doesn't have: after() keeps its callback for the test to run, and
// cookies() and headers() answer with what the test sets.
const pending: (() => Promise<void>)[] = [];
let visitorCookie: string | undefined;
let requestHeaders = new Headers();

vi.mock("next/server", () => ({
  after: vi.fn((callback: () => Promise<void>) => pending.push(callback)),
  connection: vi.fn(async () => {}),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => requestHeaders),
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "visitor" && visitorCookie !== undefined
        ? { name, value: visitorCookie }
        : undefined,
  })),
}));
vi.mock("@/lib/config", () => ({
  config: { posthog: { key: "phc_test", host: "https://eu.i.posthog.com" } },
}));

const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  pending.length = 0;
  visitorCookie = "6c1f2e4a-1b2c-4d3e-8f90-123456789abc";
  requestHeaders = new Headers();
  config.posthog.key = "phc_test";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(after).mockClear();
  vi.mocked(connection).mockClear();
  vi.mocked(cookies).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sentBody() {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
  return { url: String(url), init, body: JSON.parse(String(init.body)) };
}

describe("track", () => {
  test("posts the event to PostHog only after the response", async () => {
    await track("request_submitted", { requestId: "r1", team: "it" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(pending).toHaveLength(1);

    await pending[0]();

    const { url, init, body } = sentBody();
    expect(url).toBe("https://eu.i.posthog.com/i/v0/e/");
    expect(init.method).toBe("POST");
    expect(body).toEqual({
      api_key: "phc_test",
      event: "request_submitted",
      distinct_id: "6c1f2e4a-1b2c-4d3e-8f90-123456789abc",
      properties: {
        requestId: "r1",
        team: "it",
        $process_person_profile: false,
      },
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
  });

  test("waits for a real request before it reads the cookie or the clock", async () => {
    // A prerender, such as a prefetch of the page's shell, never gets past
    // connection().
    vi.mocked(connection).mockReturnValueOnce(new Promise(() => {}));

    void track("request_form_viewed");
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(connection).toHaveBeenCalledOnce();
    expect(cookies).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  test("does nothing without a POSTHOG_KEY", async () => {
    config.posthog.key = undefined;

    await track("request_form_viewed");

    expect(after).not.toHaveBeenCalled();
    expect(cookies).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ["no visitor cookie", undefined],
    ["a cookie that isn't a UUID", "alice@example.com"],
  ])("sends a new random id for %s", async (_, cookie) => {
    visitorCookie = cookie;

    await track("request_form_viewed");
    await pending[0]();

    const { distinct_id } = sentBody().body;
    expect(distinct_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(distinct_id).not.toBe(cookie);
  });

  test("logs a failed post instead of throwing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error("getaddrinfo ENOTFOUND"));

    await track("request_viewed", { requestId: "r1" });
    await expect(pending[0]()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      "PostHog did not receive request_viewed.",
      expect.any(Error),
    );
  });

  test("logs a status PostHog refuses", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));

    await track("request_viewed", { requestId: "r1" });
    await pending[0]();

    expect(error).toHaveBeenCalledWith(
      "PostHog answered 401 to request_viewed.",
    );
  });
});

describe("trackView", () => {
  test("records a page that someone opened", async () => {
    await trackView("request_viewed", { requestId: "r1" });
    await pending[0]();

    expect(sentBody().body.event).toBe("request_viewed");
  });

  test("skips the render a Server Action's refresh() makes", async () => {
    requestHeaders = new Headers({ "next-action": "7f3a9c" });

    await trackView("request_viewed", { requestId: "r1" });

    expect(pending).toHaveLength(0);
  });

  test("does nothing without a POSTHOG_KEY", async () => {
    config.posthog.key = undefined;

    await trackView("request_form_viewed");

    expect(headers).not.toHaveBeenCalled();
    expect(pending).toHaveLength(0);
  });
});
