import { z } from "zod";

// The traces' shapes (src/lib/tracing.ts), which the traces page and its
// components import without the database.

// Who a call's cost is charged to, set once per request: a visitor's id in
// the chat, or one of these. A chat request without the visitor cookie, such
// as a curl, is anonymous.
export const TENANTS = {
  anonymous: "anonymous",
  api: "api",
  admin: "admin",
  workflow: "workflow",
  terminal: "terminal",
  eval: "eval",
  routes: "routes",
  // The growth work (Day 38): the answer engines' citations.
  growth: "growth",
  // The analytics' analyst (Day 39), in the terminal.
  analytics: "analytics",
} as const;

// One model call. dollars come from the model's price when it ran; ms is null
// for a call that was timed only with others.
export const traceRow = z.object({
  id: z.uuid(),
  time: z.iso.datetime(),
  tenant: z.string(),
  name: z.string(),
  prompt: z.string().nullable(),
  model: z.string(),
  input: z.number().int(),
  output: z.number().int(),
  cached: z.number().int(),
  dollars: z.number(),
  ms: z.number().int().nullable(),
  ok: z.boolean(),
  error: z.string().nullable(),
});
export type TraceRow = z.infer<typeof traceRow>;

// Latency in milliseconds at the median and the 95th percentile, or null
// when no call in the window was timed.
const latency = {
  p50: z.number().nullable(),
  p95: z.number().nullable(),
};

export const traceTotals = z.object({
  calls: z.number().int(),
  errors: z.number().int(),
  dollars: z.number(),
  cached: z.number().int(),
  ...latency,
});

export const tenantSpend = z.object({
  tenant: z.string(),
  calls: z.number().int(),
  dollars: z.number(),
});

export const promptSpend = z.object({
  prompt: z.string(),
  calls: z.number().int(),
  dollars: z.number(),
  ...latency,
});

// What a trace context's calls cost since a moment, for a run that reads back
// its own bill.
export const traceSpend = z.object({
  calls: z.number().int(),
  dollars: z.number(),
  p95: latency.p95,
});
export type TraceSpend = z.infer<typeof traceSpend>;

// A call a route's chain handed on (src/lib/routing.ts): a model's failed
// call, then another model's call that answered under the same tenant,
// name and prompt right after it.
export const failover = z.object({
  time: z.iso.datetime(),
  tenant: z.string(),
  name: z.string(),
  from: z.string(),
  to: z.string(),
  error: z.string().nullable(),
});
export type Failover = z.infer<typeof failover>;

export type TraceSummary = {
  hours: number;
  totals: z.infer<typeof traceTotals>;
  byTenant: z.infer<typeof tenantSpend>[];
  byPrompt: z.infer<typeof promptSpend>[];
  latest: TraceRow[];
};

// Dollars as the traces page shows them: a call can cost a fraction of a
// cent, so small amounts keep 4 decimals.
export function formatDollars(dollars: number): string {
  if (dollars === 0) return "$0";
  return dollars < 0.01 ? `$${dollars.toFixed(4)}` : `$${dollars.toFixed(2)}`;
}

// A latency in ms or seconds, or a dash when it wasn't timed.
export function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  const whole = Math.round(ms);
  return whole < 1000 ? `${whole} ms` : `${(ms / 1000).toFixed(1)} s`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A tenant as the page shows it: a visitor's id, shortened, or the name.
export function tenantLabel(tenant: string): string {
  return UUID.test(tenant) ? `visitor ${tenant.slice(0, 8)}` : tenant;
}
