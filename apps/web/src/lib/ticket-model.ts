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
