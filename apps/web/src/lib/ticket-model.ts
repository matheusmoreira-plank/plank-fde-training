import { z } from "zod";

// A ticket in one shape whatever its source, a GitHub issue or a request
// WorkBot filed (src/lib/unified.ts), so a second system is a second pull
// into the same table under its own source. This module holds no database
// code, so components may import it.

export const TICKET_STATES = ["open", "closed"] as const;
export type TicketState = (typeof TICKET_STATES)[number];

export const TICKET_STATE_LABELS: Record<TicketState, string> = {
  open: "Open",
  closed: "Closed",
};

// A change a rule made to a record, kept with the record as its audit: the
// rule's id, the field, and its value before and after.
export const ruleChange = z.object({
  rule: z.string().min(1),
  field: z.string().min(1),
  from: z.unknown(),
  to: z.unknown(),
});
export type RuleChange = z.infer<typeof ruleChange>;

export const ticket = z.object({
  // Its source and key, such as github:owner/repo#12 or workbot#<uuid>.
  id: z.string().min(1),
  // Where it came from, such as github:owner/repo or workbot.
  source: z.string().min(1),
  // Its name there: an issue's number, a request's id.
  key: z.string().min(1),
  title: z.string(),
  body: z.string(),
  state: z.enum(TICKET_STATES),
  assignee: z.string().nullable(),
  labels: z.array(z.string()),
  // The team that owns it, or null when none was given or routed.
  team: z.string().nullable(),
  // An issue's page, or a request's path in WorkBot.
  link: z.string().min(1),
  // When its source last changed it, as an ISO 8601 string in UTC.
  updatedAt: z.iso.datetime(),
  applied: z.array(ruleChange),
});
export type Ticket = z.infer<typeof ticket>;

// A ticket as a list shows it, without its body, which can run to 65,536
// characters.
export const ticketSummary = ticket.omit({ body: true });
export type TicketSummary = z.infer<typeof ticketSummary>;

// A source's last pull: when, how many tickets it added or changed, and
// whether it read every change, or stopped at its page or time limit for the next
// pull to read on.
export const ticketSync = z.object({
  source: z.string().min(1),
  pulledAt: z.iso.datetime(),
  pulled: z.number().int().nonnegative(),
  complete: z.boolean(),
});
export type TicketSync = z.infer<typeof ticketSync>;

// How far behind a path left the copy over the last day: the median of its
// changes' lags, in seconds, and how many changes it wrote.
export const pathLag = z.object({
  median: z.number().nonnegative(),
  changes: z.number().int().positive(),
});
export type PathLag = z.infer<typeof pathLag>;

// The paths that keep the copy fresh, each logging its changes' lag.
export const COPY_PATHS = ["webhook", "pull", "reconcile"] as const;
export type CopyPath = (typeof COPY_PATHS)[number];

// A reconciliation's record: what GitHub listed, what it found missed and
// gone, and whether it read every issue.
export const reconciliationRecord = z.object({
  reconciledAt: z.iso.datetime(),
  listed: z.number().int().nonnegative(),
  missed: z.number().int().nonnegative(),
  gone: z.number().int().nonnegative(),
  complete: z.boolean(),
});
export type ReconciliationRecord = z.infer<typeof reconciliationRecord>;

// How fresh a source's copy is: its size beside WorkBot's requests, each
// path's lag over the last day, a path with no change there left out, and
// the last day's latest reconciliation, or null.
export const copyFreshness = z.object({
  issues: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  lags: z.partialRecord(z.enum(COPY_PATHS), pathLag),
  // How many issues each path dropped in the last day, a drop having no
  // lag to measure; a path that dropped none left out.
  dropped: z.partialRecord(z.enum(COPY_PATHS), z.number().int().positive()),
  reconciliation: reconciliationRecord.nullable(),
});
export type CopyFreshness = z.infer<typeof copyFreshness>;

// A lag as a person reads it: seconds up to 2 minutes, then minutes, hours
// and days, each rounded.
export function formatLag(seconds: number): string {
  if (seconds < 120) return `${Math.round(seconds)} s`;
  if (seconds < 2 * 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 2 * 86_400) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} d`;
}
