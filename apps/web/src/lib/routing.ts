import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { APICallError, wrapLanguageModel } from "ai";
import { config } from "@/lib/config";
import { isTransient, type ProviderName, providers } from "@/lib/providers";
import { SIMULATED_OUTAGE, traced } from "@/lib/tracing";

// A model as the AI SDK's middleware takes and gives it.
type Model = ReturnType<typeof traced>;

// Every model call in WorkBot names its task, and one table picks the model
// for it. A route is a provider and a size, such as anthropic/small,
// resolved against the provider's list in src/lib/providers.ts, where the
// model ids and prices live, so no call site names a model. Two calls stay
// off the table: the reply pipeline, which runs on the Claude Agent SDK and
// Claude Code's sign-in, and the framework comparison, which runs one model
// on purpose.

export const TASKS = [
  // The web chat's answer.
  "chat",
  // A page the model lays out (/dashboards).
  "generate",
  // The research analyst, one agent that reads the sources and writes the
  // report.
  "research",
  // A chat history cut to its budget, and a recording's summary.
  "summarize",
  // Memories from a chat turn, and a document's kind and fields.
  "extract",
  // A message's team and priority, and the voice line's turns.
  "triage",
  // A recording's frames, a scraped page and the browser agent's
  // screenshots.
  "read",
  // The eval's judge, which scores another model's answers.
  "judge",
] as const;
export type Task = (typeof TASKS)[number];

const PROVIDER_NAMES = Object.keys(providers) as ProviderName[];

// small is the provider's model for quick, fixed-shape work, and large its
// default, the first on its list.
export const SIZES = ["small", "large"] as const;
export type Size = (typeof SIZES)[number];
export type Route = `${ProviderName}/${Size}`;

export const allRoutes: readonly Route[] = PROVIDER_NAMES.flatMap((name) =>
  SIZES.map((size): Route => `${name}/${size}`),
);

// Each task's routes, in order: the first answers, and each one behind it
// takes a call the one before failed for a passing reason (chain, below):
// the other size, then the other provider's, which is left out without a
// key. The first routes follow what pnpm routes measured, and
// docs/routing.md gives each row's reason: the chat, extraction and triage
// score the same on the small model at a thirtieth of the price or less, as
// the research analyst does on the golden set's answer cases (Day 26),
// pages have no eval and stay large, and the judge is large so it doesn't
// grade the chat's own answers.
export const routes: Readonly<Record<Task, readonly Route[]>> = {
  chat: ["anthropic/small", "anthropic/large", "openai/small"],
  generate: ["anthropic/large", "anthropic/small", "openai/large"],
  research: ["anthropic/small", "anthropic/large", "openai/small"],
  summarize: ["anthropic/small", "anthropic/large", "openai/small"],
  extract: ["anthropic/small", "anthropic/large", "openai/small"],
  triage: ["anthropic/small", "anthropic/large", "openai/small"],
  read: ["anthropic/small", "anthropic/large", "openai/small"],
  judge: ["anthropic/large", "anthropic/small", "openai/large"],
};

// Why a model can't be made, such as a provider with no key. A route answers
// 503 with the message.
export class ModelSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelSetupError";
  }
}

function isTask(name: string): name is Task {
  return (TASKS as readonly string[]).includes(name);
}

function isRoute(name: string): name is Route {
  return (allRoutes as readonly string[]).includes(name);
}

// ROUTES's task=provider/size pairs, such as "chat=anthropic/small", apart
// by commas or spaces. A pair that names no task or no route throws with
// the list of both, rather than routing to a default, and an empty ROUTES
// overrides nothing.
export function parseRoutes(
  text: string | undefined,
): Partial<Record<Task, Route>> {
  const overrides: Partial<Record<Task, Route>> = {};
  for (const pair of (text ?? "").split(/[\s,]+/).filter(Boolean)) {
    const [task, route, ...rest] = pair.split("=");
    if (
      task === undefined ||
      route === undefined ||
      rest.length > 0 ||
      !isTask(task) ||
      !isRoute(route)
    ) {
      throw new ModelSetupError(
        `ROUTES holds task=route pairs, and "${pair}" isn't one. The tasks are ${TASKS.join(", ")}, and the routes ${allRoutes.join(", ")}.`,
      );
    }
    overrides[task] = route;
  }
  return overrides;
}

// A table with the overrides: each replaces its task's first route and
// keeps the rest behind it, in order, less the override itself.
export function routesWith(
  overrides: Partial<Record<Task, Route>>,
  base: Readonly<Record<Task, readonly Route[]>> = routes,
): Record<Task, readonly Route[]> {
  return Object.fromEntries(
    TASKS.map((task) => {
      const override = overrides[task];
      const own = base[task];
      return [
        task,
        override === undefined
          ? own
          : [override, ...own.slice(1).filter((route) => route !== override)],
      ];
    }),
  ) as Record<Task, readonly Route[]>;
}

// Checked at the first call that needs a routed model, not when the module
// loads: a bad ROUTES then fails that call with what it accepts, as a
// ModelSetupError its caller answers, and leaves alone a module that only
// imports this one, such as the workflows' serve route.
let table: Record<Task, readonly Route[]> | undefined;

// The provider and model id a route names.
export function modelOf(route: Route): { provider: ProviderName; id: string } {
  const [provider, size] = route.split("/") as [ProviderName, Size];
  const list = providers[provider]();
  return {
    provider,
    id: size === "small" ? list.small : list.models[0].id,
  };
}

// A task's routes, overrides applied.
export function routesFor(task: Task): readonly Route[] {
  table ??= routesWith(parseRoutes(config.routes));
  return table[task];
}

// Whether OUTAGE names this model, by its id or its provider's name.
function inOutage(provider: ProviderName, id: string): boolean {
  return config.outage === provider || config.outage === id;
}

// The error a rehearsed outage fails a model's call with, when OUTAGE names
// the model or its provider: a 503, as a provider that is down answers.
export function outageOf(
  provider: ProviderName,
  id: string,
): APICallError | undefined {
  if (!inOutage(provider, id)) return undefined;
  return new APICallError({
    message: `Simulated outage of ${id}`,
    url: `outage://${id}`,
    requestBodyValues: {},
    statusCode: 503,
    isRetryable: true,
    data: { type: SIMULATED_OUTAGE },
  });
}

// A model whose every call fails before the network, as a 503 would, so the
// fallback can be rehearsed on a development machine: the failure goes
// through the trace like a real one.
function withOutage(model: Model, provider: ProviderName, id: string): Model {
  const fail = (): never => {
    throw outageOf(provider, id);
  };
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async () => fail(),
      wrapStream: async () => fail(),
    },
  });
}

// A model through its provider's AI SDK adapter, with the provider's key.
// Every call it makes is traced (src/lib/tracing.ts), under the withTrace it
// runs in, a rehearsed outage's too.
export function aiModel(
  provider: ProviderName,
  id: string,
  apiKey?: string,
): Model {
  const outage = (model: Model) =>
    answering(
      traced(inOutage(provider, id) ? withOutage(model, provider, id) : model),
    );
  if (provider === "anthropic") {
    const key = apiKey ?? config.anthropicApiKey;
    if (!key) {
      throw new ModelSetupError(
        `${id} runs on Anthropic, and ANTHROPIC_API_KEY isn't set.`,
      );
    }
    return outage(createAnthropic({ apiKey: key })(id));
  }
  const key = apiKey ?? config.openaiApiKey;
  if (!key) {
    throw new ModelSetupError(
      `${id} runs on OpenAI, and OPENAI_API_KEY isn't set.`,
    );
  }
  return outage(createOpenAI({ apiKey: key })(id));
}

// A failure the next model may answer: a provider that is down (5xx), busy
// (429), slow (408) or out of reach, as the AI SDK's adapters mark them
// retryable, or as the providers name them (isTransient), a stream's
// error and a dropped connection's included. A bad request (400) or key
// (401) would fail on any model, and a deliberate abort is no failure.
function passing(error: unknown): boolean {
  if (APICallError.isInstance(error)) {
    // By its status when it has one: the AI SDK's own retry policy marks a
    // 409 retryable too, which no other model would answer differently.
    const status = error.statusCode;
    if (typeof status === "number" && status >= 400) {
      return status === 408 || status === 429 || status >= 500;
    }
    // Under 400, the request succeeded and the transport failed after it,
    // such as a body cut off after a 200: retryable as the SDK marks it.
    // None means the request never got an answer, such as no connection.
    return error.isRetryable;
  }
  return isTransient(error);
}

type Streamed = Awaited<ReturnType<Model["doStream"]>>;
type StreamPart =
  Streamed["stream"] extends ReadableStream<infer Part> ? Part : never;

// The parts a stream sends before its output, which carry no reply yet: a
// provider's own custom parts among them, such as the Anthropic adapter's
// anthropic.message_start, which the chat leaves off the page.
const PREAMBLE = new Set<string>([
  "stream-start",
  "response-metadata",
  "raw",
  "custom",
  // A keep-alive, as Anthropic sends with pings on.
  "ping",
  // A block's opening, before any of its text: the Anthropic adapter sends
  // it on content_block_start. A block's end with no text in between, as
  // OpenAI's adapter can send for an empty reasoning block, is no output
  // either: a delta between them is.
  "text-start",
  "reasoning-start",
  "text-end",
  "reasoning-end",
]);

// How long a failed stream is read on for its usage before it is handed on.
const DRAIN_MS = 2_000;

// The stream read on to its finish part or its end, at most DRAIN_MS, so the
// layers inside, such as the trace, see what the attempt used.
async function drained(
  reader: ReadableStreamDefaultReader<StreamPart>,
): Promise<void> {
  const deadline = Date.now() + DRAIN_MS;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), left);
    });
    const read = await Promise.race([reader.read(), late]).catch(
      () => "late" as const,
    );
    clearTimeout(timer);
    if (read === "late" || read.done || read.value.type === "finish") return;
  }
}

// The parts already read, then the rest of the stream as it comes.
function replayed(
  held: readonly StreamPart[],
  reader: ReadableStreamDefaultReader<StreamPart>,
): ReadableStream<StreamPart> {
  return new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of held) controller.enqueue(part);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      // A reply the connection cut off after it started finishes as
      // interrupted, which the AI SDK takes for an end: an error part goes
      // first, so the person sees why it stopped, with what had come kept.
      if (
        value.type === "finish" &&
        value.finishReason.unified === "interrupted"
      ) {
        controller.enqueue({
          type: "error",
          error: new Error("The stream was interrupted."),
        });
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

// The model, handing a call that failed for a passing reason to the next
// model with the same params. A stream is handed on only if it failed
// before its first output, by rejecting or with an error part: once it has
// output, part of the reply is on the page. The last model of a chain has
// no next: its stream that ended or was interrupted before any output
// fails as an error then, so the person sees why, not an empty reply.
function withFallback(model: Model, next: Model | undefined): Model {
  const nothing = () =>
    new Error("The stream was interrupted before any output.");
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate, params }) {
        try {
          return await doGenerate();
        } catch (error) {
          if (!passing(error) || !next) throw error;
          return next.doGenerate(params);
        }
      },
      async wrapStream({ doStream, params }) {
        let streamed: Streamed;
        try {
          streamed = await doStream();
        } catch (error) {
          if (!passing(error) || !next) throw error;
          return next.doStream(params);
        }
        // A provider can also answer a busy request with an error inside a
        // stream it has opened, as Anthropic's overloaded_error does: read
        // up to the first output, and hand on a passing failure found first.
        const reader = streamed.stream.getReader();
        const held: StreamPart[] = [];
        for (;;) {
          let read: ReadableStreamReadResult<StreamPart>;
          try {
            read = await reader.read();
          } catch (error) {
            // The stream broke before its first output: as a passing
            // failure, handed on like one it sent as a part.
            if (!passing(error) || !next) throw error;
            return next.doStream(params);
          }
          // A stream that ended before any output, or finished as
          // interrupted, as OpenAI's adapter does when the connection ends
          // without its completion, answered nothing: handed on, as a
          // dropped one is. An empty answer that finished as stopped isn't
          // one, and goes on as it is.
          if (read.done) {
            if (!next) throw nothing();
            return next.doStream(params);
          }
          const part = read.value;
          if (
            part.type === "finish" &&
            part.finishReason.unified === "interrupted"
          ) {
            const interrupted = nothing();
            void reader.cancel(interrupted).catch(() => {});
            if (!next) throw interrupted;
            return next.doStream(params);
          }
          // The last model's error goes on in its stream, as its own.
          if (part.type === "error" && passing(part.error) && next) {
            // A provider can send the failed attempt's usage after its
            // error, as OpenAI's response.failed does, so the stream is read
            // on to its finish, a moment at most, for the trace to count
            // what was billed. Then it is cancelled with the provider's
            // error, for the trace, without waiting on its cleanup, which a
            // stalled stream could hold up.
            await drained(reader);
            void reader.cancel(part.error).catch(() => {});
            return next.doStream(params);
          }
          held.push(part);
          if (!PREAMBLE.has(part.type)) break;
        }
        return { ...streamed, stream: replayed(held, reader) };
      },
    },
  });
}

// The model, marking each answer it gives with its own id, as the AI SDK
// reports it in result.response.modelId, rather than the provider's name
// for it, which can be a dated one: a chain's own modelId is its first
// model's, so the answer says which model of the chain gave it, for the
// callers that price it, such as the agent loop's budget.
function answering(model: Model): Model {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        return {
          ...result,
          response: { ...result.response, modelId: model.modelId },
        };
      },
    },
  });
}

// A route's models as one: each is the fallback of the one before. Its
// modelId is the first's, each answer names the model that gave it (see
// answering), and each model writes its own trace row.
export function chain(models: readonly [Model, ...Model[]]): Model {
  const [first, ...rest] = models;
  const behind = rest.reduceRight<Model | undefined>(
    (next, model) => withFallback(model, next),
    undefined,
  );
  return withFallback(first, behind);
}

// The model for a task: its routes' models, chained. The first must be
// made; a route behind it on a provider with no key is left out. Without
// fallback, the first alone, as an eval wants: a fallback would score
// another model under the first's name.
export function modelFor(
  task: Task,
  { fallback = config.fallback }: { fallback?: boolean } = {},
): Model {
  const [first, ...rest] = routesFor(task).map(modelOf);
  const behind = fallback
    ? rest.filter(({ provider }) => providers[provider]().hasKey !== false)
    : [];
  return chain([
    aiModel(first.provider, first.id),
    ...behind.map(({ provider, id }) => aiModel(provider, id)),
  ]);
}
