import type { UIMessage } from "ai";
import { io } from "next/cache";
import { z } from "zod";
import { userOf } from "@/lib/auth";
import { query } from "@/lib/db";
import { visitorId } from "@/lib/visitor";

export { mergeConversation } from "@/lib/channel-model";

// The conversations on the server (Day 32), one store behind every channel,
// so one started on the web can continue on WhatsApp. A history kept in the
// browser can't be continued from a phone. Each conversation belongs to a
// person: user:<id> for someone signed in, visitor:<id> for a browser, or a
// channel's sender who never linked, such as whatsapp:+15105550142. Its
// messages are UI messages, each marked with the channel it came by
// (channelOf in src/lib/channel-model.ts).

const conversationId = z.uuid();

// UI messages as stored. The turn checks them fully, against its tools.
const storedMessages = z.array(
  z.looseObject({
    id: z.string(),
    role: z.enum(["system", "user", "assistant"]),
    parts: z.array(z.looseObject({ type: z.string() })),
  }),
);

export const isConversationId = (id: string) =>
  conversationId.safeParse(id).success;

// The person's copy of a conversation, or undefined when there is none, or
// when it is someone else's.
export async function loadConversation(
  id: string,
  person: string,
): Promise<UIMessage[] | undefined> {
  if (!isConversationId(id)) return undefined;
  const [row] = await query(
    `select messages from conversations where id = $1 and person = $2`,
    [id, person],
  );
  if (!row) return undefined;
  const parsed = storedMessages.safeParse(row.messages);
  return parsed.success ? (parsed.data as UIMessage[]) : undefined;
}

// For a page that reads at request time.
export async function readConversation(
  id: string,
  person: string,
): Promise<UIMessage[] | undefined> {
  await io();
  return loadConversation(id, person);
}

// Keeps a conversation, guarded in SQL: an update applies only where the
// stored person is the one saving, so a request that carries someone
// else's conversation id can't overwrite it. A save adds the messages the
// stored copy lacks, by id, in their order, rather than replacing it, so 2
// turns that ran at once, as on the web and WhatsApp, both survive, each
// exchange whole after the other. It says whether it saved.
export async function saveConversation(
  id: string,
  person: string,
  messages: readonly UIMessage[],
): Promise<boolean> {
  if (!isConversationId(id)) return false;
  const rows = await query(
    `insert into conversations (id, person, messages)
     values ($1, $2, $3::text::jsonb)
     on conflict (id) do update
       set messages = conversations.messages || coalesce((
           select jsonb_agg(item order by position)
           from jsonb_array_elements(excluded.messages)
             with ordinality as added(item, position)
           where not exists (
             select 1 from jsonb_array_elements(conversations.messages) kept
             where kept ->> 'id' = item ->> 'id')
         ), '[]'::jsonb),
         updated_at = now()
       where conversations.person = excluded.person
     returning id`,
    [id, person, JSON.stringify(messages)],
  );
  return rows.length > 0;
}

// Who owns a conversation, or undefined for one not kept yet.
export async function conversationOwner(
  id: string,
): Promise<string | undefined> {
  if (!isConversationId(id)) return undefined;
  const [row] = await query(`select person from conversations where id = $1`, [
    id,
  ]);
  return row ? String(row.person) : undefined;
}

// Who a web request is: a signed-in user, else the browser's visitor, or
// no one without the cookie.
export async function webPerson(headers: Headers): Promise<string | undefined> {
  const caller = await userOf(headers);
  if (caller) return `user:${caller.id}`;
  const visitor = await visitorId();
  return visitor ? `visitor:${visitor}` : undefined;
}
