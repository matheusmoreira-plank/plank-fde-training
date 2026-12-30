import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";

// Chat replies that survive a reload (Day 33). A stream breaks when its
// page reloads mid-reply, and a reconnect is a new request to a serverless
// function, so the stream's state is kept: record writes a copy of each
// reply's server-sent events to Postgres in parts, about a tenth of a
// second each, and replay reads them back for the page that reloaded, from
// the start, following the reply to its end. The AI SDK's own resumable
// streams keep the parts in Redis; WorkBot keeps them where it keeps
// everything else. The replay starts from the beginning, not from a
// Last-Event-ID, which fits a reload, as the new page has nothing; a live
// page's dropped connection would need the events numbered and a cursor.

export const PART_MS = 100;
export const POLL_MS = 200;
// The longest a replay follows a reply, inside a function's limit.
export const FOLLOW_MS = 60_000;
// A reply older than this is no longer under way.
const UNDER_WAY_MINUTES = 10;

// Keeps a copy of a reply's stream, in parts, under the conversation's
// key, and marks its end. A part that can't be written is logged and the
// reply goes on: the copy is a convenience, never the reply.
export async function record(
  key: string,
  stream: ReadableStream<string>,
  { partMs = PART_MS }: { partMs?: number } = {},
): Promise<string> {
  const id = randomUUID();
  let seq = 0;
  let buffer = "";
  let last = Date.now();
  // A part that can't be written stays in the buffer and goes with the
  // next, so the parts never have a gap a replay would wait at; the last
  // is tried 3 times.
  const write = async (done: boolean) => {
    if (!buffer && !done) return;
    for (let attempt = 1; ; attempt++) {
      try {
        await query(
          `insert into stream_parts (stream, conversation, seq, chunk, done)
           values ($1, $2, $3, $4, $5)`,
          [id, key, seq + 1, buffer, done],
        );
        seq += 1;
        buffer = "";
        return;
      } catch (error) {
        if (!done || attempt >= 3) {
          console.error("WorkBot couldn't keep a part of the reply:", error);
          return;
        }
      }
    }
  };
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      if (Date.now() - last >= partMs) {
        last = Date.now();
        await write(false);
      }
    }
  } finally {
    await write(true);
  }
  return id;
}

// The reply under way in a conversation, if any: its newest stream, not
// yet done, begun in the last minutes.
export async function replyUnderWay(key: string): Promise<string | undefined> {
  const [row] = await query(
    `select stream from stream_parts
     where conversation = $1
       and created_at > now() - $2::int * interval '1 minute'
     group by stream
     having not bool_or(done)
     order by max(created_at) desc
     limit 1`,
    [key, UNDER_WAY_MINUTES],
  );
  return row ? String(row.stream) : undefined;
}

// A reply's stream from its start, followed to its end, polling every 200
// ms for at most a minute.
export function replay(
  stream: string,
  {
    pollMs = POLL_MS,
    followMs = FOLLOW_MS,
  }: { pollMs?: number; followMs?: number } = {},
): ReadableStream<string> {
  let seen = 0;
  const until = Date.now() + followMs;
  return new ReadableStream<string>({
    async pull(controller) {
      for (;;) {
        const rows = await query(
          `select seq, chunk, done from stream_parts
           where stream = $1 and seq > $2 order by seq`,
          [stream, seen],
        );
        // Parts are written in order, so a gap waits for the part before it.
        const next = rows.filter(
          (row, index) => Number(row.seq) === seen + index + 1,
        );
        if (next.length > 0) {
          for (const row of next) {
            seen = Number(row.seq);
            if (row.chunk) controller.enqueue(String(row.chunk));
            if (row.done) {
              controller.close();
              return;
            }
          }
          return;
        }
        if (Date.now() >= until) {
          controller.close();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    },
  });
}
