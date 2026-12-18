import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "@/lib/config";

// WorkBot calls a model through a Provider. Anthropic and OpenAI each have
// their own SDK, with their own request and response shapes; a Provider hides
// them, so the rest of WorkBot sends a conversation and gets the reply's text
// and its token counts back, whichever company serves the model.

// US dollars per million tokens, as each company publishes them. Some models
// charge more for a long prompt: every token of a request whose prompt is over
// longPrompt.above tokens is priced at the longPrompt rates.
export type Price = {
  input: number;
  output: number;
  longPrompt?: { above: number; input: number; output: number };
};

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
};

export type Usage = { inputTokens: number; outputTokens: number };

// A call the API billed that brought no answer to keep, such as a reply
// Claude declined partway through. It carries the usage, so the session's
// cost still counts the call.
export class UnansweredError extends Error {
  readonly usage: Usage;

  constructor(message: string, usage: Usage) {
    super(message);
    this.name = "UnansweredError";
    this.usage = usage;
  }
}

export type Provider = {
  name: "anthropic" | "openai";
  // The first model is the default.
  models: readonly Model[];
  efforts: readonly string[];
  // Streams the reply's text to onText as it arrives, and resolves with the
  // tokens the call used.
  stream(
    completion: Completion,
    onText: (text: string) => void,
  ): Promise<Usage>;
};

export type ProviderOptions = {
  apiKey?: string;
  // The tests pass a fake fetch, so they need no network.
  fetch?: typeof fetch;
};

// Both SDKs retry rate limits (429), Anthropic's overloaded API (529) and
// other server errors with backoff. After the third retry the error reaches
// the caller.
const MAX_RETRIES = 3;

// Prices from https://platform.claude.com/docs/en/about-claude/pricing.
const ANTHROPIC_MODELS = [
  { id: "claude-opus-5-5", price: { input: 4, output: 20 } },
  { id: "claude-sonnet-5-5", price: { input: 2, output: 10 } },
  {
    id: "claude-haiku-5-5",
    price: {
      input: 0.1,
      output: 0.5,
      longPrompt: { above: 100_000, input: 0.5, output: 2.5 },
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
    efforts: ANTHROPIC_EFFORTS,
    async stream(completion, onText) {
      client ??= new Anthropic({
        apiKey: options.apiKey ?? config.anthropicApiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      });
      const effort = pick(ANTHROPIC_EFFORTS, completion.effort, "Anthropic");
      const stream = client.messages.stream({
        model: completion.model,
        max_tokens: completion.maxTokens,
        system: completion.system,
        messages: completion.messages,
        ...(effort && { output_config: { effort } }),
        ...(completion.temperature !== undefined && {
          temperature: completion.temperature,
        }),
      });
      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          onText(event.delta.text);
        }
      }
      const message = await stream.finalMessage();
      const usage: Usage = {
        // Cache writes and reads are prompt tokens too. WorkBot sets no cache
        // breakpoints, so both are usually 0.
        inputTokens:
          message.usage.input_tokens +
          (message.usage.cache_creation_input_tokens ?? 0) +
          (message.usage.cache_read_input_tokens ?? 0),
        outputTokens: message.usage.output_tokens,
      };
      // Claude's safety classifiers can stop a reply, even partway through.
      // What streamed is then not an answer, so the turn fails, though the
      // call was billed.
      if (message.stop_reason === "refusal") {
        const category = message.stop_details?.category;
        throw new UnansweredError(
          `Claude declined to answer${category ? ` (${category})` : ""}.`,
          usage,
        );
      }
      return usage;
    },
  };
}

// Prices from https://developers.openai.com/api/docs/pricing.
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

export function openai(options: ProviderOptions = {}): Provider {
  let client: OpenAI | undefined;

  return {
    name: "openai",
    models: OPENAI_MODELS,
    efforts: OPENAI_EFFORTS,
    async stream(completion, onText) {
      client ??= new OpenAI({
        apiKey: options.apiKey ?? config.openaiApiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      });
      const effort = pick(OPENAI_EFFORTS, completion.effort, "OpenAI");
      const events = await client.responses.create({
        model: completion.model,
        instructions: completion.system,
        input: completion.messages,
        max_output_tokens: completion.maxTokens,
        // The conversation lives in WorkBot, not on OpenAI's servers.
        store: false,
        stream: true,
        ...(effort && { reasoning: { effort } }),
        ...(completion.temperature !== undefined && {
          temperature: completion.temperature,
        }),
      });
      for await (const event of events) {
        switch (event.type) {
          case "response.output_text.delta":
            onText(event.delta);
            break;
          // A finished reply, or one cut off at max_output_tokens. Both
          // report what they used.
          case "response.completed":
          case "response.incomplete": {
            const usage = event.response.usage;
            return {
              inputTokens: usage?.input_tokens ?? 0,
              outputTokens: usage?.output_tokens ?? 0,
            };
          }
          case "response.failed":
            throw new Error(
              event.response.error?.message ?? "OpenAI's response failed.",
            );
          case "error":
            throw new Error(event.message);
        }
      }
      throw new Error("OpenAI's stream ended without a final response.");
    },
  };
}

export const providers = { anthropic, openai } as const;
export type ProviderName = keyof typeof providers;

// The model's price, or undefined when it has no published price on the list.
export function priceOf(provider: Provider, model: string): Price | undefined {
  return provider.models.find((entry) => entry.id === model)?.price;
}

// What one call cost in US dollars, at the rates its prompt length falls in.
export function costOf(price: Price, usage: Usage): number {
  const rates =
    price.longPrompt && usage.inputTokens > price.longPrompt.above
      ? price.longPrompt
      : price;
  return (
    (usage.inputTokens * rates.input + usage.outputTokens * rates.output) /
    1_000_000
  );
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
