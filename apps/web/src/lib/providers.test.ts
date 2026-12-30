import type Anthropic from "@anthropic-ai/sdk";
import AnthropicSDK from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { calculate } from "@/lib/calculator";
import {
  anthropic,
  type Completion,
  costOf,
  isTransient,
  MAX_ROUNDS,
  openai,
  priceOf,
  priceOfModel,
  type ToolCall,
  UnansweredError,
} from "@/lib/providers";
import { tool } from "@/lib/tool";

// Each SDK gets a fake fetch that answers with a stream of events written
// from the SDK's own types, so these tests need no network and no key.

type Sent = { url: string; body: Record<string, unknown> };

type StreamEvent =
  Anthropic.RawMessageStreamEvent | OpenAI.Responses.ResponseStreamEvent;

function serverSentEvents(events: readonly StreamEvent[]): Response {
  const text = events
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
  return new Response(text, {
    headers: { "content-type": "text/event-stream" },
  });
}

function overloaded(): Response {
  // retry-after-ms keeps the SDK's backoff to 1 ms in tests.
  return new Response(
    JSON.stringify({
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
    }),
    {
      status: 529,
      headers: { "content-type": "application/json", "retry-after-ms": "1" },
    },
  );
}

// Answers each call with the next response, then keeps answering with the
// last one, and records what was sent.
function fakeFetch(...responses: (() => Response)[]) {
  const sent: Sent[] = [];
  const fetch = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      sent.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      const next = responses[Math.min(sent.length, responses.length) - 1];
      return next();
    },
  );
  return { fetch: fetch as unknown as typeof globalThis.fetch, sent };
}

const completion: Completion = {
  model: "test-model",
  system: "You are WorkBot.",
  messages: [
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello." },
    { role: "user", content: "Which team handles refunds?" },
  ],
  maxTokens: 256,
};

// For calls whose streamed text the test doesn't read.
const quiet = { text: () => {} };

function collect() {
  const chunks: string[] = [];
  return {
    chunks,
    handlers: { text: (text: string) => void chunks.push(text) },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("anthropic", () => {
  const usage: Anthropic.Usage = {
    cache_creation: null,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    inference_geo: null,
    input_tokens: 31,
    output_tokens: 1,
    output_tokens_details: null,
    server_tool_use: null,
    service_tier: "standard",
    speed: null,
  };

  const events: Anthropic.RawMessageStreamEvent[] = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "test-model",
        content: [],
        container: null,
        diagnostics: null,
        stop_details: null,
        stop_reason: null,
        stop_sequence: null,
        usage,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "", citations: null },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Support " },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "handles refunds." },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: {
        container: null,
        stop_reason: "end_turn",
        stop_sequence: null,
        stop_details: null,
      },
      // The final event carries the cumulative counts.
      usage: {
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        input_tokens: 31,
        output_tokens: 7,
        output_tokens_details: null,
        server_tool_use: null,
      },
    },
    { type: "message_stop" },
  ];

  test("streams the text deltas in order and resolves with the final usage", async () => {
    const { fetch } = fakeFetch(() => serverSentEvents(events));
    const { chunks, handlers } = collect();

    const used = await anthropic({ apiKey: "test", fetch }).stream(
      completion,
      handlers,
    );

    expect(chunks).toEqual(["Support ", "handles refunds."]);
    expect(used).toEqual([{ inputTokens: 31, outputTokens: 7 }]);
  });

  test("counts the prompt's cache reads and writes in the input, and apart", async () => {
    const cached = events.map((event) =>
      event.type === "message_delta"
        ? {
            ...event,
            usage: {
              ...event.usage,
              cache_creation_input_tokens: 300,
              cache_read_input_tokens: 1_200,
            },
          }
        : event,
    );
    const { fetch } = fakeFetch(() => serverSentEvents(cached));

    const used = await anthropic({ apiKey: "test", fetch }).stream(
      completion,
      quiet,
    );

    expect(used).toEqual([
      {
        inputTokens: 1_531,
        outputTokens: 7,
        cacheReadTokens: 1_200,
        cacheWriteTokens: 300,
      },
    ]);
  });

  test("sends the system prompt, the messages and the settings", async () => {
    const { fetch, sent } = fakeFetch(() => serverSentEvents(events));

    await anthropic({ apiKey: "test", fetch }).stream(
      { ...completion, effort: "low", temperature: 0.2 },
      quiet,
    );

    expect(sent[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(sent[0].body).toEqual({
      model: "test-model",
      max_tokens: 256,
      system: "You are WorkBot.",
      messages: completion.messages,
      output_config: { effort: "low" },
      temperature: 0.2,
      stream: true,
    });
  });

  test("leaves out effort and temperature when they aren't set", async () => {
    const { fetch, sent } = fakeFetch(() => serverSentEvents(events));

    await anthropic({ apiKey: "test", fetch }).stream(completion, quiet);

    expect(sent[0].body).not.toHaveProperty("output_config");
    expect(sent[0].body).not.toHaveProperty("temperature");
  });

  test("fails the turn when Claude declines partway through", async () => {
    const refused = events.map((event): Anthropic.RawMessageStreamEvent =>
      event.type === "message_delta"
        ? {
            ...event,
            delta: {
              ...event.delta,
              stop_reason: "refusal",
              stop_details: {
                type: "refusal",
                category: "cyber",
                explanation: null,
              },
            },
          }
        : event,
    );
    const { fetch } = fakeFetch(() => serverSentEvents(refused));

    await expect(
      anthropic({ apiKey: "test", fetch }).stream(completion, quiet),
    ).rejects.toMatchObject({
      name: "UnansweredError",
      message: "Claude declined to answer (cyber).",
      // The call was billed, so its usage travels with the error.
      usage: [{ inputTokens: 31, outputTokens: 7 }],
    });
  });

  test("retries an overloaded API 3 times, then gives up", async () => {
    const recovers = fakeFetch(overloaded, overloaded, overloaded, () =>
      serverSentEvents(events),
    );
    await expect(
      anthropic({ apiKey: "test", fetch: recovers.fetch }).stream(
        completion,
        quiet,
      ),
    ).resolves.toEqual([{ inputTokens: 31, outputTokens: 7 }]);
    expect(recovers.sent).toHaveLength(4);

    const stays = fakeFetch(overloaded);
    await expect(
      anthropic({ apiKey: "test", fetch: stays.fetch }).stream(
        completion,
        quiet,
      ),
    ).rejects.toThrow("Overloaded");
    expect(stays.sent).toHaveLength(4);
  });

  test("refuses an effort level it doesn't take, before calling the API", async () => {
    const { fetch, sent } = fakeFetch(() => serverSentEvents(events));

    await expect(
      anthropic({ apiKey: "test", fetch }).stream(
        { ...completion, effort: "minimal" },
        quiet,
      ),
    ).rejects.toThrow(
      'Anthropic takes effort low, medium, high, xhigh, max, not "minimal".',
    );
    expect(sent).toHaveLength(0);
  });

  test("lists its models with prices, the default first", () => {
    const { models } = anthropic();
    expect(models.map((model) => model.id)).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });
});

describe("priceOfModel", () => {
  test("finds a model's price on either provider's list", () => {
    expect(priceOfModel("claude-opus-5-5")).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
    expect(priceOfModel("gpt-5.4-mini")).toEqual({ input: 0.75, output: 4.5 });
    expect(priceOfModel("mock-model-id")).toBeUndefined();
  });

  test("prices a gateway id as the model it names", () => {
    expect(priceOfModel("openai/gpt-5.4-mini")).toEqual({
      input: 0.75,
      output: 4.5,
    });
    expect(priceOfModel("anthropic/claude-opus-5-5")).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
  });
});

describe("small models", () => {
  test("each provider's small model is on its list", () => {
    for (const provider of [anthropic(), openai()]) {
      expect(provider.models.map((model) => model.id)).toContain(
        provider.small,
      );
    }
    expect(anthropic().small).toBe("claude-haiku-5-5");
    expect(openai().small).toBe("gpt-6-luna");
  });
});

describe("isTransient", () => {
  test("knows a passing failure by its status, or a stream's by its kind", () => {
    expect(isTransient(Object.assign(new Error("Busy"), { status: 529 }))).toBe(
      true,
    );
    expect(isTransient(Object.assign(new Error("Bad"), { status: 400 }))).toBe(
      false,
    );
    // The AI SDK adapters' error in a stream, with statusCode.
    expect(
      isTransient(Object.assign(new Error("Timeout"), { statusCode: 504 })),
    ).toBe(true);
    expect(
      isTransient(Object.assign(new Error("Conflict"), { statusCode: 409 })),
    ).toBe(false);
    // Anthropic's error in a stream: no status, its body's kind.
    const overloaded = new AnthropicSDK.APIError(
      undefined,
      { type: "error", error: { type: "overloaded_error", message: "Busy" } },
      "Overloaded",
      undefined,
    );
    expect(isTransient(overloaded)).toBe(true);
    const invalid = new AnthropicSDK.APIError(
      undefined,
      {
        type: "error",
        error: { type: "invalid_request_error", message: "No" },
      },
      "Invalid",
      undefined,
    );
    expect(isTransient(invalid)).toBe(false);
    // OpenAI's, with the code the stream gave.
    expect(
      isTransient(Object.assign(new Error("Down"), { code: "server_error" })),
    ).toBe(true);
    expect(
      isTransient(Object.assign(new Error("No"), { code: "invalid_prompt" })),
    ).toBe(false);
    // A connection that dropped, as fetch raises it, but not an abort.
    expect(
      isTransient(
        new TypeError("terminated", { cause: { code: "UND_ERR_SOCKET" } }),
      ),
    ).toBe(true);
    expect(isTransient(new TypeError("fetch failed"))).toBe(true);
    expect(isTransient(new DOMException("Stopped.", "AbortError"))).toBe(false);
    // Anthropic's stream wraps it in an error of its own, as the cause.
    const wrapped = Object.assign(
      new AnthropicSDK.AnthropicError("terminated"),
      {
        cause: new TypeError("terminated", { cause: { code: "ECONNRESET" } }),
      },
    );
    expect(isTransient(wrapped)).toBe(true);
    const abortWrapped = Object.assign(
      new AnthropicSDK.AnthropicError("Stopped."),
      { cause: new DOMException("Stopped.", "AbortError") },
    );
    expect(isTransient(abortWrapped)).toBe(false);
  });
});

describe("a stream that ends before its answer", () => {
  test("fails as passing on both providers, so the next model may answer", async () => {
    // The connection gave out before any event: no message, no response.
    for (const make of [anthropic, openai]) {
      const { fetch } = fakeFetch(() => serverSentEvents([]));
      const failed = await make({ apiKey: "test", fetch })
        .stream(completion, quiet)
        .catch((error: unknown) => error);
      expect(failed).toMatchObject({
        message: "The stream ended before its answer.",
        code: "stream_ended_early",
      });
      expect(isTransient(failed)).toBe(true);
    }
  });
});

describe("keys", () => {
  test("each provider says whether it has a key, given or not", () => {
    expect(anthropic({ apiKey: "key" }).hasKey).toBe(true);
    expect(anthropic({ apiKey: "" }).hasKey).toBe(false);
    expect(openai({ apiKey: "key" }).hasKey).toBe(true);
    expect(openai({ apiKey: "" }).hasKey).toBe(false);
  });
});

describe("openai", () => {
  function response(
    status: OpenAI.Responses.Response["status"],
    extra: Partial<
      Pick<OpenAI.Responses.Response, "error" | "incomplete_details">
    > = {},
  ): OpenAI.Responses.Response {
    return {
      id: "resp_1",
      access_programs: null,
      object: "response",
      created_at: 0,
      model: "test-model",
      status,
      output: [],
      output_text: "",
      error: null,
      incomplete_details: null,
      instructions: "You are WorkBot.",
      metadata: null,
      parallel_tool_calls: true,
      temperature: null,
      tool_choice: "auto",
      tools: [],
      top_p: null,
      usage: {
        input_tokens: 40,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        output_tokens: 9,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 49,
      },
      ...extra,
    };
  }

  function delta(
    text: string,
    sequence: number,
  ): OpenAI.Responses.ResponseStreamEvent {
    return {
      type: "response.output_text.delta",
      item_id: "msg_1",
      output_index: 0,
      content_index: 0,
      delta: text,
      logprobs: [],
      sequence_number: sequence,
    };
  }

  const completed: OpenAI.Responses.ResponseStreamEvent[] = [
    {
      type: "response.created",
      response: response("in_progress"),
      sequence_number: 0,
    },
    delta("Support ", 1),
    delta("handles refunds.", 2),
    {
      type: "response.completed",
      response: response("completed"),
      sequence_number: 3,
    },
  ];

  test("streams the text deltas in order and resolves with the final usage", async () => {
    const { fetch } = fakeFetch(() => serverSentEvents(completed));
    const { chunks, handlers } = collect();

    const used = await openai({ apiKey: "test", fetch }).stream(
      completion,
      handlers,
    );

    expect(chunks).toEqual(["Support ", "handles refunds."]);
    expect(used).toEqual([{ inputTokens: 40, outputTokens: 9 }]);
  });

  test("counts the cached prompt tokens OpenAI reports", async () => {
    const final = response("completed");
    const cached = completed.map((event) =>
      event.type === "response.completed"
        ? {
            ...event,
            response: {
              ...final,
              usage: {
                ...final.usage!,
                input_tokens_details: {
                  cached_tokens: 32,
                  cache_write_tokens: 4,
                },
              },
            },
          }
        : event,
    );
    const { fetch } = fakeFetch(() => serverSentEvents(cached));

    const used = await openai({ apiKey: "test", fetch }).stream(
      completion,
      quiet,
    );

    expect(used).toEqual([
      {
        inputTokens: 40,
        outputTokens: 9,
        cacheReadTokens: 32,
        cacheWriteTokens: 4,
      },
    ]);
  });

  test("sends the instructions, the input and the settings", async () => {
    const { fetch, sent } = fakeFetch(() => serverSentEvents(completed));

    await openai({ apiKey: "test", fetch }).stream(
      { ...completion, effort: "low" },
      quiet,
    );

    expect(sent[0].url).toBe("https://api.openai.com/v1/responses");
    expect(sent[0].body).toEqual({
      model: "test-model",
      instructions: "You are WorkBot.",
      input: completion.messages,
      max_output_tokens: 256,
      store: false,
      stream: true,
      reasoning: { effort: "low" },
    });
  });

  test("returns the usage of a reply cut off at the token limit", async () => {
    const { fetch } = fakeFetch(() =>
      serverSentEvents([
        delta("Support ", 0),
        {
          type: "response.incomplete",
          response: response("incomplete", {
            incomplete_details: { reason: "max_output_tokens" },
          }),
          sequence_number: 1,
        },
      ]),
    );

    await expect(
      openai({ apiKey: "test", fetch }).stream(completion, quiet),
    ).resolves.toEqual([{ inputTokens: 40, outputTokens: 9 }]);
  });

  test("throws the API's message when the response fails", async () => {
    const { fetch } = fakeFetch(() =>
      serverSentEvents([
        {
          type: "response.failed",
          response: response("failed", {
            error: { code: "server_error", message: "The model crashed." },
          }),
          sequence_number: 0,
        },
      ]),
    );

    const failed = await openai({ apiKey: "test", fetch })
      .stream(completion, quiet)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(UnansweredError);
    expect((failed as Error).message).toBe("The model crashed.");
    // What the failed response used, billed, and a passing failure, so
    // another model may take the call.
    expect((failed as UnansweredError).usage).toEqual([
      { inputTokens: 40, outputTokens: 9 },
    ]);
    expect(isTransient(failed)).toBe(true);
  });

  test("retries a rate limit 3 times, then gives up", async () => {
    const limited = () =>
      new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after-ms": "1" },
      });
    const { fetch, sent } = fakeFetch(limited);

    await expect(
      openai({ apiKey: "test", fetch }).stream(completion, quiet),
    ).rejects.toThrow("Rate limited");
    expect(sent).toHaveLength(4);
  });

  test("fails at the call, not when chosen, without a key", async () => {
    // config.ts reads the key when it is first imported, so the providers
    // are imported again after the key is cleared. The fake fetch keeps a
    // key that slips through from reaching the real API.
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.resetModules();
    const fresh = await import("@/lib/providers");
    const { fetch, sent } = fakeFetch(() => serverSentEvents(completed));
    const provider = fresh.openai({ fetch });

    await expect(provider.stream(completion, quiet)).rejects.toThrow(
      "OPENAI_API_KEY",
    );
    expect(sent).toHaveLength(0);
  });
});

describe("cost", () => {
  test("prices tokens at the model's published rates", () => {
    const price = priceOf(anthropic(), "claude-sonnet-5-5");
    expect(price).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
    });
    // 1,000 input tokens at $2 and 500 output tokens at $10 per million.
    expect(
      costOf(price!, { inputTokens: 1_000, outputTokens: 500 }),
    ).toBeCloseTo(0.007);
  });

  test("uses the long-prompt rates above the model's threshold", () => {
    const price = priceOf(anthropic(), "claude-haiku-5-5")!;
    expect(
      costOf(price, { inputTokens: 100_000, outputTokens: 0 }),
    ).toBeCloseTo(0.01);
    expect(
      costOf(price, { inputTokens: 100_001, outputTokens: 0 }),
    ).toBeCloseTo(0.0500005);
  });

  test("has no price for a model off the list", () => {
    expect(priceOf(openai(), "gpt-9-unknown")).toBeUndefined();
  });

  test("prices tokens by the model's id, and a model off the list at 0", () => {
    const usage = { inputTokens: 1_000, outputTokens: 500 };
    expect(costOf("claude-sonnet-5-5", usage)).toBeCloseTo(0.007);
    expect(costOf("anthropic/claude-sonnet-5-5", usage)).toBeCloseTo(0.007);
    expect(costOf("mock-model-id", usage)).toBe(0);
  });

  test("prices cached tokens at the cache's rates, and as input without them", () => {
    // 1,000 prompt tokens: 600 read from the cache, 200 written to it, and
    // 200 fresh.
    const usage = {
      inputTokens: 1_000,
      outputTokens: 0,
      cacheReadTokens: 600,
      cacheWriteTokens: 200,
    };
    // Sonnet: 200 × $2 + 600 × $0.10 + 200 × $2.50, per million.
    expect(costOf("claude-sonnet-5-5", usage)).toBeCloseTo(0.00096);
    // Haiku reads at a tenth: 200 × $0.10 + 600 × $0.01 + 200 × $0.125.
    expect(costOf("claude-haiku-5-5", usage)).toBeCloseTo(0.000051);
    // OpenAI's list has no cached rates: the 1,000 at the input price.
    expect(costOf("gpt-6.2-sol", usage)).toBeCloseTo(0.002);
  });
});

describe("the tool loop", () => {
  // A tool that multiplies, with a spy to show whether it ran.
  const run = vi.fn(async ({ expression }: { expression: string }) =>
    String(calculate(expression)),
  );
  const tools = [
    tool({
      name: "calculator",
      access: "public",
      description: "Evaluates an arithmetic expression.",
      input: z.object({ expression: z.string() }),
      run,
    }),
  ];

  afterEach(() => {
    run.mockClear();
  });

  type Block =
    { text: string } | { tool: { id: string; name: string; json: string[] } };

  // One recorded Anthropic reply: the blocks, then the stop reason.
  function claude(
    blocks: Block[],
    stopReason: "end_turn" | "tool_use" | "max_tokens",
  ): Anthropic.RawMessageStreamEvent[] {
    const usage = {
      cache_creation: null,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      inference_geo: null,
      input_tokens: 50,
      output_tokens: 1,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: "standard",
      speed: null,
    } as const;
    return [
      {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "test-model",
          content: [],
          container: null,
          diagnostics: null,
          stop_details: null,
          stop_reason: null,
          stop_sequence: null,
          usage,
        },
      },
      ...blocks.flatMap((block, index): Anthropic.RawMessageStreamEvent[] =>
        "text" in block
          ? [
              {
                type: "content_block_start",
                index,
                content_block: { type: "text", text: "", citations: null },
              },
              {
                type: "content_block_delta",
                index,
                delta: { type: "text_delta", text: block.text },
              },
              { type: "content_block_stop", index },
            ]
          : [
              {
                type: "content_block_start",
                index,
                content_block: {
                  type: "tool_use",
                  id: block.tool.id,
                  name: block.tool.name,
                  input: {},
                  caller: { type: "direct" },
                },
              },
              ...block.tool.json.map(
                (partial): Anthropic.RawMessageStreamEvent => ({
                  type: "content_block_delta",
                  index,
                  delta: { type: "input_json_delta", partial_json: partial },
                }),
              ),
              { type: "content_block_stop", index },
            ],
      ),
      {
        type: "message_delta",
        delta: {
          container: null,
          stop_reason: stopReason,
          stop_sequence: null,
          stop_details: null,
        },
        usage: {
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          input_tokens: 50,
          output_tokens: 20,
          output_tokens_details: null,
          server_tool_use: null,
        },
      },
      { type: "message_stop" },
    ];
  }

  const multiply = {
    tool: {
      id: "toolu_1",
      name: "calculator",
      json: ['{"expression":', ' "1234 * 5678"}'],
    },
  };

  test("anthropic runs a tool call and sends the result back", async () => {
    const { fetch, sent } = fakeFetch(
      () =>
        serverSentEvents(
          claude([{ text: "Let me work it out." }, multiply], "tool_use"),
        ),
      () =>
        serverSentEvents(claude([{ text: "It is 7,006,652." }], "end_turn")),
    );
    const { chunks, handlers } = collect();
    const calls: ToolCall[] = [];

    const used = await anthropic({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      { ...handlers, tool: (call) => calls.push(call) },
    );

    expect(chunks).toEqual(["Let me work it out.", "\n\n", "It is 7,006,652."]);
    expect(calls).toEqual([
      {
        name: "calculator",
        input: { expression: "1234 * 5678" },
        result: "7006652",
        failed: false,
      },
    ]);
    expect(used).toHaveLength(2);
    expect(sent[0].body.tools).toEqual([
      {
        name: "calculator",
        description: "Evaluates an arithmetic expression.",
        input_schema: {
          type: "object",
          properties: { expression: { type: "string" } },
          required: ["expression"],
          additionalProperties: false,
        },
        eager_input_streaming: true,
      },
    ]);
    expect(sent[0].body).not.toHaveProperty("tool_choice");
    const [assistant, results] = (sent[1].body.messages as unknown[]).slice(3);
    // The model's message goes back unchanged.
    expect(assistant).toMatchObject({
      role: "assistant",
      content: [
        { type: "text", text: "Let me work it out." },
        {
          type: "tool_use",
          id: "toolu_1",
          name: "calculator",
          input: { expression: "1234 * 5678" },
        },
      ],
    });
    expect(results).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "7006652" },
      ],
    });
  });

  test("anthropic sends an unknown tool and invalid input back as errors", async () => {
    const { fetch, sent } = fakeFetch(
      () =>
        serverSentEvents(
          claude(
            [
              { tool: { id: "toolu_1", name: "teleport", json: ["{}"] } },
              {
                tool: { id: "toolu_2", name: "calculator", json: ['{"x": 1}'] },
              },
            ],
            "tool_use",
          ),
        ),
      () => serverSentEvents(claude([{ text: "Sorry." }], "end_turn")),
    );

    await anthropic({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      quiet,
    );

    expect(run).not.toHaveBeenCalled();
    const results = (sent[1].body.messages as { content: unknown }[]).at(-1);
    expect(results?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "toolu_1",
        content: 'There is no tool named "teleport". The tools are calculator.',
        is_error: true,
      },
      {
        type: "tool_result",
        tool_use_id: "toolu_2",
        content: expect.stringContaining(
          "The input for calculator doesn't match its schema",
        ),
        is_error: true,
      },
    ]);
  });

  test("anthropic keeps the billed usage when a later request fails", async () => {
    const { fetch } = fakeFetch(
      () => serverSentEvents(claude([multiply], "tool_use")),
      () =>
        Response.json(
          {
            type: "error",
            error: { type: "invalid_request_error", message: "Bad request." },
          },
          { status: 400 },
        ),
    );

    await expect(
      anthropic({ apiKey: "test", fetch }).stream(
        { ...completion, tools },
        quiet,
      ),
    ).rejects.toMatchObject({
      name: "UnansweredError",
      message: expect.stringContaining("Bad request."),
      usage: [{ inputTokens: 50, outputTokens: 20 }],
    });
  });

  test("anthropic runs nothing from a reply cut off inside a tool call", async () => {
    const { fetch, sent } = fakeFetch(() =>
      serverSentEvents(
        claude(
          [
            {
              tool: {
                id: "toolu_1",
                name: "calculator",
                json: ['{"expression": "12'],
              },
            },
          ],
          "max_tokens",
        ),
      ),
    );

    const used = await anthropic({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      quiet,
    );

    expect(run).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(used).toHaveLength(1);
  });

  test("anthropic lets the model call no tool in the last round", async () => {
    const { fetch, sent } = fakeFetch(() =>
      serverSentEvents(claude([multiply], "tool_use")),
    );

    const used = await anthropic({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      quiet,
    );

    expect(sent).toHaveLength(MAX_ROUNDS);
    expect(used).toHaveLength(MAX_ROUNDS);
    expect(
      sent.slice(0, -1).every((request) => !("tool_choice" in request.body)),
    ).toBe(true);
    expect(sent.at(-1)?.body.tool_choice).toEqual({ type: "none" });
  });

  // One recorded OpenAI reply, ending in a final response with this output.
  function gpt(
    status: "completed" | "incomplete",
    output: OpenAI.Responses.ResponseOutputItem[],
    text: string[] = [],
  ): OpenAI.Responses.ResponseStreamEvent[] {
    const response: OpenAI.Responses.Response = {
      id: "resp_1",
      access_programs: null,
      object: "response",
      created_at: 0,
      model: "test-model",
      status,
      output,
      output_text: text.join(""),
      error: null,
      incomplete_details:
        status === "incomplete" ? { reason: "max_output_tokens" } : null,
      instructions: "You are WorkBot.",
      metadata: null,
      parallel_tool_calls: true,
      temperature: null,
      tool_choice: "auto",
      tools: [],
      top_p: null,
      usage: {
        input_tokens: 60,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        output_tokens: 15,
        output_tokens_details: { reasoning_tokens: 5 },
        total_tokens: 75,
      },
    };
    return [
      ...text.map((delta, index): OpenAI.Responses.ResponseStreamEvent => ({
        type: "response.output_text.delta",
        item_id: "msg_1",
        output_index: 0,
        content_index: 0,
        delta,
        logprobs: [],
        sequence_number: index,
      })),
      status === "completed"
        ? { type: "response.completed", response, sequence_number: 99 }
        : { type: "response.incomplete", response, sequence_number: 99 },
    ];
  }

  const reasoning: OpenAI.Responses.ResponseReasoningItem = {
    type: "reasoning",
    id: "rs_1",
    summary: [],
    encrypted_content: "opaque-reasoning",
  };
  const functionCall: OpenAI.Responses.ResponseFunctionToolCall = {
    type: "function_call",
    id: "fc_1",
    call_id: "call_1",
    name: "calculator",
    arguments: '{"expression":"1234 * 5678"}',
    status: "completed",
  };

  test("openai runs a function call and sends the output back", async () => {
    const { fetch, sent } = fakeFetch(
      () => serverSentEvents(gpt("completed", [reasoning, functionCall])),
      () => serverSentEvents(gpt("completed", [], ["It is ", "7,006,652."])),
    );
    const { chunks, handlers } = collect();
    const calls: ToolCall[] = [];

    const used = await openai({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      { ...handlers, tool: (call) => calls.push(call) },
    );

    expect(chunks).toEqual(["It is ", "7,006,652."]);
    expect(calls).toEqual([
      {
        name: "calculator",
        input: { expression: "1234 * 5678" },
        result: "7006652",
        failed: false,
      },
    ]);
    expect(used).toEqual([
      { inputTokens: 60, outputTokens: 15 },
      { inputTokens: 60, outputTokens: 15 },
    ]);
    expect(sent[0].body).toMatchObject({
      tools: [
        {
          type: "function",
          name: "calculator",
          description: "Evaluates an arithmetic expression.",
          parameters: {
            type: "object",
            properties: { expression: { type: "string" } },
            required: ["expression"],
            additionalProperties: false,
          },
          strict: true,
        },
      ],
      tool_choice: "auto",
      include: ["reasoning.encrypted_content"],
    });
    // The reasoning item and the call go back with the call's output.
    expect(sent[1].body.input).toEqual([
      ...completion.messages,
      reasoning,
      functionCall,
      { type: "function_call_output", call_id: "call_1", output: "7006652" },
    ]);
  });

  test("openai keeps the billed usage when a later request fails", async () => {
    const { fetch } = fakeFetch(
      () => serverSentEvents(gpt("completed", [reasoning, functionCall])),
      () =>
        Response.json({ error: { message: "Bad request." } }, { status: 400 }),
    );

    await expect(
      openai({ apiKey: "test", fetch }).stream({ ...completion, tools }, quiet),
    ).rejects.toMatchObject({
      name: "UnansweredError",
      message: expect.stringContaining("Bad request."),
      usage: [{ inputTokens: 60, outputTokens: 15 }],
    });
  });

  test("openai runs nothing from a reply cut off inside a function call", async () => {
    const { fetch, sent } = fakeFetch(() =>
      serverSentEvents(
        gpt("incomplete", [
          {
            ...functionCall,
            arguments: '{"expression":"12',
            status: "incomplete",
          },
        ]),
      ),
    );

    const used = await openai({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      quiet,
    );

    expect(run).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(used).toHaveLength(1);
  });

  test("openai lets the model call no function in the last round", async () => {
    const { fetch, sent } = fakeFetch(() =>
      serverSentEvents(gpt("completed", [functionCall])),
    );

    await openai({ apiKey: "test", fetch }).stream(
      { ...completion, tools },
      quiet,
    );

    expect(sent).toHaveLength(MAX_ROUNDS);
    expect(
      sent.slice(0, -1).map((request) => request.body.tool_choice),
    ).toEqual(Array(MAX_ROUNDS - 1).fill("auto"));
    expect(sent.at(-1)?.body.tool_choice).toBe("none");
  });
});
