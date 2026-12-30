import { createHash, randomInt } from "node:crypto";
import { io } from "next/cache";
import { z } from "zod";
import type { Role } from "@/lib/auth-model";
import { type OutsideChannel, type Sender, sender } from "@/lib/channel-model";
import { config } from "@/lib/config";
import { query } from "@/lib/db";

// One person across channels (Day 32). A matching phone number or name is a
// claim; holding both accounts is proof. So a sender on SMS, WhatsApp or
// Slack is linked to a person only by a one-time code shown in one channel
// and sent from the other: 8 characters from an alphabet without
// look-alikes, valid 10 minutes, used once, and stored as its SHA-256, as
// NIST's guideline for a code sent through a second channel sets. A sender
// who never linked is a person of their own, such as whatsapp:+15105550142,
// with a conversation of their own.

// No 0, O, 1 or I.
export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
export const CODE_MINUTES = 10;

const hashOf = (code: string) =>
  createHash("sha256").update(code.trim().toUpperCase()).digest("hex");

// A code that links a sender elsewhere to this person and conversation.
export async function linkCode(
  person: string,
  conversation: string,
): Promise<{ code: string; expiresAt: string }> {
  const code = Array.from(
    { length: CODE_LENGTH },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join("");
  const [row] = await query(
    `insert into link_codes (hash, person, conversation, expires_at)
     values ($1, $2, $3, now() + $4::int * interval '1 minute')
     returning to_char(expires_at at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "expiresAt"`,
    [hashOf(code), person, conversation, CODE_MINUTES],
  );
  return { code, expiresAt: String(row.expiresAt) };
}

// "link 7KQ2M9XA", as a sender types it.
export function linkCommand(text: string): string | undefined {
  const match = /^\s*link\s+([2-9a-hj-np-z]{8})\s*$/i.exec(text);
  return match ? match[1].toUpperCase() : undefined;
}

const COLUMNS = `channel, address, person, conversation,
  to_char(last_inbound_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "lastInboundAt",
  opted_out as "optedOut",
  to_char(linked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "linkedAt",
  coalesce(last_inbound_at > now() - interval '24 hours', false)
    as "windowOpen"`;

// Records a message from a sender, which opens WhatsApp's window: a sender
// seen for the first time is a person of their own, with a new
// conversation. One statement, so 2 messages at once make one row.
export async function recordInbound(
  channel: OutsideChannel,
  address: string,
  // When the message arrived, so a workflow that runs late opens no later
  // window; the latest arrival wins.
  at?: string,
): Promise<Sender> {
  const [row] = await query(
    `insert into channels (channel, address, person, conversation,
       last_inbound_at)
     values ($1, $2, $1 || ':' || $2, gen_random_uuid(),
       coalesce($3::timestamptz, now()))
     on conflict (channel, address) do update
       set last_inbound_at = greatest(channels.last_inbound_at,
         excluded.last_inbound_at)
     returning ${COLUMNS}`,
    [channel, address, at ?? null],
  );
  return sender.parse(row);
}

export async function senderOf(
  channel: OutsideChannel,
  address: string,
): Promise<Sender | undefined> {
  const [row] = await query(
    `select ${COLUMNS} from channels where channel = $1 and address = $2`,
    [channel, address],
  );
  return row ? sender.parse(row) : undefined;
}

// Links the sender to the code's person and conversation, once: the code is
// used in the same statement that reads it, so a second use, a wrong code
// or an expired one links nothing.
export async function redeem(
  channel: OutsideChannel,
  address: string,
  code: string,
  at?: string,
): Promise<Sender | undefined> {
  const [row] = await query(
    `with used as (
       update link_codes set used_at = now()
       where hash = $3 and used_at is null and expires_at > now()
       returning person, conversation
     )
     insert into channels (channel, address, person, conversation,
       last_inbound_at, linked_at)
     select $1, $2, person, conversation, coalesce($4::timestamptz, now()),
       now()
     from used
     on conflict (channel, address) do update
       set person = excluded.person, conversation = excluded.conversation,
         linked_at = now(),
         last_inbound_at = greatest(channels.last_inbound_at,
           excluded.last_inbound_at)
     returning ${COLUMNS}`,
    [channel, address, hashOf(code), at ?? null],
  );
  return row ? sender.parse(row) : undefined;
}

// STOP silences the address it came from, not every channel of a linked
// person; START lets it write again.
export async function setOptedOut(
  channel: OutsideChannel,
  address: string,
  optedOut: boolean,
): Promise<void> {
  await query(
    `update channels set opted_out = $3 where channel = $1 and address = $2`,
    [channel, address, optedOut],
  );
}

export async function listSenders(): Promise<Sender[]> {
  await io();
  const rows = await query(
    `select ${COLUMNS} from channels order by last_inbound_at desc nulls last
     limit 200`,
  );
  return rows.map((row) => sender.parse(row));
}

// The role a person's tools come from: a linked WorkBot user's own, and
// the public's for anyone else (Day 30).
export async function roleOf(person: string): Promise<Role> {
  const id = /^user:(.+)$/.exec(person)?.[1];
  if (!id || !z.uuid().safeParse(id).success) return "public";
  const [row] = await query(`select role from users where id = $1`, [id]);
  return row
    ? (z.enum(["viewer", "agent", "admin"]).parse(row.role) as Role)
    : "public";
}

// Whose memories a person's turns read and keep: a user's or a browser's
// own, as the web chat keeps them, and a sender's own address otherwise.
export function memoryKeyOf(person: string): string {
  return person.replace(/^(user|visitor):/, "");
}

// Whether a person writing on a channel is one of the customer's customers:
// a sender who never linked, or one linked to a browser that never signed
// in.
export const isCustomer = (person: string) => !person.startsWith("user:");

// A code with the links that open WhatsApp or the SMS app with "link
// <code>" typed in, to WorkBot's numbers when it has them.
export async function linkInvite(
  person: string,
  conversation: string,
): Promise<{
  code: string;
  expiresAt: string;
  whatsapp: string | null;
  sms: string | null;
}> {
  const { code, expiresAt } = await linkCode(person, conversation);
  const text = encodeURIComponent(`link ${code}`);
  const whatsapp = config.twilio.whatsappFrom?.replace(/^whatsapp:/, "");
  const sms = config.twilio.smsFrom;
  return {
    code,
    expiresAt,
    whatsapp: whatsapp
      ? `https://wa.me/${whatsapp.replace(/\D/g, "")}?text=${text}`
      : null,
    sms: sms ? `sms:${sms}?body=${text}` : null,
  };
}
