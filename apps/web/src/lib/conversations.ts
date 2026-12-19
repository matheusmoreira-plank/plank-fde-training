import type { UIMessage } from "ai";
import { z } from "zod";

// The web chat's conversations, kept in the browser's localStorage so they
// survive a reload. React reads them with useSyncExternalStore, through
// subscribe and getConversations. The server has no localStorage, so it gets
// getServerConversations' empty list: its render and the browser's first
// render agree, and the stored list arrives after hydration.

export type Conversation = {
  id: string;
  // From the first question.
  title: string;
  messages: UIMessage[];
};

const KEY = "workbot.conversations";

// The most conversations kept. Saving another drops the oldest.
export const MAX_CONVERSATIONS = 50;

const TITLE_LENGTH = 60;

// Anything can be in storage, such as an older format or a hand edit, so
// each conversation is checked when read, and one that fails is left out.
// The server checks the messages fully when they are sent.
const storedConversation = z.object({
  id: z.string().min(1),
  title: z.string(),
  messages: z.array(
    z.looseObject({
      id: z.string(),
      role: z.enum(["system", "user", "assistant"]),
      parts: z.array(z.looseObject({ type: z.string() })),
    }),
  ),
});

const EMPTY: Conversation[] = [];

// The list parsed from the last raw string read. Unchanged storage gives the
// same array, so useSyncExternalStore doesn't render again.
let cache: { raw: string | null; list: Conversation[] } = {
  raw: null,
  list: EMPTY,
};

function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    // Storage can be off, such as in some private windows.
    return null;
  }
}

function parse(raw: string | null): Conversation[] {
  if (!raw) return EMPTY;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (!Array.isArray(data)) return EMPTY;
  return data.flatMap((entry) => {
    const result = storedConversation.safeParse(entry);
    // The check above covers what the page reads; the rest of each part is
    // the SDK's, kept as it was saved.
    return result.success ? [result.data as Conversation] : [];
  });
}

export function getConversations(): Conversation[] {
  const raw = readRaw();
  if (raw !== cache.raw) cache = { raw, list: parse(raw) };
  return cache.list;
}

export function getServerConversations(): Conversation[] {
  return EMPTY;
}

const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // A save in another tab arrives as a storage event.
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// Stores the list, up to MAX_CONVERSATIONS, and answers whether it did.
// When storage is full, the oldest conversations go until the rest fit. The
// first, the one being saved, never goes: when it can't fit alone, storage
// keeps what it had, rather than losing every conversation for it.
export function saveConversations(list: Conversation[]): boolean {
  for (
    let count = Math.min(list.length, MAX_CONVERSATIONS);
    count >= Math.min(list.length, 1);
    count--
  ) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, count)));
    } catch {
      continue;
    }
    for (const listener of listeners) listener();
    return true;
  }
  console.warn("The conversation is too large for this browser's storage.");
  return false;
}

// The first question, on one line and cut at 60 characters.
export function titleOf(messages: UIMessage[]): string {
  const question = messages.find((message) => message.role === "user");
  const text = (question?.parts ?? [])
    .map((part) => (part.type === "text" ? part.text : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "New chat";
  return text.length > TITLE_LENGTH
    ? `${text.slice(0, TITLE_LENGTH - 1).trimEnd()}…`
    : text;
}

// The list with one conversation saved: moved to the front, the latest
// first, with the title it got from its first question.
export function upsert(
  list: Conversation[],
  id: string,
  messages: UIMessage[],
): Conversation[] {
  const existing = list.find((conversation) => conversation.id === id);
  return [
    { id, title: existing?.title ?? titleOf(messages), messages },
    ...list.filter((conversation) => conversation.id !== id),
  ];
}
