import { z } from "zod";

// A ticket from the customer's ticketing system, in one shape whatever the
// system, so a second one is a second pull into the same table under its own
// source. This module holds no database code, so components may import it.

export const TICKET_STATES = ["open", "closed"] as const;
export type TicketState = (typeof TICKET_STATES)[number];

export const TICKET_STATE_LABELS: Record<TicketState, string> = {
  open: "Open",
  closed: "Closed",
};

export const ticket = z.object({
  // The ticket's place in its system, such as owner/repo#12.
  id: z.string().min(1),
  // The system it came from, such as github:owner/repo.
  source: z.string().min(1),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  state: z.enum(TICKET_STATES),
  assignee: z.string().nullable(),
  labels: z.array(z.string()),
  link: z.url(),
  // When the system last changed it, as an ISO 8601 string in UTC.
  updatedAt: z.iso.datetime(),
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
