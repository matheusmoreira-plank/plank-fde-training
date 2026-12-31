import { eventType } from "inngest";
import { z } from "zod";
import { REVIEW_DECISIONS } from "@/lib/inbox-model";

// The events that start and resume WorkBot's workflows. An event is an input
// like any other, so each has a Zod schema, and the engine checks an event's
// data against it. Each carries ids, not documents: a run reads what it needs
// from the database, so an event stays small and a replay reads the same
// bytes.

// A document is in the inbox, waiting for its run (src/lib/inbox.ts).
// sender is whoever sent it, by their user or visitor id, which shares the
// workers fairly between senders (src/inngest/document-approval.ts).
export const documentReceived = eventType("document/received", {
  schema: z.object({ id: z.uuid(), sender: z.string().optional() }),
});

// A reviewer answered a document that was waiting: approve it, with any
// corrected fields, or reject it. The paused run matches it by id.
export const documentReviewed = eventType("document/reviewed", {
  schema: z.object({
    id: z.uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    corrections: z.record(z.string(), z.unknown()),
    // The round of review it answers; an answer sent before rounds is the
    // first's.
    round: z.number().int().positive().optional(),
  }),
});

// Someone asked for the reminders now, rather than at the morning's run.
export const remindersRequested = eventType("reminders/requested", {
  schema: z.object({}),
});

// Someone asked for the traces' check now, rather than at the hour.
export const watchRequested = eventType("watch/requested", {
  schema: z.object({}),
});

// Someone asked for the citation measurement now, rather than on Monday.
export const aeoRequested = eventType("aeo/requested", {
  schema: z.object({}),
});

// Someone asked for the tickets' sync now, rather than at the quarter hour.
export const ticketsSyncRequested = eventType("tickets/sync.requested", {
  schema: z.object({}),
});

// Someone asked for the tickets' reconciliation now, rather than at night,
// or a night's runs ended before its chain and a new run reads on, with how
// many times the night has read on, so it stops (reconcile-tickets.ts).
export const ticketsReconcileRequested = eventType(
  "tickets/reconcile.requested",
  { schema: z.object({ readOns: z.number().int().nonnegative().optional() }) },
);

// A message arrived on SMS or WhatsApp (/api/webhooks/twilio), sent under
// Twilio's message id, so a redelivery is the same run.
export const channelMessageReceived = eventType("channel/message.received", {
  schema: z.object({
    channel: z.enum(["sms", "whatsapp"]),
    address: z.string().min(1),
    text: z.string(),
    id: z.string().min(1),
    // When the webhook took it, which opens WhatsApp's window, whenever the
    // workflow runs.
    receivedAt: z.iso.datetime().optional(),
  }),
});

// Someone asked for the domain events' delivery now, rather than at the
// next 5 minutes (/admin/jobs).
export const eventsDeliverRequested = eventType("events/deliver.requested", {
  schema: z.object({}),
});
