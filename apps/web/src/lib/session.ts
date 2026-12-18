import {
  costOf,
  type Message,
  type Price,
  priceOf,
  type Provider,
  type StreamEvents,
  UnansweredError,
  type Usage,
} from "@/lib/providers";
import type { Tool } from "@/lib/tools";

// One conversation with WorkBot: the provider and model answering now, the
// system prompt, the messages so far, and what each turn used. The terminal
// chat (cli/chat.ts) is a thin loop around it, so the session can be tested
// without a terminal or a network.

export type Settings = {
  maxTokens: number;
  effort?: string;
  temperature?: number;
  // The tools the model may call on every turn.
  tools?: readonly Tool[];
};

// A turn records the model that answered it and that model's price at the
// time, so switching models later doesn't reprice it, and the usage of each
// request it made: one per round of tool calls.
export type Turn = {
  provider: Provider["name"];
  model: string;
  price: Price | undefined;
  usage: Usage[];
};

export type Cost = {
  inputTokens: number;
  outputTokens: number;
  // The priced turns only.
  dollars: number;
  // Models that answered a turn and have no published price on the list.
  unpriced: string[];
};

export class Session {
  provider: Provider;
  model: string;
  system: string;
  readonly settings: Settings;
  readonly messages: Message[] = [];
  readonly turns: Turn[] = [];

  constructor(options: {
    provider: Provider;
    model?: string;
    system: string;
    settings: Settings;
  }) {
    this.provider = options.provider;
    this.model = options.model ?? options.provider.models[0].id;
    this.system = options.system;
    this.settings = options.settings;
  }

  // Sends one message and streams the reply to events, tool calls included.
  // Both messages join the history only when the reply arrives whole, so a
  // failed turn leaves the conversation as it was. The tool calls stay out
  // of the history: the next turn reads the answer they led to.
  async send(text: string, events: StreamEvents): Promise<Usage[]> {
    const question: Message = { role: "user", content: text };
    let reply = "";
    let usage: Usage[];
    try {
      usage = await this.provider.stream(
        {
          model: this.model,
          system: this.system,
          messages: [...this.messages, question],
          ...this.settings,
        },
        {
          ...events,
          text: (chunk) => {
            reply += chunk;
            events.text(chunk);
          },
        },
      );
    } catch (error) {
      // A declined reply was still billed, so the cost counts it.
      if (error instanceof UnansweredError) this.record(error.usage);
      throw error;
    }
    // The call was billed even if it brought no text.
    this.record(usage);
    if (!reply) {
      // The APIs reject an empty assistant message on the next turn.
      throw new Error(
        "The model sent no text, so the turn was not kept. A thinking model can spend all of --max-tokens before it answers.",
      );
    }
    this.messages.push(question, { role: "assistant", content: reply });
    return usage;
  }

  // Counts billed requests in the cost. A turn records its own; the research
  // chain records each of its calls, made on other models.
  record(usage: Usage[], model: string = this.model): void {
    this.turns.push({
      provider: this.provider.name,
      model,
      price: priceOf(this.provider, model),
      usage,
    });
  }

  // Adds a question and its answer from outside send(), such as a research
  // run, so the next turn can follow up on it.
  remember(question: string, answer: string): void {
    this.messages.push(
      { role: "user", content: question },
      { role: "assistant", content: answer },
    );
  }

  // Switches the provider and model for the turns that follow. The history
  // is text, so the next model reads the whole conversation.
  use(provider: Provider, model: string = provider.models[0].id): void {
    this.provider = provider;
    this.model = model;
  }

  cost(): Cost {
    const total: Cost = {
      inputTokens: 0,
      outputTokens: 0,
      dollars: 0,
      unpriced: [],
    };
    for (const turn of this.turns) {
      for (const request of turn.usage) {
        total.inputTokens += request.inputTokens;
        total.outputTokens += request.outputTokens;
        if (turn.price) total.dollars += costOf(turn.price, request);
      }
      if (!turn.price && !total.unpriced.includes(turn.model)) {
        total.unpriced.push(turn.model);
      }
    }
    return total;
  }
}
