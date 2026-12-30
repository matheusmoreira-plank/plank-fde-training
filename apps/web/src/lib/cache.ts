import { createHash } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import {
  CACHE_OUTCOMES,
  type CacheOutcome,
  cacheSummary as cacheSummarySchema,
  type CacheSummary,
} from "@/lib/cache-model";
import { holdOpenFor, query } from "@/lib/db";
import { currentTrace } from "@/lib/tracing";

// A cache for reads from sources WorkBot doesn't copy, such as public web
// pages, whose answers state their age. An entry is keyed by the tenant
// the read runs under (withTrace in src/lib/tracing.ts) and its key, so
// one tenant never reads another's. A read is a hit while its entry is
// younger than maxAgeMs. Up to staleMs past that, it is stale: it serves
// the entry while one refresh replaces it, without waiting for it. Older,
// or with no entry, it is a miss, which waits for the fetch. Each read is
// logged with its outcome and the age it found, for /admin/tickets. A read
// outside any withTrace, as in a terminal program that reads one file,
// opens no database: it fetches, as a miss, and logs nothing. A key starts
// with its source and a colon, such as page:https://example.com, and the
// log keeps only the source.

// How long a stale entry's refresh holds it, so another read doesn't start
// a second meanwhile; a refresh that fails lets the next read past it try.
const REFRESH_HOLD = "1 minute";

// The most expired entries a write deletes, and log lines a read does, so
// neither table keeps a row long past its use, and no statement waits on a
// large delete.
const PRUNED_PER_WRITE = 100;

// How long the log keeps a read, for the summary's day and a week's look
// back.
const READS_KEPT = "7 days";

export type Cached<T> = {
  value: T;
  // When the value was fetched, on the database's clock.
  fetchedAt: Date;
  outcome: CacheOutcome;
  // A stale read's refresh, for a caller that waits for it, as a test does,
  // or undefined when the read started none.
  refreshing?: Promise<void>;
};

const entryRow = z.object({
  readAt: z.iso.datetime(),
  value: z.unknown(),
  fetchedAt: z.iso.datetime().nullable(),
  outcome: z.enum(CACHE_OUTCOMES),
  age: z.number().int().nonnegative().nullable(),
  claimed: z.boolean(),
});

// To the microsecond, as the database keeps it, so a fetch begun a moment
// after another's is still later.
const ISO = (column: string) =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const MS = (param: string) => `${param}::double precision * interval '1 ms'`;

// The value under key for the current tenant, fetched when the cache has
// none it can serve. schema reads a stored value back, and an entry it
// refuses, as one a past version wrote, is a miss.
export async function cached<T>(
  key: string,
  maxAgeMs: number,
  fetch: () => Promise<T>,
  schema: z.ZodType<T>,
  options: { staleMs?: number } = {},
): Promise<Cached<T>> {
  const staleMs = options.staleMs ?? maxAgeMs;
  const tenant = currentTrace()?.tenant;
  if (tenant === undefined) return uncached(fetch);

  const colon = key.indexOf(":");
  if (colon < 1) throw new Error(`The cache's key ${key} names no source.`);
  const source = key.slice(0, colon);
  const digest = createHash("sha256").update(key).digest("hex");
  let entry: Entry;
  try {
    entry = await look(tenant, digest, maxAgeMs, staleMs);
  } catch {
    // A cache that can't be read is no reason to fail the read, which
    // fetches as it would without one, and logs nothing.
    return uncached(fetch);
  }
  const stored =
    entry.outcome === "miss" ? undefined : schema.safeParse(entry.value);
  const outcome = stored?.success ? entry.outcome : "miss";
  // Nor is a log line that can't be written.
  await query(
    `with old as (
       delete from cache_reads where id in (
         select id from cache_reads
         where read_at < now() - interval '${READS_KEPT}'
         limit ${PRUNED_PER_WRITE})
     )
     insert into cache_reads (tenant, source, outcome, age_seconds)
     values ($1, $2, $3, $4)`,
    [tenant, source, outcome, entry.age],
  ).catch(() => {});

  const slot: Slot = {
    tenant,
    digest,
    key,
    fetchedAt: entry.readAt,
    keepMs: maxAgeMs + staleMs,
    replaces: entry.fetchedAt,
  };
  if (stored?.success && entry.fetchedAt) {
    const served: Cached<T> = {
      value: stored.data,
      fetchedAt: new Date(entry.fetchedAt),
      outcome,
    };
    if (outcome === "stale" && entry.claimed) {
      served.refreshing = refresh(slot, fetch);
    }
    return served;
  }
  const value = await fetch();
  // A value the cache can't keep, such as text with a NUL, which jsonb
  // refuses, is still the read's, and is fetched again next time.
  await write(slot, value).catch(() => {});
  return { value, fetchedAt: new Date(entry.readAt), outcome: "miss" };
}

async function uncached<T>(fetch: () => Promise<T>): Promise<Cached<T>> {
  const fetchedAt = new Date();
  return { value: await fetch(), fetchedAt, outcome: "miss" };
}

type Entry = z.infer<typeof entryRow>;

// The entry, with what it is worth now, and the refresh of a stale one
// claimed in the same statement, so 2 reads can't both claim it.
async function look(
  tenant: string,
  digest: string,
  maxAgeMs: number,
  staleMs: number,
): Promise<Entry> {
  const [found] = await query(
    `with entry as (
       select value, fetched_at from cache_entries
       where tenant = $1 and digest = $2
     ),
     claim as (
       update cache_entries set refreshing_until = now() + interval '${REFRESH_HOLD}'
       where tenant = $1 and digest = $2
         and fetched_at <= now() - ${MS("$3")}
         and fetched_at > now() - ${MS("($3 + $4)")}
         and (refreshing_until is null or refreshing_until <= now())
       returning 1
     )
     select ${ISO("now()")} as "readAt", entry.value,
       ${ISO("entry.fetched_at")} as "fetchedAt",
       case when entry.fetched_at is null then 'miss'
         when entry.fetched_at > now() - ${MS("$3")} then 'hit'
         when entry.fetched_at > now() - ${MS("($3 + $4)")} then 'stale'
         else 'miss' end as outcome,
       -- Never under 0, should the clock step back; null with no entry.
       case when entry.fetched_at is not null then
         greatest(0, floor(extract(epoch from now() - entry.fetched_at)))::int
       end as age,
       exists (select 1 from claim) as claimed
     from (select 1) one left join entry on true`,
    [tenant, digest, maxAgeMs, staleMs],
  );
  return entryRow.parse(found);
}

type Slot = {
  tenant: string;
  digest: string;
  key: string;
  // When the fetch began, on the database's clock, as the entry's age
  // counts from then.
  fetchedAt: string;
  // How long the entry is served at all.
  keepMs: number;
  // When the entry the read found was fetched, or null for none.
  replaces: string | null;
};

// Replaces a stale entry, past the response if there is one: after() keeps
// a request's function running until it settles, and outside a request, as
// in the terminal, closeDatabase waits for it.
function refresh<T>(slot: Slot, fetch: () => Promise<T>): Promise<void> {
  // In an async function, so a fetch that throws before it returns its
  // promise is caught too, and the stale read is still served.
  const refreshing = (async () => write(slot, await fetch()))().catch(() => {
    // The stale entry stays until its claim lapses, and the next read past
    // it refreshes it again.
  });
  try {
    after(refreshing);
  } catch {
    // Outside a request, after() throws, and the refresh holds the
    // database open, so a terminal program's close waits for it.
    holdOpenFor(refreshing);
  }
  return refreshing;
}

// Stores a fetched value in place of the entry its read found, or of an
// older one, unless a fetch begun later has stored its own, whatever the
// clock's resolution: the embedded database's ticks in milliseconds, so 2
// reads can share a time. The times go in as text, to the microsecond, as
// a driver that read a timestamptz parameter as a Date would cut them to
// the millisecond. It deletes a few entries no read would serve any more
// too.
async function write<T>(slot: Slot, value: T): Promise<void> {
  await query(
    `with pruned as (
       -- Expired again on the row deleted, not only as the list read it, so
       -- an entry a refresh renewed meanwhile, which the delete waits for,
       -- is kept.
       delete from cache_entries
       where stale_until < now() and (tenant, digest) in (
         select tenant, digest from cache_entries
         where stale_until < now() and not (tenant = $1 and digest = $2)
         limit ${PRUNED_PER_WRITE})
     )
     insert into cache_entries
       (tenant, digest, key, value, fetched_at, stale_until)
     values ($1, $2, $7, $3::text::jsonb, $4::text::timestamptz,
       $4::text::timestamptz + ${MS("$5")})
     on conflict (tenant, digest) do update set
       value = excluded.value, fetched_at = excluded.fetched_at,
       stale_until = excluded.stale_until, refreshing_until = null
     where cache_entries.fetched_at < excluded.fetched_at
       or cache_entries.fetched_at = $6::text::timestamptz`,
    [
      slot.tenant,
      slot.digest,
      JSON.stringify(value),
      slot.fetchedAt,
      slot.keepMs,
      slot.replaces,
      slot.key,
    ],
  );
}

// "As of 14:02 UTC", when a value was fetched, with its day when that
// wasn't today, for an answer to state its age.
export function asOf(fetchedAt: Date, now = new Date()): string {
  const time = fetchedAt.toISOString().slice(11, 16);
  if (fetchedAt.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)) {
    return `As of ${time} UTC`;
  }
  const day = fetchedAt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return `As of ${day}, ${time} UTC`;
}

// The last day's reads of a source, over every tenant: how each ended, and
// the median age the cache served.
export async function cacheSummary(source: string): Promise<CacheSummary> {
  const [row] = await query(
    `select count(*)::int as reads,
       count(*) filter (where outcome = 'hit')::int as hits,
       count(*) filter (where outcome = 'stale')::int as stale,
       count(*) filter (where outcome = 'miss')::int as misses,
       percentile_cont(0.5) within group (order by age_seconds)
         filter (where outcome <> 'miss') as "medianAge"
     from cache_reads
     where read_at > now() - interval '1 day' and source = $1`,
    [source],
  );
  return cacheSummarySchema.parse(row);
}
