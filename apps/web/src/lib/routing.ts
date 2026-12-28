import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { config } from "@/lib/config";
import { type ProviderName, providers } from "@/lib/providers";
import { traced } from "@/lib/tracing";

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
  // The research analyst, which plans and writes the report.
  "research",
  // A chat history cut to its budget, and a recording's summary.
  "summarize",
  // Memories from a chat turn, and a document's kind and fields.
  "extract",
  // A message's team and priority, and the voice line's turns.
  "triage",
  // The specialists' reading, a recording's frames, a scraped page and the
  // browser agent's screenshots.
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

// Each task's routes, in order: the first answers.
export const routes: Readonly<Record<Task, readonly Route[]>> = {
  chat: ["anthropic/large"],
  generate: ["anthropic/large"],
  research: ["anthropic/large"],
  summarize: ["anthropic/small"],
  extract: ["anthropic/small"],
  triage: ["anthropic/small"],
  read: ["anthropic/small"],
  judge: ["anthropic/small"],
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

// Whether the provider's key is set, so its models can be called.
export function hasKey(provider: ProviderName): boolean {
  return Boolean(
    provider === "anthropic" ? config.anthropicApiKey : config.openaiApiKey,
  );
}

// A model through its provider's AI SDK adapter, with the provider's key.
// Every call it makes is traced (src/lib/tracing.ts), under the withTrace it
// runs in.
export function aiModel(
  provider: ProviderName,
  id: string,
  apiKey?: string,
): LanguageModel {
  if (provider === "anthropic") {
    const key = apiKey ?? config.anthropicApiKey;
    if (!key) {
      throw new ModelSetupError(
        `${id} runs on Anthropic, and ANTHROPIC_API_KEY isn't set.`,
      );
    }
    return traced(createAnthropic({ apiKey: key })(id));
  }
  const key = apiKey ?? config.openaiApiKey;
  if (!key) {
    throw new ModelSetupError(
      `${id} runs on OpenAI, and OPENAI_API_KEY isn't set.`,
    );
  }
  return traced(createOpenAI({ apiKey: key })(id));
}

// The model for a task: its first route's.
export function modelFor(task: Task): LanguageModel {
  const [first] = routesFor(task);
  const { provider, id } = modelOf(first);
  return aiModel(provider, id);
}
