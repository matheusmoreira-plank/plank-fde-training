import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/document-model";
import { TEAM_LABELS, TEAMS, type Team } from "@/lib/request-model";
import { ruleChange } from "@/lib/ticket-model";

// The document inbox and its outbox, as components read them. The queries
// live in src/lib/inbox.ts and src/lib/notify.ts.

// Where a document's run is: received, read (extracted), waiting for a
// reviewer, and then filed (stored), rejected, expired after 3 days with no
// answer, or failed once its retries ran out.
export const INBOX_STATUSES = [
  "received",
  "extracted",
  "awaiting_review",
  "stored",
  "rejected",
  "expired",
  "failed",
] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

// How long a document waits for a reviewer before it expires.
export const REVIEW_DAYS = 3;

// The most documents the inbox takes in one upload.
export const INBOX_BATCH = 10;

// The runs still under way, which the inbox page refreshes to follow.
export const INBOX_RUNNING: readonly InboxStatus[] = ["received", "extracted"];

export const INBOX_STATUS_LABELS: Record<InboxStatus, string> = {
  received: "Received",
  extracted: "Read",
  awaiting_review: "Needs review",
  stored: "Filed",
  rejected: "Rejected",
  expired: "Expired",
  failed: "Failed",
};

// A reviewer approves a document, with any corrected fields, or rejects it.
export const REVIEW_DECISIONS = ["approve", "reject"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

// A field the rules flagged for a person (src/lib/rules.ts): the rule, the
// team it is for and why.
export const heldFlag = z.object({
  rule: z.string(),
  field: z.string(),
  for: z.string(),
  reason: z.string(),
});
export type HeldFlag = z.infer<typeof heldFlag>;

export const inboxItem = z.object({
  id: z.uuid(),
  name: z.string(),
  mediaType: z.string(),
  // The visitor who uploaded it (src/lib/visitor.ts), when known.
  uploader: z.string().nullable(),
  // The uploader's name, when the uploader is a signed-in user or a
  // service, such as a supplier mailbox (Day 37).
  uploaderName: z.string().nullable().optional(),
  status: z.enum(INBOX_STATUSES),
  type: z.enum(DOCUMENT_KINDS).nullable(),
  data: z.record(z.string(), z.unknown()).nullable(),
  confidence: z.record(z.string(), z.number()).nullable(),
  review: z.array(z.string()),
  // The flags that make a reviewer see it before it is filed.
  held: z.array(heldFlag),
  // Its round of review, which a reviewer's answer names.
  reviewRound: z.number().int().positive(),
  // What the invoice rules changed in its record, each round's, as its
  // audit.
  applied: z.array(ruleChange),
  requestId: z.uuid().nullable(),
  error: z.string().nullable(),
  waitingSince: z.iso.datetime().nullable(),
  // A reviewer's answer, recorded before the run hears of it.
  decision: z.enum(REVIEW_DECISIONS).nullable(),
  corrections: z.record(z.string(), z.unknown()).nullable(),
  // When the answer's event went out; null while it waits on the row.
  reviewSentAt: z.iso.datetime().nullable(),
  // Whether the answer waits on the row for the run, which takes it when its
  // wait ends: its event didn't go out, or went out over a minute ago and
  // the run hasn't taken it, since a run that hadn't begun to wait missed
  // it. The database's clock decides.
  answerWaiting: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type InboxItem = z.infer<typeof inboxItem>;

// Whether the inbox page should keep following a document: its run is
// reading it, or an answer is on its way to the run. An answer that waits on
// the row changes nothing until the wait ends.
export function isUnderWay(item: InboxItem): boolean {
  return (
    INBOX_RUNNING.includes(item.status) ||
    (item.status === "awaiting_review" &&
      item.decision !== null &&
      !item.answerWaiting)
  );
}

export const notification = z.object({
  id: z.uuid(),
  recipient: z.string(),
  message: z.string(),
  link: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type Notification = z.infer<typeof notification>;

// Who a notification is for, as a mail or chat integration would look it up:
// the reviewers, a team, or the visitor who uploaded a document.
export const REVIEWERS = "reviewers";

export function teamRecipient(team: Team): string {
  return `team:${team}`;
}

export function uploaderRecipient(uploader: string | null): string {
  return uploader ? `visitor:${uploader}` : "uploader";
}

// Whoever runs WorkBot, whom the hourly watch alerts on failures and spend
// (src/inngest/watch.ts).
export const OPS = "ops";

// Who a message is for, as "To the reviewers" puts it.
export function recipientLabel(recipient: string): string {
  if (recipient === REVIEWERS) return "the reviewers";
  if (recipient === OPS) return "ops";
  const team = TEAMS.find((name) => recipient === teamRecipient(name));
  if (team) return `the ${TEAM_LABELS[team]} team`;
  return "the uploader";
}
