import { io } from "next/cache";
import { z } from "zod";
import { query } from "@/lib/db";

// The jobs that gave up (Day 33): a run whose retries were spent, or that
// failed fast on an error no retry fixes, kept with its event, whose work it
// was and why, from the function's failure handler; and an event a consumer
// failed 3 times (src/lib/events.ts). Someone must look at them: /admin/jobs
// lists them by source and owner, and an admin sends one back once, after
// fixing or accepting the cause.

export const deadLetter = z.object({
  id: z.uuid(),
  source: z.string(),
  owner: z.string().nullable(),
  // Who the owner is, by name, when the owner is a user (Day 37): a bare
  // id sent the operations lead to another page to find the sender.
  ownerName: z.string().nullable(),
  // The document a document run failed on, by its name, read from the
  // stored event's data.id, where the failure handler keeps the inbox
  // row's id.
  document: z.string().nullable(),
  event: z.record(z.string(), z.unknown()),
  error: z.string(),
  createdAt: z.iso.datetime(),
  sentBackAt: z.iso.datetime().nullable(),
  sentBackBy: z.string().nullable(),
});
export type DeadLetter = z.infer<typeof deadLetter>;

const COLUMNS = `id, source, owner,
  (select users.name from users
    where users.id::text = dead_letters.owner) as "ownerName",
  (select inbox.name from inbox
    where dead_letters.source = 'document-approval'
      and inbox.id::text = dead_letters.event->'data'->>'id') as "document",
  event, error,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt",
  to_char(sent_back_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "sentBackAt",
  sent_back_by as "sentBackBy"`;

export async function recordDeadLetter(input: {
  source: string;
  owner?: string | null;
  event: object;
  error: string;
}): Promise<DeadLetter> {
  const [row] = await query(
    `insert into dead_letters (source, owner, event, error)
     values ($1, $2, $3::text::jsonb, $4)
     returning ${COLUMNS}`,
    [
      input.source,
      input.owner ?? null,
      JSON.stringify(input.event),
      input.error,
    ],
  );
  return deadLetter.parse(row);
}

// Every letter still to look at, by source and owner, then the latest
// ones sent back, so no history hides an outstanding one.
export async function listDeadLetters(): Promise<{
  outstanding: DeadLetter[];
  sentBack: DeadLetter[];
}> {
  await io();
  const [outstanding, sentBack] = await Promise.all([
    query(
      `select ${COLUMNS} from dead_letters where sent_back_at is null
       order by source, owner nulls last, created_at desc`,
    ),
    query(
      `select ${COLUMNS} from dead_letters where sent_back_at is not null
       order by sent_back_at desc limit 50`,
    ),
  ]);
  return {
    outstanding: outstanding.map((row) => deadLetter.parse(row)),
    sentBack: sentBack.map((row) => deadLetter.parse(row)),
  };
}

// Claims a letter to send back, once: the second claim of the same letter
// gets nothing.
export async function claimSendBack(
  id: string,
  by: string,
): Promise<DeadLetter | undefined> {
  if (!deadLetter.shape.id.safeParse(id).success) return undefined;
  const [row] = await query(
    `update dead_letters set sent_back_at = now(), sent_back_by = $2
     where id = $1 and sent_back_at is null
     returning ${COLUMNS}`,
    [id, by],
  );
  return row ? deadLetter.parse(row) : undefined;
}

// A claim given back, when the send back itself failed.
export async function releaseSendBack(id: string): Promise<void> {
  await query(
    `update dead_letters set sent_back_at = null, sent_back_by = null
     where id = $1`,
    [id],
  );
}
