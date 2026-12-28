import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "@/lib/config";
import { inputSchema, runTool, type Tool, type ToolCall } from "@/lib/tool";

export type { ToolCall } from "@/lib/tool";

// WorkBot calls a model through a Provider. Anthropic and OpenAI each have
// their own SDK, with their own request and response shapes; a Provider hides
// them, so the rest of WorkBot sends a conversation and gets the reply's text
// and its token counts back, whichever company serves the model.

// US dollars per million tokens, as each company publishes them. Some models
// charge more for a long prompt: every token of a request whose prompt is over
// longPrompt.above tokens is priced at the longPrompt rates. A prompt token
// read from the provider's cache costs cacheRead, and one written to it
// cacheWrite; a list without them prices those tokens as input.
export type Rates = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
};

export type Price = Rates & { longPrompt?: Rates & { above: number } };

export type Model = { id: string; price: Price };

// A conversation holds text only. Claude's thinking blocks are bound to the
// model and the conversation that produced them, and OpenAI's reasoning items
// to OpenAI, so a history that can move between providers keeps the text.
export type Message = { role: "user" | "assistant"; content: string };

export type Completion = {
  model: string;
  system: string;
  messages: Message[];
  maxTokens: number;
  // How hard a reasoning model thinks; each provider lists the levels it takes.
  effort?: string;
  // Randomness from 0 to 1. The current Claude models reject it, so it is
  // sent only when set.
  temperature?: number;
  // Tools the model may call. The provider's loop runs them and sends the
  // results back until the model answers.
  tools?: readonly Tool[];
};

// The tokens of one API request. A turn with tools makes one request per
// round, and each is priced on its own, because a long-prompt price applies
// per request. The input counts the prompt's cached tokens too, read from the
// cache or written to it, when the request reports them.
export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

export type StreamEvents = {
  // The reply's text, as it arrives.
  text(delta: string): void;
  // Each tool call, once it has run, with its input and result.
  tool?(call: ToolCall): void;
};

// A turn the API billed that brought no answer to keep, such as a reply
// Claude declined partway through. It carries the usage, so the session's
// cost still counts the requests.
export class UnansweredError extends Error {
  readonly usage: Usage[];
  // Whether the last request in usage is the one that failed, billed: a
  // declined reply's, or a response the provider failed after it used
  // tokens. Otherwise, as a request that failed after earlier rounds were
  // billed comes wrapped, its error is the cause, and every request in
  // usage succeeded.
  readonly lastFailed: boolean;

  constructor(
    message: string,
    usage: Usage[],
    options?: ErrorOptions & { lastFailed?: boolean },
  ) {
    super(message, options);
    this.name = "UnansweredError";
    this.usage = usage;
    this.lastFailed = options?.lastFailed ?? options?.cause === undefined;
  }
}

export type Provider = {
  name: "anthropic" | "openai";
  // The first model is the default.
  models: readonly Model[];
  // The model on the list for quick side tasks, such as extracting memories
  // and summarizing history, while the default answers.
  small: Model["id"];
  efforts: readonly string[];
  // Whether its key is set, given or from the environment, so its models can
  // be called. A provider a test scripts leaves it out.
  hasKey?: boolean;
  // Streams the reply to events.text, runs the tools the model asks for,
  // and resolves with the usage of each request it made.
  stream(completion: Completion, events: StreamEvents): Promise<Usage[]>;
};

// A turn gets up to 8 rounds. The last one still describes the tools but
// lets the model call none, so the turn ends with an answer.
export const MAX_ROUNDS = 8;

// The text of every round reaches events.text, so "Let me work that out."
// and the answer after the tool call are joined with a blank line.
function roundText(events: StreamEvents) {
  let earlier = false;
  let current = false;
  return {
    nextRound() {
      earlier ||= current;
      current = false;
    },
    write(delta: string) {
      if (earlier && !current) events.text("\n\n");
      current = true;
      events.text(delta);
    },
  };
}

export type ProviderOptions = {
  apiKey?: string;
  // The tests pass a fake fetch, so they need no network.
  fetch?: typeof fetch;
};

// Both SDKs retry rate limits (429), Anthropic's overloaded API (529) and
// other server errors with backoff. After the third retry the error reaches
// the caller.
const MAX_RETRIES = 3;

// Prices from https://platform.claude.com/docs/en/about-claude/pricing, on
// 2026-10-25. A cache read costs a twentieth of the input price on Opus and
// Sonnet and a tenth on Haiku, and a cache write 1.25 times it.
const ANTHROPIC_MODELS = [
  {
    id: "claude-opus-5-5",
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  },
  {
    id: "claude-sonnet-5-5",
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  {
    id: "claude-haiku-5-5",
    price: {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      longPrompt: {
        above: 100_000,
        input: 0.5,
        output: 2.5,
        cacheRead: 0.05,
        cacheWrite: 0.625,
      },
    },
  },
] as const satisfies readonly Model[];

const ANTHROPIC_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export function anthropic(options: ProviderOptions = {}): Provider {
  // Created on the first call, not when the provider is chosen, so a missing
  // key fails at the request, where the error can be shown.
  let client: Anthropic | undefined;

  return {
    name: "anthropic",
    models: ANTHROPIC_MODELS,
    small: "claude-haiku-5-5",
    efforts: ANTHROPIC_EFFORTS,
    hasKey: Boolean(options.apiKey ?? config.anthropicApiKey),
    async stream(completion, events) {
      client ??= new Anthropic({
        apiKey: options.apiKey ?? config.anthropicApiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      });
      const sdk = client;
      const effort = pick(ANTHROPIC_EFFORTS, completion.effort, "Anthropic");
      const tools = completion.tools ?? [];
      const definitions: Anthropic.Tool[] = tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: inputSchema(tool) as Anthropic.Tool.InputSchema,
        // Streams a tool's input as the model writes it. Nothing runs
        // before the final message, so it costs nothing now and helps with
        // large inputs later.
        eager_input_streaming: true,
      }));
      const messages: Anthropic.MessageParam[] = [...completion.messages];
      const usage: Usage[] = [];
      const text = roundText(events);
      return keepingUsage(usage, async () => {
        for (let round = 1; ; round++) {
          text.nextRound();
          const stream = sdk.messages.stream({
            model: completion.model,
            max_tokens: completion.maxTokens,
            system: completion.system,
            messages,
            ...(definitions.length > 0 && {
              tools: definitions,
              ...(round === MAX_ROUNDS && { tool_choice: { type: "none" } }),
            }),
            ...(effort && { output_config: { effort } }),
            ...(completion.temperature !== undefined && {
              temperature: completion.temperature,
            }),
          });
          let message: Anthropic.Message;
          try {
            for await (const event of stream) {
              if (
                event.type === "content_block_delta" &&
                event.delta.type === "text_delta"
              ) {
                text.write(event.delta.text);
              }
            }
            message = await stream.finalMessage();
          } catch (error) {
            // The SDK's own error, not the API's or an abort, as for a
            // stream that sent nothing or ended with no message: the
            // connection gave out.
            if (
              error instanceof Anthropic.AnthropicError &&
              !(error instanceof Anthropic.APIError) &&
              !(error instanceof Anthropic.APIUserAbortError)
            ) {
              throw endedEarly(error);
            }
            throw error;
          }
          // Cache writes and reads are prompt tokens too, priced at the
          // cache's rates. The terminal sets no cache breakpoints, so both
          // are usually 0.
          const read = message.usage.cache_read_input_tokens ?? 0;
          const written = message.usage.cache_creation_input_tokens ?? 0;
          usage.push({
            inputTokens: message.usage.input_tokens + written + read,
            outputTokens: message.usage.output_tokens,
            ...(read > 0 && { cacheReadTokens: read }),
            ...(written > 0 && { cacheWriteTokens: written }),
          });
          // Claude's safety classifiers can stop a reply, even partway
          // through. What streamed is then not an answer, so the turn fails,
          // though the requests were billed.
          if (message.stop_reason === "refusal") {
            const category = message.stop_details?.category;
            throw new UnansweredError(
              `Claude declined to answer${category ? ` (${category})` : ""}.`,
              usage,
            );
          }
          // Any stop but a tool call ends the turn. That includes max_tokens
          // inside a tool call: its input is cut off, and it must never run.
          if (message.stop_reason !== "tool_use" || round === MAX_ROUNDS) {
            return usage;
          }
          const calls = message.content.filter(
            (block): block is Anthropic.ToolUseBlock =>
              block.type === "tool_use",
          );
          // The message goes back unchanged, thinking blocks included, and
          // every result goes back in one user message, in the calls' order.
          messages.push({ role: "assistant", content: message.content });
          const results = await Promise.all(
            calls.map(async (call) => {
              const result = await runTool(tools, call.name, call.input);
              events.tool?.(result);
              return result;
            }),
          );
          messages.push({
            role: "user",
            content: calls.map((call, index) => ({
              type: "tool_result",
              tool_use_id: call.id,
              content: results[index].result,
              ...(results[index].failed && { is_error: true }),
            })),
          });
        }
      });
    },
  };
}

// Prices from https://developers.openai.com/api/docs/pricing. The list has
// no cached rates, so a cached token is priced as input, which overstates it.
const LONG_PROMPT = 272_000;
const OPENAI_MODELS = [
  {
    id: "gpt-6.3-astra",
    price: {
      input: 8,
      output: 40,
      longPrompt: { above: LONG_PROMPT, input: 16, output: 60 },
    },
  },
  {
    id: "gpt-6.2-sol",
    price: {
      input: 2,
      output: 10,
      longPrompt: { above: LONG_PROMPT, input: 4, output: 15 },
    },
  },
  {
    id: "gpt-6-luna",
    price: {
      input: 0.1,
      output: 0.5,
      longPrompt: { above: LONG_PROMPT, input: 0.2, output: 0.75 },
    },
  },
  { id: "gpt-5.4-mini", price: { input: 0.75, output: 4.5 } },
] as const satisfies readonly Model[];

const OPENAI_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

// A response's usage. OpenAI caches a long prompt's prefix on its own, and
// counts the cached tokens, read and written, within the input.
function openaiUsage(response: OpenAI.Responses.Response): Usage {
  const details = response.usage?.input_tokens_details;
  const read = details?.cached_tokens ?? 0;
  const written = details?.cache_write_tokens ?? 0;
  return {
    inputTokens: response.usage?.input_tokens ?? 0,
    outputTokens: response.usage?.output_tokens ?? 0,
    ...(read > 0 && { cacheReadTokens: read }),
    ...(written > 0 && { cacheWriteTokens: written }),
  };
}

export function openai(options: ProviderOptions = {}): Provider {
  let client: OpenAI | undefined;

  return {
    name: "openai",
    models: OPENAI_MODELS,
    small: "gpt-6-luna",
    efforts: OPENAI_EFFORTS,
    hasKey: Boolean(options.apiKey ?? config.openaiApiKey),
    async stream(completion, events) {
      client ??= new OpenAI({
        apiKey: options.apiKey ?? config.openaiApiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      });
      const sdk = client;
      const effort = pick(OPENAI_EFFORTS, completion.effort, "OpenAI");
      const tools = completion.tools ?? [];
      // Strict tools make the model's arguments match the schema. The run
      // function parses them again anyway, as the one check for both
      // providers.
      const definitions: OpenAI.Responses.FunctionTool[] = tools.map(
        (tool) => ({
          type: "function",
          name: tool.name,
          description: tool.description,
          parameters: inputSchema(tool),
          strict: true,
        }),
      );
      let input: OpenAI.Responses.ResponseInput = [...completion.messages];
      const usage: Usage[] = [];
      const text = roundText(events);
      return keepingUsage(usage, async () => {
        for (let round = 1; ; round++) {
          text.nextRound();
          const stream = await sdk.responses.create({
            model: completion.model,
            instructions: completion.system,
            input,
            max_output_tokens: completion.maxTokens,
            // The conversation lives in WorkBot, not on OpenAI's servers, so
            // the reasoning items come back encrypted, to be sent with the
            // next round: a reasoning model needs them to continue.
            store: false,
            stream: true,
            ...(definitions.length > 0 && {
              tools: definitions,
              tool_choice: round === MAX_ROUNDS ? "none" : "auto",
              include: ["reasoning.encrypted_content"],
            }),
            ...(effort && { reasoning: { effort } }),
            ...(completion.temperature !== undefined && {
              temperature: completion.temperature,
            }),
          });
          let response: OpenAI.Responses.Response | undefined;
          for await (const event of stream) {
            switch (event.type) {
              case "response.output_text.delta":
                text.write(event.delta);
                break;
              // A finished reply, or one cut off at max_output_tokens. Both
              // report what they used.
              case "response.completed":
              case "response.incomplete":
                response = event.response;
                break;
              // The error keeps OpenAI's code, such as server_error, so a
              // passing failure can be told from one that would fail anywhere.
              // A failed response was still billed for what it used, which
              // the error carries, so the attempt counts beside the one
              // that replaces it.
              case "response.failed": {
                const code = event.response.error?.code ?? null;
                const failure = Object.assign(
                  new Error(
                    event.response.error?.message ??
                      "OpenAI's response failed.",
                  ),
                  { code },
                );
                throw Object.assign(
                  new UnansweredError(
                    failure.message,
                    [...usage, openaiUsage(event.response)],
                    { cause: failure, lastFailed: true },
                  ),
                  { code },
                );
              }
              case "error":
                throw Object.assign(new Error(event.message), {
                  code: event.code,
                });
            }
          }
          if (!response) {
            throw endedEarly();
          }
          usage.push(openaiUsage(response));
          // A reply cut off at max_output_tokens ends the turn, even in the
          // middle of a call, whose arguments are then incomplete.
          const calls = response.output.filter(
            (item): item is OpenAI.Responses.ResponseFunctionToolCall =>
              item.type === "function_call",
          );
          if (
            response.status !== "completed" ||
            calls.length === 0 ||
            round === MAX_ROUNDS
          ) {
            return usage;
          }
          const results = await Promise.all(
            calls.map(async (call) => {
              const result = await runTool(
                tools,
                call.name,
                parseArguments(call.arguments),
              );
              events.tool?.(result);
              return result;
            }),
          );
          input = [
            ...input,
            ...response.output.filter(
              (item) =>
                item.type === "reasoning" ||
                item.type === "function_call" ||
                item.type === "message",
            ),
            ...calls.map((call, index) => ({
              type: "function_call_output" as const,
              call_id: call.call_id,
              output: results[index].result,
            })),
          ];
        }
      });
    },
  };
}

export const providers = { anthropic, openai } as const;
export type ProviderName = keyof typeof providers;

// A model's price from whichever provider lists it, or undefined for a model
// on neither list. Ids are unique across providers, and a gateway id such as
// openai/gpt-5.4-mini is priced as gpt-5.4-mini.
export function priceOfModel(id: string): Price | undefined {
  const bare = id.slice(id.lastIndexOf("/") + 1);
  for (const provider of Object.values(providers)) {
    const price = priceOf(provider(), id) ?? priceOf(provider(), bare);
    if (price) return price;
  }
  return undefined;
}

// A raw stream that ended before its final message or response: the
// connection gave out, so another model may answer.
function endedEarly(cause?: unknown): Error {
  return Object.assign(
    new Error("The stream ended before its answer.", { cause }),
    { code: "stream_ended_early" },
  );
}

// The kinds of error that are passing, as the providers name them in a
// body or a stream's error: Anthropic's overloaded and rate-limit errors,
// its 500 and its timeout, and OpenAI's server and rate-limit codes.
export const PASSING_ERRORS: ReadonlySet<string> = new Set([
  // WorkBot's own, for a stream that ended before its answer (see below).
  "stream_ended_early",
  "overloaded_error",
  "rate_limit_error",
  "api_error",
  "timeout_error",
  "server_error",
  "rate_limit_exceeded",
]);

// Whether an error, or the body it carries, names a passing kind.
export function namesPassingError(error: unknown): boolean {
  const body = error as
    | {
        type?: unknown;
        code?: unknown;
        error?: { type?: unknown; code?: unknown };
      }
    | null
    | undefined;
  return [body?.type, body?.code, body?.error?.type, body?.error?.code].some(
    (kind) => typeof kind === "string" && PASSING_ERRORS.has(kind),
  );
}

// The network codes of a connection that dropped, as Node's fetch reports
// them under a TypeError's cause.
const DROPPED = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

// A connection lost mid-read, as fetch raises it: a TypeError, not an API
// error, alone or as the cause of the SDK error that wraps it, as
// Anthropic's MessageStream does. A deliberate abort is no such failure.
function droppedConnection(error: unknown, depth = 0): boolean {
  if (depth > 3 || !(error instanceof Error)) return false;
  if (error.name === "AbortError") return false;
  if (error instanceof TypeError) {
    const code = (error.cause as { code?: unknown } | undefined)?.code;
    if (
      (typeof code === "string" && DROPPED.has(code)) ||
      /^(fetch failed|terminated)$/.test(error.message)
    ) {
      return true;
    }
  }
  return droppedConnection(error.cause, depth + 1);
}

// A failure another model may not have: an API that is down (5xx), busy
// (429) or slow (408), or out of reach, by its status or, for an error a
// stream sent with no status, by its kind, or a connection that dropped.
// A bad request or key would fail on any model, and a declined answer is
// the model's own.
export function isTransient(error: unknown): boolean {
  if (
    error instanceof Anthropic.APIConnectionError ||
    error instanceof OpenAI.APIConnectionError ||
    droppedConnection(error)
  ) {
    return true;
  }
  // The raw SDKs name it status, and the AI SDK's adapters statusCode on
  // an error a stream sends.
  const { status, statusCode } =
    (error as { status?: unknown; statusCode?: unknown } | null) ?? {};
  const code = typeof status === "number" ? status : statusCode;
  if (typeof code === "number") {
    return code === 408 || code === 429 || code >= 500;
  }
  return namesPassingError(error);
}

// The provider whose list holds the model, if any does.
export function providerOfModel(id: string): ProviderName | undefined {
  return (Object.keys(providers) as ProviderName[]).find((name) =>
    providers[name]().models.some((model) => model.id === id),
  );
}

// The model's price, or undefined when it has no published price on the list.
export function priceOf(provider: Provider, model: string): Price | undefined {
  return provider.models.find((entry) => entry.id === model)?.price;
}

// What one call cost in US dollars, at the rates its prompt length falls in,
// with its cached tokens at the cache's rates. It takes the price, or the
// model's id, which costs 0 when the model has no published price, as in the
// session's /cost.
export function costOf(model: Price | string, usage: Usage): number {
  const price = typeof model === "string" ? priceOfModel(model) : model;
  if (!price) return 0;
  const rates =
    price.longPrompt && usage.inputTokens > price.longPrompt.above
      ? price.longPrompt
      : price;
  const read = usage.cacheReadTokens ?? 0;
  const written = usage.cacheWriteTokens ?? 0;
  const fresh = Math.max(0, usage.inputTokens - read - written);
  return (
    (fresh * rates.input +
      read * (rates.cacheRead ?? rates.input) +
      written * (rates.cacheWrite ?? rates.input) +
      usage.outputTokens * rates.output) /
    1_000_000
  );
}

// A request can fail after earlier rounds of the turn were billed, after
// its retries or on a network error. The error then carries the usage so
// far, with its own message, so the session's cost still counts it.
async function keepingUsage<T>(
  usage: Usage[],
  loop: () => Promise<T>,
): Promise<T> {
  try {
    return await loop();
  } catch (error) {
    if (error instanceof UnansweredError || usage.length === 0) throw error;
    throw new UnansweredError(
      error instanceof Error ? error.message : String(error),
      usage,
      { cause: error },
    );
  }
}

// The arguments arrive as a JSON string. Text that isn't JSON goes on as it
// is, so the schema check reports it to the model.
function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function pick<T extends string>(
  levels: readonly T[],
  effort: string | undefined,
  provider: string,
): T | undefined {
  if (effort === undefined) return undefined;
  const level = levels.find((candidate) => candidate === effort);
  if (!level) {
    throw new Error(
      `${provider} takes effort ${levels.join(", ")}, not "${effort}".`,
    );
  }
  return level;
}
