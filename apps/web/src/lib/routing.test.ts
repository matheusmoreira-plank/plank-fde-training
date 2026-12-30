import {
  APICallError,
  generateText,
  simulateReadableStream,
  streamText,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import { traced, withTrace } from "@/lib/tracing";
import { providers } from "@/lib/providers";
import {
  aiModel,
  allRoutes,
  chain,
  ModelSetupError,
  modelOf,
  parseRoutes,
  routes,
  routesWith,
  TASKS,
} from "@/lib/routing";

describe("the routing table", () => {
  test("gives every task a route", () => {
    for (const task of TASKS) {
      expect(routes[task].length, task).toBeGreaterThan(0);
    }
  });

  test("resolves every route to a model on its provider's list", () => {
    for (const route of allRoutes) {
      const { provider, id } = modelOf(route);
      const ids = providers[provider]().models.map((model) => model.id);
      expect(ids, route).toContain(id);
    }
    expect(modelOf("anthropic/small").id).toBe("claude-haiku-5-5");
    expect(modelOf("anthropic/large").id).toBe("claude-opus-5-5");
    expect(modelOf("openai/small").id).toBe("gpt-6-luna");
    expect(modelOf("openai/large").id).toBe("gpt-6.3-astra");
  });
});

describe("ROUTES", () => {
  test("reads task=route pairs, apart by commas or spaces", () => {
    expect(parseRoutes("chat=anthropic/small, judge=openai/large")).toEqual({
      chat: "anthropic/small",
      judge: "openai/large",
    });
    expect(parseRoutes(undefined)).toEqual({});
    expect(parseRoutes("")).toEqual({});
  });

  test("refuses a pair with no such task or route, and names both lists", () => {
    for (const bad of [
      "chat=anthropic/medium",
      "titles=anthropic/small",
      "chat",
      "chat=anthropic/small=x",
    ]) {
      expect(() => parseRoutes(bad), bad).toThrow(ModelSetupError);
    }
    expect(() => parseRoutes("chat=anthropic/medium")).toThrow(
      /The tasks are chat, generate, research, summarize, extract, triage, read, judge, analyze, and the routes anthropic\/small, anthropic\/large, openai\/small, openai\/large\./,
    );
  });

  test("replaces a task's first route and keeps the rest behind it", () => {
    const base = {
      ...routes,
      chat: ["anthropic/large", "anthropic/small", "openai/large"],
    } as const;
    expect(routesWith({ chat: "openai/small" }, base).chat).toEqual([
      "openai/small",
      "anthropic/small",
      "openai/large",
    ]);
    // A route already behind the first moves up, once.
    expect(routesWith({ chat: "openai/large" }, base).chat).toEqual([
      "openai/large",
      "anthropic/small",
    ]);
    // The other tasks keep their own.
    expect(routesWith({ chat: "openai/small" }, base).generate).toEqual(
      routes.generate,
    );
  });
});

describe("ROUTES at the first call", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test("fails the first call that needs a model, not the module", async () => {
    vi.stubEnv("ROUTES", "chat=anthropic/medium");
    vi.resetModules();
    // A module that only imports it loads.
    const fresh = await import("@/lib/routing");
    expect(() => fresh.modelFor("triage")).toThrow(fresh.ModelSetupError);
    expect(() => fresh.modelFor("chat")).toThrow(
      /"chat=anthropic\/medium" isn't one\. The tasks are chat,/,
    );
  });

  test("puts an override first in its task's routes", async () => {
    // Not the chat's first route, so the test fails if ROUTES is ignored.
    expect(routes.chat[0]).not.toBe("anthropic/large");
    vi.stubEnv("ROUTES", "chat=anthropic/large");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    // It replaces the first route, and the same route behind it goes.
    expect(fresh.routesFor("chat")).toEqual([
      "anthropic/large",
      "openai/small",
    ]);
    expect(fresh.routesFor("generate")).toEqual(routes.generate);
  });
});

describe("aiModel", () => {
  test("makes a provider's model through its AI SDK adapter", () => {
    expect(aiModel("anthropic", "claude-haiku-5-5", "key")).toMatchObject({
      provider: "anthropic.messages",
      modelId: "claude-haiku-5-5",
    });
    expect(aiModel("openai", "gpt-6-luna", "key")).toMatchObject({
      modelId: "gpt-6-luna",
    });
  });

  test("refuses a provider with no key", () => {
    expect(() => aiModel("openai", "gpt-6-luna", "")).toThrow(
      new ModelSetupError(
        "gpt-6-luna runs on OpenAI, and OPENAI_API_KEY isn't set.",
      ),
    );
  });
});

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const answered = (text: string): GenerateResult => ({
  content: [{ type: "text", text }],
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
});

function failing(statusCode: number) {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      throw new APICallError({
        message: `Status ${statusCode}`,
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode,
      });
    },
    doStream: async () => {
      throw new APICallError({
        message: `Status ${statusCode}`,
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode,
      });
    },
  });
}

function streaming(text: string) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: text },
          { type: "text-end", id: "t" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: answered("").usage,
          },
        ],
      }),
    }),
  });
}

describe("chain", () => {
  test.each([503, 429])("hands a %i to the next model", async (status) => {
    const next = new MockLanguageModelV4({
      doGenerate: async () => answered("From the next model."),
    });
    const result = await generateText({
      model: chain([failing(status), next]),
      prompt: "Hello",
      maxRetries: 0,
    });
    expect(result.text).toBe("From the next model.");
    expect(next.doGenerateCalls).toHaveLength(1);
  });

  test("hands on a call whose connection dropped before it answered", async () => {
    const reset = () =>
      new TypeError("terminated", { cause: { code: "ECONNRESET" } });
    const dropped = new MockLanguageModelV4({
      doGenerate: async () => {
        throw reset();
      },
      doStream: async () => {
        throw reset();
      },
    });
    const next = new MockLanguageModelV4({
      doGenerate: async () => answered("From the next model."),
    });
    expect(
      (
        await generateText({
          model: chain([dropped, next]),
          prompt: "Hello",
          maxRetries: 0,
        })
      ).text,
    ).toBe("From the next model.");
    expect(
      await streamText({
        model: chain([dropped, streaming("Streamed by the next.")]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("Streamed by the next.");
  });

  test("hands on a 200 whose body was cut off, as the SDK marks it", async () => {
    const cutOff = (isRetryable: boolean) =>
      new MockLanguageModelV4({
        doGenerate: async () => {
          throw new APICallError({
            message: "The body was cut off.",
            url: "https://api.example.com",
            requestBodyValues: {},
            statusCode: 200,
            isRetryable,
          });
        },
      });
    const next = new MockLanguageModelV4({
      doGenerate: async () => answered("From the next model."),
    });
    expect(
      (
        await generateText({
          model: chain([cutOff(true), next]),
          prompt: "Hello",
          maxRetries: 0,
        })
      ).text,
    ).toBe("From the next model.");
    await expect(
      generateText({
        model: chain([cutOff(false), next]),
        prompt: "Hello",
        maxRetries: 0,
      }),
    ).rejects.toThrow("The body was cut off.");
  });

  test("keeps a 400, a 401 or a 409, which would fail on any model", async () => {
    // The AI SDK marks a 409 retryable; no other model would answer it.
    for (const status of [400, 401, 409]) {
      const next = new MockLanguageModelV4({
        doGenerate: async () => answered("Never."),
      });
      await expect(
        generateText({
          model: chain([failing(status), next]),
          prompt: "Hello",
          maxRetries: 0,
        }),
      ).rejects.toThrow(`Status ${status}`);
      expect(next.doGenerateCalls).toHaveLength(0);
    }
  });

  test("hands on a stream that failed before it started, not after", async () => {
    const next = streaming("From the next model.");
    const result = streamText({
      model: chain([failing(503), next]),
      prompt: "Hello",
      maxRetries: 0,
    });
    expect(await result.text).toBe("From the next model.");

    // A stream the provider opened, then answered busy before any output,
    // as Anthropic's overloaded_error does: handed on too.
    // The stream it hands on is cancelled with the provider's error, which
    // its trace then keeps.
    let cancelledWith: unknown;
    const overloadedPart = { type: "overloaded_error", message: "Overloaded" };
    const busy = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          // The Anthropic adapter's own order: the start, the metadata, its
          // message_start, then the provider's error, before any text.
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({
              type: "response-metadata",
              id: "msg-1",
              modelId: "claude-haiku-5-5",
            });
            controller.enqueue({
              type: "custom",
              kind: "anthropic.message_start",
              providerMetadata: { anthropic: { id: "msg-1" } },
            });
            // A keep-alive, with pings on, still before any output.
            controller.enqueue({ type: "ping" });
            controller.enqueue({ type: "error", error: overloadedPart });
          },
          // A cancel that never finishes its cleanup doesn't hold up the
          // next model.
          cancel(reason) {
            cancelledWith = reason;
            return new Promise<void>(() => {});
          },
        }),
      }),
    });
    const behind = streaming("From behind a busy one.");
    const recovered = streamText({
      model: chain([busy, behind]),
      prompt: "Hello",
      maxRetries: 0,
    });
    expect(await recovered.text).toBe("From behind a busy one.");
    expect(cancelledWith).toBe(overloadedPart);

    // A stream that broke before its first output, as a passing failure.
    const broke = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
          },
          pull(controller) {
            controller.error(
              new APICallError({
                message: "Overloaded",
                url: "https://api.example.com",
                requestBodyValues: {},
                statusCode: 529,
              }),
            );
          },
        }),
      }),
    });
    const afterBreak = streaming("From behind a broken one.");
    const rescued = streamText({
      model: chain([broke, afterBreak]),
      prompt: "Hello",
      maxRetries: 0,
    });
    expect(await rescued.text).toBe("From behind a broken one.");

    // A connection that dropped before the first output, as fetch raises
    // it, is handed on; an abort isn't.
    const dropping = (error: unknown) =>
      new MockLanguageModelV4({
        doStream: async () => ({
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: "stream-start", warnings: [] });
            },
            pull(controller) {
              controller.error(error);
            },
          }),
        }),
      });
    const reset = new TypeError("terminated", {
      cause: { code: "ECONNRESET" },
    });
    const afterReset = streaming("From behind a dropped one.");
    expect(
      await streamText({
        model: chain([dropping(reset), afterReset]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("From behind a dropped one.");
    const notAfterAbort = streaming("Never.");
    const aborts: unknown[] = [];
    await streamText({
      model: chain([
        dropping(new DOMException("Stopped.", "AbortError")),
        notAfterAbort,
      ]),
      prompt: "Hello",
      maxRetries: 0,
      onError: ({ error }) => {
        aborts.push(error);
      },
    }).consumeStream();
    expect(aborts).toHaveLength(1);
    expect(notAfterAbort.doStreamCalls).toHaveLength(0);

    // A stream that ended before any output, or finished as interrupted,
    // answered nothing: handed on.
    const empty = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [{ type: "stream-start", warnings: [] }],
        }),
      }),
    });
    expect(
      await streamText({
        model: chain([empty, streaming("From behind an empty one.")]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("From behind an empty one.");
    const interrupted = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            {
              type: "finish",
              finishReason: { unified: "interrupted", raw: undefined },
              usage: answered("").usage,
            },
          ],
        }),
      }),
    });
    expect(
      await streamText({
        model: chain([
          interrupted,
          streaming("From behind an interrupted one."),
        ]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("From behind an interrupted one.");

    // An overload right after a block's opening, before any of its text,
    // is still handed on.
    const opened = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            {
              type: "error",
              error: { type: "overloaded_error", message: "Overloaded" },
            },
          ],
        }),
      }),
    });
    expect(
      await streamText({
        model: chain([opened, streaming("From behind an opened one.")]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("From behind an opened one.");

    // The last model's stream, interrupted before any output, fails as an
    // error, so the person sees why rather than an empty reply.
    const lastInterrupted = () =>
      new MockLanguageModelV4({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: "stream-start", warnings: [] },
              {
                type: "finish",
                finishReason: { unified: "interrupted", raw: undefined },
                usage: answered("").usage,
              },
            ],
          }),
        }),
      });
    for (const model of [
      chain([lastInterrupted()]),
      chain([failing(503), lastInterrupted()]),
    ]) {
      const seen: unknown[] = [];
      await streamText({
        model,
        prompt: "Hello",
        maxRetries: 0,
        onError: ({ error }) => {
          seen.push(error);
        },
      }).consumeStream();
      expect(seen).toEqual([
        expect.objectContaining({
          message: "The stream was interrupted before any output.",
        }),
      ]);
    }

    // An empty reasoning block, before any output, is still preamble.
    const emptyReasoning = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "reasoning-start", id: "r" },
            { type: "reasoning-end", id: "r" },
            { type: "error", error: { code: "server_error" } },
          ],
        }),
      }),
    });
    expect(
      await streamText({
        model: chain([
          emptyReasoning,
          streaming("From behind an empty block."),
        ]),
        prompt: "Hello",
        maxRetries: 0,
      }).text,
    ).toBe("From behind an empty block.");

    // A reply interrupted after it started stays on its model, keeps its
    // text, and ends with an error the chat can show.
    const cutOff = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Half a reply" },
            {
              type: "finish",
              finishReason: { unified: "interrupted", raw: undefined },
              usage: answered("").usage,
            },
          ],
        }),
      }),
    });
    const neverAfterCut = streaming("Never.");
    const cutErrors: unknown[] = [];
    const cut = streamText({
      model: chain([cutOff, neverAfterCut]),
      prompt: "Hello",
      maxRetries: 0,
      onError: ({ error }) => {
        cutErrors.push(error);
      },
    });
    expect(await cut.text).toBe("Half a reply");
    expect(cutErrors).toEqual([
      expect.objectContaining({ message: "The stream was interrupted." }),
    ]);
    expect(neverAfterCut.doStreamCalls).toHaveLength(0);

    // A bad request in the stream, before any output, stays its own.
    const refused = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            {
              type: "error",
              error: { type: "invalid_request_error", message: "Bad" },
            },
          ],
        }),
      }),
    });
    const unused = streaming("Never.");
    const refusals: unknown[] = [];
    await streamText({
      model: chain([refused, unused]),
      prompt: "Hello",
      maxRetries: 0,
      onError: ({ error }) => {
        refusals.push(error);
      },
    }).consumeStream();
    expect(refusals).toHaveLength(1);
    expect(unused.doStreamCalls).toHaveLength(0);

    // A stream that started, then broke: its error stays its own.
    const broken = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Half a" },
            { type: "error", error: new Error("The stream broke.") },
          ],
        }),
      }),
    });
    const after = streaming("Never.");
    const errors: unknown[] = [];
    const halted = streamText({
      model: chain([broken, after]),
      prompt: "Hello",
      maxRetries: 0,
      onError: ({ error }) => {
        errors.push(error);
      },
    });
    await halted.consumeStream();
    expect(errors).toHaveLength(1);
    expect(after.doStreamCalls).toHaveLength(0);
  });
});

describe("a handed-on stream's trace", () => {
  afterEach(async () => {
    await query("delete from traces");
  });

  test("keeps the usage the failed attempt reported after its error", async () => {
    // OpenAI's response.failed: an error part, then a finish with what the
    // attempt used, before any output.
    const failed = traced(
      new MockLanguageModelV4({
        modelId: "gpt-6-luna",
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: "stream-start", warnings: [] },
              { type: "error", error: { code: "server_error" } },
              {
                type: "finish",
                finishReason: { unified: "error", raw: undefined },
                usage: {
                  inputTokens: {
                    total: 700,
                    noCache: 700,
                    cacheRead: undefined,
                    cacheWrite: undefined,
                  },
                  outputTokens: { total: 0, text: 0, reasoning: undefined },
                },
              },
            ],
          }),
        }),
      }),
    );
    const result = await withTrace({ tenant: "test", name: "failed" }, () =>
      streamText({
        model: chain([failed, streaming("From the next model.")]),
        prompt: "Hello",
        maxRetries: 0,
      }),
    );
    expect(await result.text).toBe("From the next model.");
    const [row] = await query(
      "select model, input, ok from traces order by seq",
    );
    expect(row).toEqual({ model: "gpt-6-luna", input: 700, ok: false });
  });
});

describe("OUTAGE", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.resetModules();
    await query("delete from traces");
  });

  test("fails the named model before the network, traced, and the chain recovers", async () => {
    vi.stubEnv("OUTAGE", "claude-haiku-5-5");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    const { withTrace } = await import("@/lib/tracing");
    const next = new MockLanguageModelV4({
      doGenerate: async () => answered("From the large model."),
    });
    const result = await withTrace({ tenant: "test", name: "outage" }, () =>
      generateText({
        model: fresh.chain([
          fresh.aiModel("anthropic", "claude-haiku-5-5", "key"),
          next,
        ]),
        prompt: "Hello",
        maxRetries: 0,
      }),
    );
    expect(result.text).toBe("From the large model.");
    const rows = await query(
      "select model, ok, error from traces order by seq",
    );
    expect(rows).toEqual([
      {
        model: "claude-haiku-5-5",
        ok: false,
        error: "Simulated outage of claude-haiku-5-5",
      },
    ]);
  });

  test("names a whole provider too, and leaves the others alone", async () => {
    vi.stubEnv("OUTAGE", "anthropic");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    await expect(
      generateText({
        model: fresh.aiModel("anthropic", "claude-opus-5-5", "key"),
        prompt: "Hello",
        maxRetries: 0,
      }),
    ).rejects.toThrow("Simulated outage of claude-opus-5-5");
    // OpenAI's model isn't in it: its call goes out, and fails on the fake
    // key only past the outage.
    const openai = fresh.aiModel("openai", "gpt-6-luna", "key");
    expect(openai.modelId).toBe("gpt-6-luna");
  });
});

describe("modelFor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test("leaves out a route behind the first on a provider with no key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    // The pages' last route is OpenAI's; it is left out, not a failure.
    expect(fresh.modelFor("generate").modelId).toBe("claude-opus-5-5");
  });

  test("gives the first route's model alone without fallback", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    vi.stubEnv("OUTAGE", "claude-opus-5-5");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    // The pages' first model is down: alone, nothing stands behind it.
    await expect(
      generateText({
        model: fresh.modelFor("generate", { fallback: false }),
        prompt: "Hello",
        maxRetries: 0,
      }),
    ).rejects.toThrow("Simulated outage of claude-opus-5-5");
  });

  test("stands no route behind the first when FALLBACK is off", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    vi.stubEnv("OUTAGE", "claude-opus-5-5");
    vi.stubEnv("FALLBACK", "off");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    await expect(
      generateText({
        model: fresh.modelFor("generate"),
        prompt: "Hello",
        maxRetries: 0,
      }),
    ).rejects.toThrow("Simulated outage of claude-opus-5-5");
  });

  test("fails when the first route can't be made", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    expect(() => fresh.modelFor("chat")).toThrow(fresh.ModelSetupError);
  });
});
