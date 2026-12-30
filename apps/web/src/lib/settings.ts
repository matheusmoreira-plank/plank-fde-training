import { z } from "zod";
import defaultsFile from "../../content/defaults.json";
import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { type ProviderName, providers } from "@/lib/providers";

// WorkBot's settings in levels, with one precedence, written here once:
// the product's defaults (content/defaults.json), then the customer's
// overrides (settings in its file in content/customers/), then the
// environment (ROUTES). A level's value replaces the one below it, field by
// field. Each level is parsed when the server starts (src/instrumentation.ts),
// so a wrong file or variable fails there, naming the field or the pair.
// User preferences, a fourth level, wait for users: WorkBot has none yet.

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
  // Questions about a spreadsheet, answered in SQL (/admin/sheets).
  "analyze",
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
  base: Readonly<Record<Task, readonly Route[]>>,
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

// The product's defaults: every task's routes, and how long read_url keeps
// a page.
export const settingsSchema = z
  .object({
    routes: z.object(
      Object.fromEntries(
        TASKS.map((task) => [task, z.array(z.enum(allRoutes)).min(1)]),
      ) as Record<Task, z.ZodArray<z.ZodEnum<{ [K in Route]: K }>>>,
    ),
    pageCacheMinutes: z.number().int().positive(),
    // How long WorkBot keeps each kind of row (src/lib/retention.ts), in
    // days: traces; measurements, the cache's reads and the copy's lag log;
    // a document's original bytes after its run ends; and a spreadsheet,
    // its file with its columns and totals.
    retention: z
      .object({
        traces: z.number().int().positive(),
        measurements: z.number().int().positive(),
        documentBytes: z.number().int().positive(),
        sheets: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();
export type Retention = {
  traces: number;
  measurements: number;
  documentBytes: number;
  sheets: number;
};
export type Settings = {
  routes: Record<Task, readonly Route[]>;
  pageCacheMinutes: number;
  retention: Retention;
};

// What a customer may override: any task's routes, and the page's age.
export const overridesSchema = z
  .object({
    routes: z
      .partialRecord(z.enum(TASKS), z.array(z.enum(allRoutes)).min(1))
      .optional(),
    pageCacheMinutes: z.number().int().positive().optional(),
    // A contract may shorten a retention window, never lengthen it.
    retention: z
      .object({
        traces: z.number().int().positive().optional(),
        measurements: z.number().int().positive().optional(),
        documentBytes: z.number().int().positive().optional(),
        sheets: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Overrides = z.infer<typeof overridesSchema>;

function parsed<T>(schema: z.ZodType<T>, input: unknown, where: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ModelSetupError(
      `${where} doesn't parse:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

// The product's routes for each task, in order: the first answers, and each one behind it
// takes a call the one before failed for a passing reason (chain, below):
// the other size, then the other provider's, which is left out without a
// key. The first routes follow what pnpm routes measured, and
// docs/routing.md gives each row's reason: the chat, extraction and triage
// score the same on the small model at a thirtieth of the price or less, as
// the research analyst does on the golden set's answer cases (Day 26),
// pages have no eval and stay large, and the judge is large so it doesn't
// grade the chat's own answers.
export const defaults: Settings = parsed(
  settingsSchema,
  defaultsFile,
  "content/defaults.json",
);
export const routes = defaults.routes;

// The levels resolved: the customer's value replaces the default's, field
// by field, and a route from ROUTES goes first among the models its task
// tries.
export function resolve(
  base: Settings,
  overrides: Overrides,
  env: { routes?: string },
): Settings {
  const own = Object.fromEntries(
    TASKS.map((task) => [task, overrides.routes?.[task] ?? base.routes[task]]),
  ) as Record<Task, readonly Route[]>;
  const retention = { ...base.retention };
  for (const [kind, days] of Object.entries(overrides.retention ?? {})) {
    const key = kind as keyof Retention;
    if (days === undefined) continue;
    if (days > base.retention[key]) {
      throw new ModelSetupError(
        `A customer may shorten the ${kind} retention window, ${base.retention[key]} days, but not lengthen it to ${days}.`,
      );
    }
    retention[key] = days;
  }
  return {
    routes: routesWith(parseRoutes(env.routes), own),
    pageCacheMinutes: overrides.pageCacheMinutes ?? base.pageCacheMinutes,
    retention,
  };
}

let resolved: Settings | undefined;

// This deployment's settings: the defaults, the customer's overrides and
// the environment.
export function settings(): Settings {
  resolved ??= resolve(
    defaults,
    parsed(
      overridesSchema,
      customer.settings ?? {},
      `The settings in content/customers/${config.customer}.json`,
    ),
    { routes: config.routes },
  );
  return resolved;
}
