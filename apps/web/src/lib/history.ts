import type { UIMessage } from "ai";
import { io } from "next/cache";
import { z } from "zod";
import { userOf } from "@/lib/auth";
import { query } from "@/lib/db";
import { visitorId } from "@/lib/visitor";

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
// else's conversation id can't overwrite it. It says whether it saved.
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
       set messages = excluded.messages, updated_at = now()
       where conversations.person = excluded.person
     returning id`,
    [id, person, JSON.stringify(messages)],
  );
  return rows.length > 0;
}

// The conversation a turn starts from: the server's copy, which holds the
// turns taken on other channels, then each message the browser sent that
// the copy lacks, in the browser's order, such as the new question, or a
// turn whose save hasn't landed yet. Taking the server's copy is safe, as
// the web chat retries only after a failed turn, and a failed turn saves
// nothing.
export function mergeConversation(
  stored: readonly UIMessage[] | undefined,
  browser: readonly UIMessage[],
): UIMessage[] {
  if (!stored || stored.length === 0) return [...browser];
  const known = new Set(stored.map((message) => message.id));
  return [...stored, ...browser.filter((message) => !known.has(message.id))];
}

// Who a web request is: a signed-in user, else the browser's visitor, or
// no one without the cookie.
export async function webPerson(headers: Headers): Promise<string | undefined> {
  const caller = await userOf(headers);
  if (caller) return `user:${caller.id}`;
  const visitor = await visitorId();
  return visitor ? `visitor:${visitor}` : undefined;
}
