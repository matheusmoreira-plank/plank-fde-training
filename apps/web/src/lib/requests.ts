import { io } from "next/cache";
import { z } from "zod";

// A request is a piece of work filed for a team. The schema is the one
// source of truth: the intake form's Server Action parses FormData with it,
// the API parses JSON with it, and the types derive from it.

export const TEAMS = [
  "operations",
  "finance",
  "support",
  "people",
  "it",
] as const;
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const STATUSES = ["open", "in_progress", "done"] as const;

export type Team = (typeof TEAMS)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Status = (typeof STATUSES)[number];

export const TEAM_LABELS: Record<Team, string> = {
  operations: "Operations",
  finance: "Finance",
  support: "Support",
  people: "People",
  it: "IT",
};
export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};
export const STATUS_LABELS: Record<Status, string> = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
};

export const requestInput = z.object({
  title: z
    .string({ error: "Enter a title." })
    .trim()
    .min(1, "Enter a title.")
    .max(120, "Keep the title to 120 characters or fewer."),
  details: z
    .string()
    .trim()
    .max(2000, "Keep the details to 2000 characters or fewer.")
    .default(""),
  team: z.enum(TEAMS, { error: "Pick a team." }),
  priority: z.enum(PRIORITIES, { error: "Pick a priority." }).default("normal"),
});

export const workRequest = requestInput.extend({
  id: z.uuid(),
  status: z.enum(STATUSES),
  createdAt: z.iso.datetime(),
});

export type RequestInput = z.input<typeof requestInput>;
export type WorkRequest = z.infer<typeof workRequest>;
export type RequestFieldErrors = Partial<
  Record<keyof z.infer<typeof requestInput>, string[]>
>;

export type CreateRequestResult =
  | { ok: true; request: WorkRequest }
  | { ok: false; errors: RequestFieldErrors };

// Next.js bundles each route on its own, so a module-level array would give
// one list per route. globalThis holds a single list per server process. A
// restart loses it, which the database fixes on Day 5.
const store = globalThis as typeof globalThis & {
  __workbotRequests?: WorkRequest[];
};

function requests(): WorkRequest[] {
  return (store.__workbotRequests ??= []);
}

export async function createRequest(
  input: unknown,
): Promise<CreateRequestResult> {
  const parsed = requestInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }

  // The id and time are request-time values, so they must not be captured
  // during prerendering.
  await io();
  const request: WorkRequest = {
    ...parsed.data,
    id: crypto.randomUUID(),
    status: "open",
    createdAt: new Date().toISOString(),
  };
  requests().push(request);
  return { ok: true, request };
}

export async function listRequests(): Promise<WorkRequest[]> {
  // The list changes between requests, so a page that reads it renders at
  // request time, inside a Suspense boundary.
  await io();
  return [...requests()].reverse();
}

// Every status appears, at 0 when no request has it.
export function countByStatus(
  list: Pick<WorkRequest, "status">[],
): Record<Status, number> {
  const counts = Object.fromEntries(
    STATUSES.map((status) => [status, 0]),
  ) as Record<Status, number>;
  for (const request of list) counts[request.status] += 1;
  return counts;
}

// An id that isn't a UUID can't name a request, so it's not found either.
export async function getRequest(id: string): Promise<WorkRequest | undefined> {
  // A request can be filed or changed between requests, so it's read at
  // request time, like the list.
  await io();
  if (!workRequest.shape.id.safeParse(id).success) return undefined;
  return requests().find((request) => request.id === id);
}

// Both values come from the client, so an id that isn't a UUID, an id no
// request has, or a status outside STATUSES returns undefined and changes
// nothing.
export async function updateRequestStatus(
  id: string,
  status: string,
): Promise<WorkRequest | undefined> {
  const parsed = workRequest
    .pick({ id: true, status: true })
    .safeParse({ id, status });
  if (!parsed.success) return undefined;

  const request = requests().find((r) => r.id === parsed.data.id);
  if (!request) return undefined;
  request.status = parsed.data.status;
  return request;
}

// The list's filters come from the query string. A value that isn't a team or
// a status, such as `?team=legal`, drops that filter instead of failing.
export const requestFilters = z.object({
  team: z.enum(TEAMS).optional().catch(undefined),
  status: z.enum(STATUSES).optional().catch(undefined),
});

export type RequestFilters = z.infer<typeof requestFilters>;

// Keeps the requests that match every filter that is set.
export function filterRequests<T extends Pick<WorkRequest, "team" | "status">>(
  list: T[],
  filters: RequestFilters,
): T[] {
  return list.filter(
    (request) =>
      (!filters.team || request.team === filters.team) &&
      (!filters.status || request.status === filters.status),
  );
}
