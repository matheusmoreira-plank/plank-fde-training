import {
  APICallError,
  generateText,
  JSONParseError,
  streamText,
  TypeValidationError,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import {
  recordTrace,
  traced,
  traceError,
  traceSummary,
  withTrace,
} from "@/lib/tracing";

// The traces on a mock model priced as Haiku 5.5: $0.10 per million input
// tokens, $0.01 for a cache read and $0.125 for a cache write, $0.50 output.

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

// 1,000 prompt tokens, 600 of them read from the cache and 100 written to
// it, and 200 output tokens.
const usage = {
  inputTokens: { total: 1_000, noCache: 300, cacheRead: 600, cacheWrite: 100 },
  outputTokens: { total: 200, text: 200, reasoning: undefined },
};
// 300 × $0.10 + 600 × $0.01 + 100 × $0.125 + 200 × $0.50, per million.
const DOLLARS = 0.0001485;

function generating(fail = false) {
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      if (fail) throw new Error("overloaded_error: Overloaded");
      return {
        content: [{ type: "text", text: "Hello" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
}

function streaming(parts: StreamPart[]) {
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }),
    }),
  });
}

const reply: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "1" },
  { type: "text-delta", id: "1", delta: "Hello" },
  { type: "text-end", id: "1" },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: undefined },
    usage,
  },
];

async function traces() {
  return query(
    `select tenant, name, prompt, model, input, output, cached, dollars, ms,
       ok, error
     from traces order by seq`,
  );
}

beforeEach(async () => {
  await query("delete from traces");
});

describe("traced", () => {
  test("records a call with its tenant, tokens, cached tokens and dollars", async () => {
    const model = traced(generating());

    await withTrace(
      { tenant: "visitor-1", name: "chat", prompt: "workbot/system@2" },
      () => generateText({ model, prompt: "Hi" }),
    );

    const [trace] = await traces();
    expect(trace).toMatchObject({
      tenant: "visitor-1",
      name: "chat",
      prompt: "workbot/system@2",
      model: "claude-haiku-5-5",
      input: 1_000,
      output: 200,
      cached: 600,
      ok: true,
      error: null,
    });
    expect(trace.dollars).toBeCloseTo(DOLLARS, 10);
    expect(trace.ms).toEqual(expect.any(Number));
  });

  test("records a stream once it ends, read after its request returned", async () => {
    const model = traced(streaming(reply));

    // The request returns the stream, and the reader takes it later,
    // outside the request's context, as a response body does.
    const result = withTrace({ tenant: "visitor-1", name: "chat" }, () =>
      streamText({ model, prompt: "Hi" }),
    );
    expect(await result.text).toBe("Hello");

    const [trace] = await traces();
    expect(trace).toMatchObject({
      tenant: "visitor-1",
      name: "chat",
      input: 1_000,
      output: 200,
      cached: 600,
      ok: true,
    });
    expect(trace.dollars).toBeCloseTo(DOLLARS, 10);
  });

  test("records a failing call as failed, and still throws", async () => {
    const model = traced(generating(true));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      withTrace({ tenant: "api", name: "intake" }, () =>
        generateText({ model, prompt: "Hi", maxRetries: 0 }),
      ),
    ).rejects.toThrow("Overloaded");

    expect(await traces()).toEqual([
      expect.objectContaining({
        tenant: "api",
        name: "intake",
        input: 0,
        output: 0,
        dollars: 0,
        ok: false,
        error: "overloaded_error: Overloaded",
      }),
    ]);
  });

  test("records a stream that carries an error as failed", async () => {
    const model = traced(
      streaming([
        { type: "stream-start", warnings: [] },
        { type: "error", error: new Error("The connection dropped.") },
      ]),
    );

    const result = withTrace({ tenant: "api", name: "generate" }, () =>
      streamText({ model, prompt: "Hi", onError: () => {} }),
    );
    await result.consumeStream();

    expect(await traces()).toEqual([
      expect.objectContaining({
        tenant: "api",
        name: "generate",
        ok: false,
        error: "The connection dropped.",
      }),
    ]);
  });

  test("charges a call made outside any context to the one the model was built in", async () => {
    const model = withTrace({ tenant: "workflow", name: "extract" }, () =>
      traced(generating()),
    );

    await generateText({ model, prompt: "Hi" });

    expect(await traces()).toEqual([
      expect.objectContaining({ tenant: "workflow", name: "extract" }),
    ]);
  });

  test("records nothing for a call with no context at all", async () => {
    await generateText({ model: traced(generating()), prompt: "Hi" });

    expect(await traces()).toEqual([]);
  });
});

describe("traceError", () => {
  test("keeps an API error's status and message", () => {
    const error = new APICallError({
      message: "Overloaded",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: { messages: [{ role: "user", content: "secret" }] },
      statusCode: 529,
      responseBody: '{"type":"error"}',
    });

    expect(traceError(error)).toBe("529: Overloaded");
  });

  test("leaves out a message that can quote the reply", () => {
    const parse = new JSONParseError({
      text: "Rita's salary is $90,000",
      cause: new SyntaxError("Unexpected token"),
    });
    const invalid = new TypeValidationError({
      value: { reply: "Rita's salary is $90,000" },
      cause: new Error("Expected a number"),
    });

    for (const error of [parse, invalid]) {
      expect(traceError(error)).not.toContain("salary");
      expect(traceError(error)).toMatch(/^AI_\w+Error, its message left out/);
    }
  });

  test("names an abort, a plain error and a stream's error part", () => {
    expect(traceError(new DOMException("aborted", "AbortError"))).toBe(
      "Stopped before it ended.",
    );
    expect(traceError(new TypeError("fetch failed"))).toBe("fetch failed");
    expect(
      traceError({ type: "overloaded_error", message: "Overloaded" }),
    ).toBe("overloaded_error: Overloaded");
    expect(traceError(undefined)).toBe("The call failed without a message.");
  });

  test("keeps a stream's JSON parse failure out of the table", async () => {
    const model = traced(
      streaming([
        { type: "stream-start", warnings: [] },
        {
          type: "error",
          error: new JSONParseError({
            text: '{"reply": "Rita lives at 12 Elm Street"',
            cause: new SyntaxError("Unexpected end of JSON input"),
          }),
        },
      ]),
    );

    const result = withTrace({ tenant: "api", name: "generate" }, () =>
      streamText({ model, prompt: "Hi", onError: () => {} }),
    );
    await result.consumeStream();

    const [trace] = await traces();
    expect(trace.ok).toBe(false);
    expect(trace.error).not.toContain("Elm Street");
  });
});

describe("recordTrace", () => {
  test("logs a trace it can't write rather than throwing", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    // The table refuses an empty tenant.
    await recordTrace({
      tenant: "",
      name: "chat",
      model: "claude-haiku-5-5",
      usage: { inputTokens: 1, outputTokens: 1 },
      ms: 10,
    });

    expect(logged).toHaveBeenCalledWith(
      "WorkBot couldn't record a model call's trace:",
      expect.anything(),
    );
    expect(await traces()).toEqual([]);
  });
});

describe("traceSummary", () => {
  async function seed(
    tenant: string,
    ms: number,
    options: { prompt?: string; error?: string; hoursAgo?: number } = {},
  ) {
    await recordTrace({
      tenant,
      name: "chat",
      prompt: options.prompt,
      model: "claude-haiku-5-5",
      // $0.10 per million in, $0.50 out: 0.0006 dollars each.
      usage: {
        inputTokens: 1_000,
        outputTokens: 1_000,
        cacheReadTokens: 0,
      },
      ms,
      error: options.error,
    });
    if (options.hoursAgo) {
      await query(
        `update traces set time = now() - make_interval(hours => $1)
         where seq = (select max(seq) from traces)`,
        [options.hoursAgo],
      );
    }
  }

  test("adds up the window's calls, failures, dollars and latency", async () => {
    await seed("visitor-1", 100, { prompt: "workbot/system@1" });
    await seed("visitor-1", 200, { prompt: "workbot/system@1" });
    await seed("visitor-2", 300, { prompt: "workbot/system@2" });
    await seed("api", 400, { error: "Overloaded" });
    // A day and a half ago: outside the window.
    await seed("visitor-3", 5_000, { hoursAgo: 36 });

    const summary = await traceSummary(24);

    expect(summary.totals).toEqual({
      calls: 4,
      errors: 1,
      dollars: expect.closeTo(0.0024, 10),
      cached: 0,
      p50: 250,
      p95: expect.closeTo(385, 6),
    });
    expect(summary.byTenant).toEqual([
      { tenant: "visitor-1", calls: 2, dollars: expect.closeTo(0.0012, 10) },
      { tenant: "api", calls: 1, dollars: expect.closeTo(0.0006, 10) },
      { tenant: "visitor-2", calls: 1, dollars: expect.closeTo(0.0006, 10) },
    ]);
    expect(summary.byPrompt).toEqual([
      {
        prompt: "workbot/system@1",
        calls: 2,
        dollars: expect.closeTo(0.0012, 10),
        p50: 150,
        p95: 195,
      },
      {
        prompt: "workbot/system@2",
        calls: 1,
        dollars: expect.closeTo(0.0006, 10),
        p50: 300,
        p95: 300,
      },
    ]);
    expect(summary.latest.map((trace) => [trace.tenant, trace.ms])).toEqual([
      ["api", 400],
      ["visitor-2", 300],
      ["visitor-1", 200],
      ["visitor-1", 100],
    ]);
    expect(summary.latest[0]).toMatchObject({ ok: false, error: "Overloaded" });
  });

  test("has no latency when nothing ran", async () => {
    expect((await traceSummary(24)).totals).toEqual({
      calls: 0,
      errors: 0,
      dollars: 0,
      cached: 0,
      p50: null,
      p95: null,
    });
  });
});
