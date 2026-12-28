import {
  APICallError,
  generateText,
  JSONParseError,
  streamText,
  TypeValidationError,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import Anthropic from "@anthropic-ai/sdk";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import { UnansweredError } from "@/lib/providers";
import {
  failovers,
  recordTrace,
  spend,
  traceClock,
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
        error: "Error",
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
        error: "Error",
      }),
    ]);
  });

  test("records a stream that finished as interrupted as failed", async () => {
    const model = traced(
      streaming([
        { type: "stream-start", warnings: [] },
        {
          type: "finish",
          finishReason: { unified: "interrupted", raw: undefined },
          usage,
        },
      ]),
    );
    const result = withTrace({ tenant: "api", name: "generate" }, () =>
      streamText({ model, prompt: "Hi", onError: () => {} }),
    );
    await result.consumeStream();
    expect(await traces()).toEqual([
      expect.objectContaining({
        ok: false,
        error: "The stream was interrupted.",
      }),
    ]);
  });

  test("records a stream that ended with no finish as failed", async () => {
    const model = traced(streaming([{ type: "stream-start", warnings: [] }]));
    const result = withTrace({ tenant: "api", name: "generate" }, () =>
      streamText({ model, prompt: "Hi", onError: () => {} }),
    );
    await result.consumeStream();
    expect(await traces()).toEqual([
      expect.objectContaining({
        ok: false,
        error: "The stream ended before it finished.",
      }),
    ]);
  });

  test("records a refusal, which finishes without an error, as failed with its tokens", async () => {
    const refusal = { unified: "content-filter" as const, raw: "refusal" };
    const declining = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => ({
        content: [],
        finishReason: refusal,
        usage,
        warnings: [],
      }),
    });
    const streamed = streaming([
      { type: "stream-start", warnings: [] },
      { type: "finish", finishReason: refusal, usage },
    ]);

    await withTrace({ tenant: "visitor-1", name: "chat" }, async () => {
      await generateText({ model: traced(declining), prompt: "Hi" });
      await streamText({
        model: traced(streamed),
        prompt: "Hi",
      }).consumeStream();
    });

    const declined = {
      input: 1_000,
      output: 200,
      ok: false,
      error: "The model declined to answer (refusal).",
    };
    expect(await traces()).toEqual([
      expect.objectContaining(declined),
      expect.objectContaining(declined),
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
  test("keeps an API error's status and the type its body names", () => {
    const error = new APICallError({
      message: "Overloaded",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: { messages: [{ role: "user", content: "secret" }] },
      statusCode: 529,
      responseBody:
        '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
      data: {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      },
    });

    expect(traceError(error)).toBe("API error 529 (overloaded_error)");
  });

  test("keeps the provider SDKs' own API errors the same way", () => {
    const error = new Anthropic.APIError(
      429,
      { type: "error", error: { type: "rate_limit_error", message: "Slow" } },
      "429 Rita asked about her salary",
      new Headers(),
    );

    expect(traceError(error)).toBe("API error 429 (rate_limit_error)");
  });

  test("keeps no message, which can quote the reply, only the error's kind", () => {
    const quoted = "Rita's salary is $90,000";
    const errors = [
      new JSONParseError({
        text: quoted,
        cause: new SyntaxError("Unexpected token"),
      }),
      new TypeValidationError({
        value: { reply: quoted },
        cause: new Error("Expected a number"),
      }),
      // Anthropic's SDK wraps a stream it can't parse with the text.
      new Anthropic.AnthropicError(
        `Could not parse message into JSON: ${quoted}`,
      ),
      new Error(quoted),
    ];

    for (const error of errors)
      expect(traceError(error)).not.toContain("salary");
    expect(traceError(errors[0])).toBe("AI_JSONParseError");
  });

  test("names an abort, a network failure, a declined reply and a stream's error part", () => {
    expect(traceError(new DOMException("aborted", "AbortError"))).toBe(
      "Stopped before it ended.",
    );
    expect(
      traceError(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("socket hang up"), {
            code: "ECONNRESET",
          }),
        }),
      ),
    ).toBe("TypeError (ECONNRESET)");
    expect(
      traceError(new UnansweredError("Claude declined to answer (cyber).", [])),
    ).toBe("Claude declined to answer (cyber).");
    expect(
      traceError({ type: "overloaded_error", message: "Overloaded" }),
    ).toBe("overloaded_error");
    expect(traceError(undefined)).toBe("The call failed without a known kind.");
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
    options: { prompt?: string; error?: unknown; hoursAgo?: number } = {},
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
    await seed("api", 400, { error: { type: "overloaded_error" } });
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
    expect(summary.latest[0]).toMatchObject({
      ok: false,
      error: "overloaded_error",
    });
  });

  test("orders the prompts by name, then by version number", async () => {
    await seed("visitor-1", 100, { prompt: "workbot/system@10" });
    await seed("visitor-1", 100, { prompt: "workbot/system@2" });
    await seed("visitor-1", 100, { prompt: "workbot/system@code" });
    await seed("visitor-1", 100, { prompt: "workbot/other@3" });

    const { byPrompt } = await traceSummary(24);

    expect(byPrompt.map((p) => p.prompt)).toEqual([
      "workbot/other@3",
      "workbot/system@2",
      "workbot/system@10",
      "workbot/system@code",
    ]);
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

describe("spend", () => {
  async function call(
    name: string,
    ms: number,
    options: { tenant?: string; prompt?: string } = {},
  ) {
    await recordTrace({
      tenant: options.tenant ?? "routes",
      name,
      prompt: options.prompt,
      model: "claude-haiku-5-5",
      // 0.0006 dollars each.
      usage: { inputTokens: 1_000, outputTokens: 1_000, cacheReadTokens: 0 },
      ms,
    });
  }

  test("adds up one context's calls since a moment, with their p95", async () => {
    // A minute before the window.
    await call("routes/triage/anthropic/small", 50);
    await query(
      `update traces set time = now() - interval '1 minute'
       where seq = (select max(seq) from traces)`,
    );
    const since = await traceClock();
    for (const ms of [100, 200, 300, 400]) {
      await call("routes/triage/anthropic/small", ms);
    }
    // Another name, another tenant and a prompt: not this context's.
    await call("routes/chat/judge", 900);
    await call("routes/triage/anthropic/small", 900, { tenant: "eval" });
    await call("routes/triage/anthropic/small", 900, {
      prompt: "workbot/system@1",
    });

    const bill = await spend(
      { tenant: "routes", name: "routes/triage/anthropic/small" },
      since,
    );

    expect(bill.calls).toBe(4);
    expect(bill.dollars).toBeCloseTo(0.0024, 6);
    // percentile_cont between 300 and 400: 300 + 0.85 × 100.
    expect(bill.p95).toBeCloseTo(385, 6);
  });

  test("matches a prompt by its label, and has no p95 without calls", async () => {
    const since = await traceClock();
    await call("routes/chat/anthropic/small", 100, {
      prompt: "workbot/system@1",
    });
    await call("routes/chat/anthropic/small", 100);

    expect(
      await spend(
        {
          tenant: "routes",
          name: "routes/chat/anthropic/small",
          prompt: "workbot/system@1",
        },
        since,
      ),
    ).toEqual({ calls: 1, dollars: expect.closeTo(0.0006, 6), p95: 100 });
    expect(
      await spend({ tenant: "routes", name: "routes/extract" }, since),
    ).toEqual({ calls: 0, dollars: 0, p95: null });
  });
});

describe("failovers", () => {
  async function call(
    name: string,
    model: string,
    options: { error?: unknown; tenant?: string; secondsAgo?: number } = {},
  ) {
    await recordTrace({
      tenant: options.tenant ?? "visitor-1",
      name,
      prompt: name === "chat" ? "workbot/system@1" : undefined,
      model,
      usage: { inputTokens: 10, outputTokens: 10 },
      ms: 100,
      error: options.error,
    });
    if (options.secondsAgo) {
      await query(
        `update traces set time = now() - make_interval(secs => $1)
         where seq = (select max(seq) from traces)`,
        [options.secondsAgo],
      );
    }
  }

  test("pairs a failed call with the next call that answered on another model", async () => {
    // Handed on: Haiku was overloaded, Opus answered.
    await call("chat", "claude-haiku-5-5", {
      error: { type: "overloaded_error" },
      secondsAgo: 30,
    });
    await call("chat", "claude-opus-5-5", { secondsAgo: 28 });
    // Not handed on: a failure the same model answered after, a failure
    // no one answered, and a pair 10 minutes apart.
    await call("intake", "claude-haiku-5-5", {
      error: { type: "api_error" },
      secondsAgo: 20,
    });
    await call("intake", "claude-haiku-5-5", { secondsAgo: 19 });
    await call("memory", "claude-haiku-5-5", { error: { type: "api_error" } });
    await call("summary", "claude-haiku-5-5", {
      error: { type: "api_error" },
      secondsAgo: 700,
    });
    await call("summary", "claude-opus-5-5", { secondsAgo: 100 });
    // 2 eval runs of fixed models, one after the other: not a fallback.
    await call("eval/triage", "claude-haiku-5-5", {
      error: { type: "api_error" },
      tenant: "eval",
      secondsAgo: 10,
    });
    await call("eval/triage", "claude-opus-5-5", {
      tenant: "eval",
      secondsAgo: 9,
    });
    // The terminal chat's /model switch after a failure: not a fallback.
    await call("chat", "claude-haiku-5-5", {
      error: { type: "api_error" },
      tenant: "terminal",
      secondsAgo: 8,
    });
    await call("chat", "gpt-6-luna", { tenant: "terminal", secondsAgo: 7 });

    expect((await failovers()).failovers).toEqual([
      {
        time: expect.any(String),
        tenant: "visitor-1",
        name: "chat",
        from: "claude-haiku-5-5",
        to: "claude-opus-5-5",
        error: "overloaded_error",
      },
    ]);
  });

  test("pairs a fallback that started at once but ran past 2 minutes", async () => {
    await call("chat", "claude-haiku-5-5", {
      error: { type: "overloaded_error" },
      secondsAgo: 200,
    });
    // It started as Haiku failed, and took 150 s, ending 50 s ago.
    await recordTrace({
      tenant: "visitor-1",
      name: "chat",
      prompt: "workbot/system@1",
      model: "claude-opus-5-5",
      usage: { inputTokens: 10, outputTokens: 10 },
      ms: 150_000,
    });
    await query(
      `update traces set time = now() - interval '50 seconds'
       where seq = (select max(seq) from traces)`,
    );

    expect((await failovers()).failovers).toHaveLength(1);
  });

  test("pairs no failure the chain never hands on, such as a 400", async () => {
    // A specialist's bad request, then the analyst's next step on Opus.
    await call("requests/investigate", "claude-haiku-5-5", {
      error: Object.assign(new Error("Bad request."), {
        status: 400,
        error: { type: "invalid_request_error" },
      }),
      secondsAgo: 20,
    });
    await call("requests/investigate", "claude-opus-5-5", { secondsAgo: 19 });

    expect((await failovers()).failovers).toEqual([]);
  });

  test("pairs no reply that finished with an error, which returns rather than throws", async () => {
    // A specialist's reply that ended on an error finish, then the analyst's
    // next step on Opus: the chain handed nothing on.
    await call("requests/investigate", "claude-haiku-5-5", {
      error: new UnansweredError("The model stopped with an error.", []),
      secondsAgo: 20,
    });
    await call("requests/investigate", "claude-opus-5-5", { secondsAgo: 19 });
    // An abort, the same.
    await call("chat", "claude-haiku-5-5", {
      error: Object.assign(new Error("aborted"), { name: "AbortError" }),
      secondsAgo: 10,
    });
    await call("chat", "claude-opus-5-5", { secondsAgo: 9 });

    expect((await failovers()).failovers).toEqual([]);
  });

  test("pairs no call that began before the failure, beside it", async () => {
    await call("chat", "claude-haiku-5-5", {
      error: { type: "overloaded_error" },
      secondsAgo: 30,
    });
    // It began 40 s ago, before Haiku failed, and ended 25 s ago.
    await recordTrace({
      tenant: "visitor-1",
      name: "chat",
      prompt: "workbot/system@1",
      model: "claude-opus-5-5",
      usage: { inputTokens: 10, outputTokens: 10 },
      ms: 15_000,
    });
    await query(
      `update traces set time = now() - interval '25 seconds'
       where seq = (select max(seq) from traces)`,
    );

    expect((await failovers()).failovers).toEqual([]);
  });

  test("says when the list was cut at its limit", async () => {
    for (const secondsAgo of [50, 40, 30]) {
      await call("chat", "claude-haiku-5-5", {
        error: { type: "overloaded_error" },
        secondsAgo,
      });
      await call("chat", "claude-opus-5-5", { secondsAgo: secondsAgo - 1 });
    }

    const cut = await failovers(24, 2);
    expect(cut.failovers).toHaveLength(2);
    expect(cut.more).toBe(true);
    expect((await failovers(24, 3)).more).toBe(false);
  });

  test("shows every handoff of a chain whose second model failed too", async () => {
    await call("chat", "claude-haiku-5-5", {
      error: { type: "overloaded_error" },
      secondsAgo: 30,
    });
    await call("chat", "claude-opus-5-5", {
      error: { type: "overloaded_error" },
      secondsAgo: 29,
    });
    await call("chat", "gpt-6-luna", { secondsAgo: 28 });

    expect(
      (await failovers()).failovers.map(({ from, to }) => `${from} → ${to}`),
    ).toEqual([
      "claude-opus-5-5 → gpt-6-luna",
      "claude-haiku-5-5 → claude-opus-5-5",
    ]);
  });
});

describe("a call OpenAI failed before its stream", () => {
  test("keeps the usage its response.failed reported", async () => {
    // The first frame is response.failed, with what the attempt used: the
    // adapter fails doStream with that frame as the error's data.
    const frame = {
      type: "response.failed",
      sequence_number: 0,
      response: {
        id: "resp_1",
        object: "response",
        created_at: 0,
        model: "gpt-6-luna",
        status: "failed",
        output: [],
        error: { code: "server_error", message: "The model crashed." },
        incomplete_details: null,
        usage: {
          input_tokens: 300,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 0,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 300,
        },
      },
    };
    const fetch = async () =>
      new Response(`data: ${JSON.stringify(frame)}\n\n`, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    const model = traced(createOpenAI({ apiKey: "key", fetch })("gpt-6-luna"));

    await withTrace({ tenant: "test", name: "failed" }, async () => {
      const result = streamText({ model, prompt: "Hello", maxRetries: 0 });
      await result.consumeStream({ onError: () => {} });
    });

    const [row] = await traces();
    expect(row).toMatchObject({ model: "gpt-6-luna", input: 300, ok: false });
  });
});
