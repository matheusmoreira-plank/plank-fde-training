import { z } from "zod";
import { customer } from "@/lib/customer";

// A request is a piece of work filed for a team. The schema is the one
// source of truth: the intake form's Server Action parses FormData with it,
// the API parses JSON with it, every database row is parsed through it, and
// the types derive from it. This module holds no database code, so any
// component, a Client Component included, may import it.

// The customer's teams (content/customer.json), so a team is a string the
// configuration checks, not one of a fixed list the code names.
const [firstTeam, ...otherTeams] = customer.teams.map((team) => team.id);
export const TEAMS: readonly [string, ...string[]] = [firstTeam, ...otherTeams];
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const STATUSES = ["open", "in_progress", "done"] as const;

export type Team = (typeof TEAMS)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Status = (typeof STATUSES)[number];

export const TEAM_LABELS: Readonly<Record<Team, string>> = Object.fromEntries(
  customer.teams.map((team) => [team.id, team.label]),
);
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
