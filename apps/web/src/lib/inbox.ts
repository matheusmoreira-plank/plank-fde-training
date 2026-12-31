import { io } from "next/cache";
import { z } from "zod";
import { query } from "@/lib/db";
import type { DocumentKind, Path } from "@/lib/document-model";
import { INBOX_TYPES, type InboxType } from "@/lib/files";
import {
  type HeldFlag,
  type InboxItem,
  type InboxStatus,
  inboxItem,
  type ReviewDecision,
} from "@/lib/inbox-model";
import type { RuleChange } from "@/lib/ticket-model";
import {
  type RequestInput,
  requestInput,
  type WorkRequest,
  workRequest,
} from "@/lib/request-model";

// The document inbox: each document given to the approval workflow
// (src/inngest/document-approval.ts) and where its run is. The engine keeps
// the run's state, and each step writes its outcome here, so the inbox page
// reads the database, not the engine. The model lives in
// src/lib/inbox-model.ts.

const at = (column: string) =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// Every column but the bytes, in the shape InboxItem expects.
const COLUMNS = `id, name, media_type as "mediaType", uploader,
  coalesce(
    (select users.name from users where users.id::text = inbox.uploaded_by),
    (select users.name from users where users.id::text = inbox.uploader))
    as "uploaderName", status, type,
  data, confidence, review, held, review_round as "reviewRound", applied,
  request_id as "requestId", error,
  ${at("waiting_since")} as "waitingSince", decision, corrections,
  ${at("review_sent_at")} as "reviewSentAt",
  (status = 'awaiting_review' and decision is not null
    and (review_sent_at is null
      or review_sent_at < now() - interval '1 minute')) as "answerWaiting", ${at("created_at")} as "createdAt",
  ${at("updated_at")} as "updatedAt"`;

function isItemId(id: string): boolean {
  return inboxItem.shape.id.safeParse(id).success;
}

export type ReceivedFile = {
  name: string;
  mediaType: InboxType;
  bytes: Uint8Array;
  // The flags a path that files at once raised when it kept it here, the
  // rules' changes that raised them, as its audit, and the reading that
  // raised them, which the run takes as its own.
  held?: readonly HeldFlag[];
  applied?: readonly RuleChange[];
  read?: {
    type: DocumentKind;
    data: object;
    confidence: Record<string, number>;
    review: readonly string[];
  };
};

// Keeps a batch of documents, in one statement, so a batch is kept whole or
// not at all. Each starts as received.
export async function receive(
  files: readonly ReceivedFile[],
  uploader: string | undefined,
  // Each document's id, given before the insert, or one of the database's.
  ids: readonly string[] = files.map(() => crypto.randomUUID()),
  // The signed-in user who uploaded them, when the uploader is a visitor.
  uploadedBy?: string,
): Promise<InboxItem[]> {
  if (files.length === 0) return [];
  const params: unknown[] = [uploader ?? null, uploadedBy ?? null];
  const values = files.map((file, index) => {
    params.push(
      ids[index],
      file.name,
      file.mediaType,
      file.bytes,
      JSON.stringify(file.held ?? []),
      file.read?.type ?? null,
      file.read ? JSON.stringify(file.read.data) : null,
      file.read ? JSON.stringify(file.read.confidence) : null,
      JSON.stringify(file.read?.review ?? []),
      JSON.stringify(file.applied ?? []),
    );
    const n = params.length;
    return `($${n - 9}::uuid, $${n - 8}, $${n - 7}, $${n - 6}::bytea, $1, $2,
      $${n - 5}::text::jsonb, $${n - 4}, $${n - 3}::text::jsonb,
      $${n - 2}::text::jsonb, $${n - 1}::text::jsonb, $${n}::text::jsonb)`;
  });
  const rows = await query(
    `insert into inbox (id, name, media_type, bytes, uploader, uploaded_by,
       held, type, data, confidence, review, applied)
     values ${values.join(", ")}
     returning ${COLUMNS}`,
    params,
  );
  return rows.map((row) => inboxItem.parse(row));
}

// Removes documents the engine never heard of, as when sending their
// events failed, so none waits at Received for a run that won't come. A
// document a run has claimed stays: the engine had the event after all. It
// returns the ids it removed.
export async function discard(ids: readonly string[]): Promise<string[]> {
  const valid = ids.filter(isItemId);
  if (valid.length === 0) return [];
  const rows = await query(
    `delete from inbox where status = 'received' and run_id is null
       and id in (${valid.map((_, index) => `$${index + 1}`).join(", ")})
     returning id`,
    valid,
  );
  return rows.map((row) => String(row.id));
}

const fileRow = z.object({
  name: z.string(),
  mediaType: z.enum(INBOX_TYPES),
  bytes: z.instanceof(Uint8Array),
});

// A document's file, as each step reads it. postgres.js returns a Buffer and
// PGlite a Uint8Array; both are bytes.
export async function fileOf(
  id: string,
): Promise<z.infer<typeof fileRow> | undefined> {
  if (!isItemId(id)) return undefined;
  const [row] = await query(
    `select name, media_type as "mediaType", bytes from inbox where id = $1`,
    [id],
  );
  return row ? fileRow.parse(row) : undefined;
}

export async function getItem(id: string): Promise<InboxItem | undefined> {
  if (!isItemId(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from inbox where id = $1`, [id]);
  return row ? inboxItem.parse(row) : undefined;
}

// Claims a document for one run. A document is read by one run: an event
// sent again, past the engine's 24 hours of deduplication, or a rerun from
// the dashboard, starts a run that finds the document claimed and stops. A
// document whose run failed is uploaded again, so no answer or record from
// the first run carries into another.
export async function claimRun(id: string, runId: string): Promise<boolean> {
  if (!isItemId(id)) return false;
  const rows = await query(
    `update inbox set run_id = $2, updated_at = now()
     where id = $1 and (run_id is null or run_id = $2)
     returning id`,
    [id, runId],
  );
  return rows.length > 0;
}

// Records why a run failed. A document whose record is on its request stays
// filed, as when only the last notice failed, since the request is there.
export async function failItem(
  id: string,
  error: string,
): Promise<InboxItem | undefined> {
  if (!isItemId(id)) return undefined;
  const [row] = await query(
    `update inbox set error = $2, updated_at = now(),
       status = case when document_id is null then 'failed' else status end
     where id = $1
     returning ${COLUMNS}`,
    [id, error],
  );
  return row ? inboxItem.parse(row) : undefined;
}

export type InboxUpdate = {
  status?: InboxStatus;
  type?: DocumentKind;
  data?: object;
  confidence?: Record<string, number>;
  review?: readonly string[];
  held?: readonly HeldFlag[];
  applied?: readonly RuleChange[];
  error?: string;
};

// Writes a step's outcome to its row; what the update leaves out stays as it
// was. A row that starts to wait for a reviewer records when.
export async function updateItem(
  id: string,
  update: InboxUpdate,
): Promise<InboxItem | undefined> {
  if (!isItemId(id)) return undefined;
  const json = (value: unknown) =>
    value === undefined ? null : JSON.stringify(value);
  const [row] = await query(
    `update inbox set
       status = coalesce($2, status),
       type = coalesce($3, type),
       data = coalesce($4::text::jsonb, data),
       confidence = coalesce($5::text::jsonb, confidence),
       review = coalesce($6::text::jsonb, review),
       error = coalesce($7, error),
       held = coalesce($8::text::jsonb, held),
       applied = coalesce($9::text::jsonb, applied),
       waiting_since = case when $2 = 'awaiting_review' then now()
         else waiting_since end,
       updated_at = now()
     where id = $1
     returning ${COLUMNS}`,
    [
      id,
      update.status ?? null,
      update.type ?? null,
      json(update.data),
      json(update.confidence),
      json(update.review),
      update.error ?? null,
      json(update.held),
      json(update.applied),
    ],
  );
  return row ? inboxItem.parse(row) : undefined;
}

// The newest documents first, for the inbox page, and every document that
// waits for a reviewer however old, so none drops out of sight and expires
// unanswered.
export async function listInbox(limit = 50): Promise<InboxItem[]> {
  // Runs move rows between requests, so the page reads them at request time.
  await io();
  const rows = await query(
    `select ${COLUMNS} from inbox
     where status = 'awaiting_review'
       or id in (select id from inbox order by created_at desc, seq desc
                 limit $1)
     order by created_at desc, seq desc`,
    [limit],
  );
  return rows.map((row) => inboxItem.parse(row));
}

// The documents that have waited for a reviewer for at least this many
// hours, the longest-waiting first, for the reminders. A document with its
// answer on the row has had its review, so it isn't one.
export async function waitingSince(hours: number): Promise<InboxItem[]> {
  const rows = await query(
    `select ${COLUMNS} from inbox
     where status = 'awaiting_review' and decision is null
       and waiting_since <= now() - make_interval(hours => $1)
     order by waiting_since, seq`,
    [hours],
  );
  return rows.map((row) => inboxItem.parse(row));
}

export type Decision = {
  decision: ReviewDecision;
  corrections: Record<string, unknown>;
};

// Records a reviewer's answer on a document that waits for one, once. The
// event that resumes the run can arrive before the run has begun to wait, as
// after a crash between asking and waiting, and the engine drops it, so the
// row keeps the answer for the run to find. Undefined when the document
// isn't waiting or has its answer already.
export async function recordDecision(
  id: string,
  { decision, corrections }: Decision,
  // The round of review the answer's form showed: one of an earlier round
  // counts for nothing.
  round = 1,
): Promise<InboxItem | undefined> {
  if (!isItemId(id)) return undefined;
  const [row] = await query(
    `update inbox set decision = $2, corrections = $3::text::jsonb,
       updated_at = now()
     where id = $1 and status = 'awaiting_review' and decision is null
       and review_round = $4
     returning ${COLUMNS}`,
    [id, decision, JSON.stringify(corrections), round],
  );
  return row ? inboxItem.parse(row) : undefined;
}

// Asks a reviewer again about a document whose answer raised a flag they
// weren't shown, as a total corrected past $5,000: the next round, with its
// record as corrected, the fields to check and every flag, and the answer
// cleared for it. It moves only from the round given, so a step run again
// leaves a round already open, and an answer given in it, as they are.
export async function reopenReview(
  id: string,
  update: {
    from: number;
    data: object;
    review: readonly string[];
    held: readonly HeldFlag[];
  },
): Promise<InboxItem | undefined> {
  if (!isItemId(id)) return undefined;
  const [row] = await query(
    `update inbox set status = 'awaiting_review', review_round = $5 + 1,
       data = $2::text::jsonb, review = $3::text::jsonb, held = $4::text::jsonb,
       decision = null, corrections = null, review_sent_at = null,
       waiting_since = now(), updated_at = now()
     where id = $1 and review_round = $5
     returning ${COLUMNS}`,
    [
      id,
      JSON.stringify(update.data),
      JSON.stringify(update.review),
      JSON.stringify(update.held),
      update.from,
    ],
  );
  return row ? inboxItem.parse(row) : getItem(id);
}

// Records that a reviewer's answer reached the engine, the answer of the
// round given alone, so a late word of one round's answer marks no later
// round's.
export async function markReviewSent(id: string, round = 1): Promise<void> {
  if (!isItemId(id)) return;
  await query(
    `update inbox set review_sent_at = now()
     where id = $1 and review_round = $2`,
    [id, round],
  );
}

const answerRow = inboxItem.pick({ decision: true, corrections: true });

// Expires a document no one answered in time, in one statement with the
// check, so an answer recorded a moment before still counts: the answer comes
// back instead, and the document is left for the run to file or reject. A
// review that comes after finds the document no longer waiting.
export async function expireUnanswered(id: string): Promise<Decision | null> {
  if (!isItemId(id)) return null;
  const [row] = await query(
    `update inbox set updated_at = now(),
       status = case when decision is null then 'expired' else status end
     where id = $1 and status = 'awaiting_review'
     returning decision, corrections`,
    [id],
  );
  const answer = row && answerRow.parse(row);
  return answer?.decision
    ? { decision: answer.decision, corrections: answer.corrections ?? {} }
    : null;
}

const REQUEST_COLUMNS = `id, title, details, team, priority, status,
  ${at("created_at")} as "createdAt"`;

export type FiledRequest =
  | { ok: true; request: WorkRequest }
  | { ok: false; errors: Record<string, string[] | undefined> };

// Files a document's request once. The engine runs a step again when it
// didn't record the step's result, as after a crash between the write and
// the answer, and 2 runs could reach the same document at once. So the
// statement first claims the row, setting the id the request will have; a
// second statement waits on that row's lock, finds the id set and files
// nothing. A document that has its request already gets that one back.
export async function fileRequest(
  id: string,
  fields: RequestInput,
): Promise<FiledRequest> {
  const parsed = requestInput.safeParse(fields);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }
  if (!isItemId(id)) throw new Error(`Document ${id} is not in the inbox.`);
  const { title, details, team, priority } = parsed.data;
  // The link to the request is checked at the end of the statement, once
  // the request is there.
  const [created] = await query(
    `with claimed as (
       update inbox set request_id = gen_random_uuid(), updated_at = now()
       where id = $1 and request_id is null
       returning request_id
     )
     insert into requests (id, title, details, team, priority)
     select request_id, $2, $3, $4, $5 from claimed
     returning ${REQUEST_COLUMNS}`,
    [id, title, details, team, priority],
  );
  if (created) return { ok: true, request: workRequest.parse(created) };
  // A statement of its own, so it sees a request another run just filed.
  const [existing] = await query(
    `select ${REQUEST_COLUMNS} from requests
     where id = (select request_id from inbox where id = $1)`,
    [id],
  );
  if (!existing) throw new Error(`Document ${id} is not in the inbox.`);
  return { ok: true, request: workRequest.parse(existing) };
}

// Keeps a document's record on its request, once, and marks the document
// filed. Like fileRequest, the statement claims the row first, setting the id
// the record will get, so a second run or the same step again saves no
// second record, whatever the row's status says by then.
export async function attachRecord(
  id: string,
  document: {
    type: DocumentKind;
    path?: Path;
    data: object;
    confidence: Record<string, number>;
    review: readonly string[];
  },
): Promise<InboxItem> {
  await query(
    `with claimed as (
       update inbox set document_id = gen_random_uuid(), status = 'stored',
         type = $2, data = $3::text::jsonb, confidence = $4::text::jsonb,
         review = $5::text::jsonb, updated_at = now()
       where id = $1 and request_id is not null and document_id is null
       returning document_id, request_id, name
     )
     insert into documents (id, request_id, type, name, data, confidence,
       review, path)
     select document_id, request_id, $2, name, $3::text::jsonb,
       $4::text::jsonb, $5::text::jsonb, $6
     from claimed`,
    [
      id,
      document.type,
      JSON.stringify(document.data),
      JSON.stringify(document.confidence),
      JSON.stringify(document.review),
      document.path ?? null,
    ],
  );
  const item = await getItem(id);
  if (!item?.requestId) {
    throw new Error(`Document ${id} has no request to attach to.`);
  }
  return item;
}
