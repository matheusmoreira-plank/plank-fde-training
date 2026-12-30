import { randomUUID } from "node:crypto";
import type { Lock, QueueEntry, StateAdapter } from "chat";
import { query } from "@/lib/db";

// The Chat SDK's state (Day 32) over one WorkBot table, chat_state: the
// threads the bot follows, a lock per thread, deduplication keys, lists and
// queues, each a key with a JSON value and an expiry, each operation one
// statement. The SDK's own Postgres adapter connects with its own driver
// and creates its own tables, outside the row-level security of Day 30;
// this one runs on WorkBot's database, so the bot's state is kept apart by
// customer, and on the embedded database in the tests.

const LIVE = `(expires_at is null or expires_at > now())`;

// An expiry in milliseconds from now, or none.
const expiry = (param: string) =>
  `case when ${param}::bigint is null then null
     else now() + ${param}::bigint * interval '1 millisecond' end`;

const json = (value: unknown) => JSON.stringify(value ?? null);

export function chatState(): StateAdapter {
  return {
    async connect() {},
    async disconnect() {},

    async get<T>(key: string): Promise<T | null> {
      const [row] = await query(
        `select value from chat_state where key = $1 and ${LIVE}`,
        [`kv:${key}`],
      );
      return row ? (row.value as T) : null;
    },

    async set(key, value, ttlMs) {
      await query(
        `insert into chat_state (key, value, expires_at)
         values ($1, $2::text::jsonb, ${expiry("$3")})
         on conflict (key) do update
           set value = excluded.value, expires_at = excluded.expires_at`,
        [`kv:${key}`, json(value), ttlMs ?? null],
      );
    },

    async setIfNotExists(key, value, ttlMs) {
      // A key that has expired is free again.
      const rows = await query(
        `insert into chat_state (key, value, expires_at)
         values ($1, $2::text::jsonb, ${expiry("$3")})
         on conflict (key) do update
           set value = excluded.value, expires_at = excluded.expires_at
           where chat_state.expires_at is not null
             and chat_state.expires_at <= now()
         returning key`,
        [`kv:${key}`, json(value), ttlMs ?? null],
      );
      return rows.length > 0;
    },

    async setMax(key, value, ttlMs) {
      await query(
        `insert into chat_state (key, value, expires_at)
         values ($1, to_jsonb($2::float8), ${expiry("$3")})
         on conflict (key) do update
           set value = case
               when chat_state.expires_at is not null
                 and chat_state.expires_at <= now() then excluded.value
               else to_jsonb(greatest(
                 coalesce((chat_state.value #>> '{}')::float8, $2::float8),
                 $2::float8))
             end,
             expires_at = excluded.expires_at`,
        [`kv:${key}`, value, ttlMs ?? null],
      );
    },

    async delete(key) {
      await query(`delete from chat_state where key = $1`, [`kv:${key}`]);
    },

    async appendToList(key, value, options) {
      // The newest maxLength items are kept.
      await query(
        `insert into chat_state (key, value, expires_at)
         values ($1, jsonb_build_array($2::text::jsonb), ${expiry("$4")})
         on conflict (key) do update
           set value = (
             select coalesce(jsonb_agg(item order by position), '[]')
             from jsonb_array_elements(
               case when chat_state.expires_at is not null
                   and chat_state.expires_at <= now() then '[]'::jsonb
                 else chat_state.value end
               || jsonb_build_array($2::text::jsonb))
               with ordinality as items(item, position)
             where $3::int is null or position > jsonb_array_length(
               case when chat_state.expires_at is not null
                   and chat_state.expires_at <= now() then '[]'::jsonb
                 else chat_state.value end) + 1 - $3::int
           ),
           expires_at = excluded.expires_at`,
        [
          `list:${key}`,
          json(value),
          options?.maxLength ?? null,
          options?.ttlMs ?? null,
        ],
      );
    },

    async getList<T>(key: string): Promise<T[]> {
      const [row] = await query(
        `select value from chat_state where key = $1 and ${LIVE}`,
        [`list:${key}`],
      );
      return Array.isArray(row?.value) ? (row.value as T[]) : [];
    },

    async subscribe(threadId) {
      await query(
        `insert into chat_state (key, value) values ($1, 'true')
         on conflict (key) do nothing`,
        [`sub:${threadId}`],
      );
    },

    async unsubscribe(threadId) {
      await query(`delete from chat_state where key = $1`, [`sub:${threadId}`]);
    },

    async isSubscribed(threadId) {
      const rows = await query(`select 1 from chat_state where key = $1`, [
        `sub:${threadId}`,
      ]);
      return rows.length > 0;
    },

    async acquireLock(threadId, ttlMs): Promise<Lock | null> {
      const token = randomUUID();
      const [row] = await query(
        `insert into chat_state (key, value, expires_at)
         values ($1, jsonb_build_object('token', $2::text), ${expiry("$3")})
         on conflict (key) do update
           set value = excluded.value, expires_at = excluded.expires_at
           where chat_state.expires_at <= now()
         returning (extract(epoch from expires_at) * 1000)::float8 as "expiresAt"`,
        [`lock:${threadId}`, token, ttlMs],
      );
      return row ? { threadId, token, expiresAt: Number(row.expiresAt) } : null;
    },

    async extendLock(lock, ttlMs) {
      const rows = await query(
        `update chat_state set expires_at = ${expiry("$3")}
         where key = $1 and value ->> 'token' = $2 and expires_at > now()
         returning key`,
        [`lock:${lock.threadId}`, lock.token, ttlMs],
      );
      return rows.length > 0;
    },

    async releaseLock(lock) {
      await query(
        `delete from chat_state where key = $1 and value ->> 'token' = $2`,
        [`lock:${lock.threadId}`, lock.token],
      );
    },

    async forceReleaseLock(threadId) {
      await query(`delete from chat_state where key = $1`, [
        `lock:${threadId}`,
      ]);
    },

    async enqueue(threadId, entry, maxSize) {
      // The newest maxSize entries are kept.
      const [row] = await query(
        `insert into chat_state (key, value)
         values ($1, jsonb_build_array($2::text::jsonb))
         on conflict (key) do update
           set value = (
             select coalesce(jsonb_agg(item order by position), '[]')
             from jsonb_array_elements(
               chat_state.value || jsonb_build_array($2::text::jsonb))
               with ordinality as items(item, position)
             where position > jsonb_array_length(chat_state.value) + 1 - $3::int
           )
         returning jsonb_array_length(value) as depth`,
        [`queue:${threadId}`, json(entry), maxSize],
      );
      return Number(row.depth);
    },

    async dequeue(threadId): Promise<QueueEntry | null> {
      // Only the thread's lock holder pops, so 2 readers never race for one
      // entry; the old head is read through the update's FROM clause. A
      // stale entry is dropped and the next one read.
      for (;;) {
        const [row] = await query(
          `update chat_state as queue set value = queue.value - 0
           from (select key, value -> 0 as head from chat_state
                 where key = $1) as old
           where queue.key = old.key and jsonb_array_length(queue.value) > 0
           returning old.head`,
          [`queue:${threadId}`],
        );
        if (!row) return null;
        const entry = row.head as QueueEntry;
        if (entry.expiresAt >= Date.now()) return entry;
      }
    },

    async queueDepth(threadId) {
      const [row] = await query(
        `select jsonb_array_length(value) as depth from chat_state
         where key = $1`,
        [`queue:${threadId}`],
      );
      return row ? Number(row.depth) : 0;
    },
  };
}
