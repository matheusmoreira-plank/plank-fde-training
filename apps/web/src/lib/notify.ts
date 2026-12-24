import { io } from "next/cache";
import { query } from "@/lib/db";
import { type Notification, notification } from "@/lib/inbox-model";

// The outbox: the messages a mail or chat integration would send. WorkBot
// has no such integration yet, so a notification is a row, which the inbox
// page shows. The recipients are named in src/lib/inbox-model.ts.

const COLUMNS = `id, recipient, message, link,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// The longest message the table keeps.
export const MAX_MESSAGE = 2_000;

function fit(message: string): string {
  return message.length > MAX_MESSAGE
    ? `${message.slice(0, MAX_MESSAGE - 1)}…`
    : message;
}

// Sends a message to the outbox, cut to MAX_MESSAGE, so a long error in a
// message can't fail the step that sends it. With a key, such as a document's id and
// what happened to it, the message goes once: a workflow step that runs
// again, because the engine didn't record its result, gets the first one
// back.
export async function notify(
  recipient: string,
  message: string,
  link?: string,
  key?: string,
): Promise<Notification> {
  const [row] = await query(
    `insert into notifications (key, recipient, message, link)
     values ($1, $2, $3, $4)
     on conflict (key) do nothing
     returning ${COLUMNS}`,
    [key ?? null, recipient, fit(message), link ?? null],
  );
  if (row) return notification.parse(row);
  const [sent] = await query(
    `select ${COLUMNS} from notifications where key = $1`,
    [key],
  );
  return notification.parse(sent);
}

// The newest messages first, to anyone or to one recipient, such as ops.
export async function listNotifications(
  limit = 50,
  recipient?: string,
): Promise<Notification[]> {
  await io();
  const rows = await query(
    `select ${COLUMNS} from notifications
     where $2::text is null or recipient = $2
     order by created_at desc, seq desc
     limit $1`,
    [limit, recipient ?? null],
  );
  return rows.map((row) => notification.parse(row));
}
