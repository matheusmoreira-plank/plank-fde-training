import {
  costOf,
  type Message,
  type Price,
  priceOf,
  priceOfModel,
  providerOfModel,
  type Provider,
  type StreamEvents,
  UnansweredError,
  type Usage,
} from "@/lib/providers";
import { outageOf } from "@/lib/routing";
import type { Tool } from "@/lib/tool";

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

// One billed request as the traces take it (src/lib/tracing.ts): what it was
// for, the model, its tokens, how long it took when it was timed alone, and
// the error of a failed one.
export type SessionCall = {
  name: string;
  model: string;
  usage: Usage;
  ms: number | null;
  // What the failed one threw.
  error?: unknown;
};

export type RecordOptions = {
  // What the requests were for, chat unless a command says otherwise.
  name?: string;
  // How long they took together.
  ms?: number;
  // What the last one threw, when it failed.
  error?: unknown;
  // Already traced where they were made, as the routing table's models are,
  // so they count in /cost only.
  traced?: boolean;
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
  // Where each billed request goes besides /cost, such as WorkBot's traces.
  private readonly trace?: (call: SessionCall) => void;

  constructor(options: {
    provider: Provider;
    model?: string;
    system: string;
    settings: Settings;
    trace?: (call: SessionCall) => void;
  }) {
    this.provider = options.provider;
    this.model = options.model ?? options.provider.models[0].id;
    this.system = options.system;
    this.settings = options.settings;
    this.trace = options.trace;
  }

  // Sends one message and streams the reply to events, tool calls included.
  // Both messages join the history only when the reply arrives whole, so a
  // failed turn leaves the conversation as it was. The tool calls stay out
  // of the history: the next turn reads the answer they led to.
  async send(text: string, events: StreamEvents): Promise<Usage[]> {
    const question: Message = { role: "user", content: text };
    let reply = "";
    let usage: Usage[];
    const started = performance.now();
    try {
      // A rehearsed outage (OUTAGE) fails the turn before the network, and
      // is traced as a failed call, as the web's models are.
      const outage = outageOf(this.provider.name, this.model);
      if (outage) throw outage;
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
      this.recordFailure(error, this.model, {
        ms: performance.now() - started,
      });
      throw error;
    }
    // The call was billed even if it brought no text.
    this.record(usage, this.model, { ms: performance.now() - started });
    if (!reply) {
      // The APIs reject an empty assistant message on the next turn.
      throw new Error(
        "The model sent no text, so the turn was not kept. A thinking model can spend all of --max-tokens before it answers.",
      );
    }
    this.messages.push(question, { role: "assistant", content: reply });
    return usage;
  }

  // Counts billed requests in the cost, and traces each one. A turn records
  // its own; the research chain records each of its calls, made on other
  // models.
  record(
    usage: Usage[],
    model: string = this.model,
    options: RecordOptions = {},
  ): void {
    // A call the research chain made on another provider's model, as its
    // routes may choose, belongs to that provider, and is priced from its
    // list.
    const own = priceOf(this.provider, model);
    this.turns.push({
      provider: own
        ? this.provider.name
        : (providerOfModel(model) ?? this.provider.name),
      model,
      price: own ?? priceOfModel(model),
      usage,
    });
    if (!options.traced) this.traceCalls(usage, model, options);
  }

  // Counts and traces what a failed turn or command left. A declined reply's
  // request is the last billed one, and the cost counts it, as a response
  // the provider failed after it used tokens. A request that
  // failed after earlier rounds were billed comes wrapped, with its error as
  // the cause: the billed ones succeeded, untimed, and the failed one is a
  // trace of its own. Without any billed request, the failed one is traced
  // alone.
  recordFailure(
    error: unknown,
    model: string = this.model,
    options: Pick<RecordOptions, "name" | "ms"> = {},
  ): void {
    if (!(error instanceof UnansweredError)) {
      this.traceCalls([], model, { ...options, error });
    } else if (error.lastFailed) {
      // The last billed request is the failed one, traced once, as failed.
      this.record(error.usage, model, {
        ...options,
        error: error.cause ?? error,
      });
    } else {
      this.record(error.usage, model, { name: options.name });
      this.traceCalls([], model, { name: options.name, error: error.cause });
    }
  }

  // One trace per request, since each is priced on its own. The time belongs
  // to a request only when it was the only one, and the error to the last.
  private traceCalls(
    usage: Usage[],
    model: string,
    options: RecordOptions,
  ): void {
    if (!this.trace) return;
    const requests =
      usage.length > 0 ? usage : [{ inputTokens: 0, outputTokens: 0 }];
    requests.forEach((request, index) => {
      this.trace?.({
        name: options.name ?? "chat",
        model,
        usage: request,
        ms: requests.length === 1 ? (options.ms ?? null) : null,
        error: index === requests.length - 1 ? options.error : undefined,
      });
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
