import { io } from "next/cache";
import { query } from "@/lib/db";
import { type Notification, notification } from "@/lib/inbox-model";

// The outbox: the messages a mail or chat integration would send. WorkBot
// has no such integration yet, so a notification is a row, which the inbox
// page shows. The recipients are named in src/lib/inbox-model.ts.

const COLUMNS = `id, recipient, message, link,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

export async function notify(
  recipient: string,
  message: string,
  link?: string,
): Promise<Notification> {
  const [row] = await query(
    `insert into notifications (recipient, message, link)
     values ($1, $2, $3)
     returning ${COLUMNS}`,
    [recipient, message, link ?? null],
  );
  return notification.parse(row);
}

// The newest messages first.
export async function listNotifications(limit = 50): Promise<Notification[]> {
  await io();
  const rows = await query(
    `select ${COLUMNS} from notifications order by created_at desc, seq desc
     limit $1`,
    [limit],
  );
  return rows.map((row) => notification.parse(row));
}
