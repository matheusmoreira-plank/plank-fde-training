import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { asOf, cached, cacheSummary } from "@/lib/cache";
import { closeDatabase, query } from "@/lib/db";
import { withTrace } from "@/lib/tracing";

// The statements the database fails, as when it can't be reached: those
// that match, or none.
const database = vi.hoisted(() => ({ failing: null as RegExp | null }));
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: ((...args: Parameters<typeof actual.query>) =>
      database.failing?.test(args[0])
        ? Promise.reject(new Error("The database is unreachable."))
        : actual.query(...args)) as typeof actual.query,
  };
});

const HOUR = 60 * 60_000;
const page = z.object({ text: z.string() });

// A fetch that answers each call with the next text, counting its calls.
function fetcher(...texts: string[]) {
  let call = 0;
  return vi.fn(async () => ({ text: texts[call++] ?? "too many reads" }));
}

const read = (
  fetch: () => Promise<{ text: string }>,
  tenant = "visitor-a",
  key = "page:https://example.com/",
) => withTrace({ tenant, name: "chat" }, () => cached(key, HOUR, fetch, page));

// Makes every entry under key as old as given, as if fetched that long ago.
async function age(minutes: number, key = "page:https://example.com/") {
  await query(
    `update cache_entries
     set fetched_at = now() - $2::int * interval '1 minute',
       stale_until = now() - $2::int * interval '1 minute' + interval '2 hours'
     where key = $1`,
    [key, minutes],
  );
}

const reads = async () =>
  (
    await query(
      `select tenant, outcome, age_seconds as age from cache_reads order by id`,
    )
  ).map((row) => ({ ...row }));

beforeEach(async () => {
  database.failing = null;
  await query("delete from cache_entries");
  await query("delete from cache_reads");
});

describe("cached", () => {
  test("a miss fetches, keeps the value and logs no age", async () => {
    const fetch = fetcher("first");

    const first = await read(fetch);

    expect(first).toMatchObject({ value: { text: "first" }, outcome: "miss" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await reads()).toEqual([
      { tenant: "visitor-a", outcome: "miss", age: null },
    ]);
    const [entry] = await query(
      `select value, stale_until - fetched_at = interval '2 hours' as kept
       from cache_entries`,
    );
    expect(entry).toEqual({ value: { text: "first" }, kept: true });
  });

  test("a read while the entry is fresh is a hit, with its age, and no fetch", async () => {
    const fetch = fetcher("first", "second");
    const first = await read(fetch);
    await age(20);

    const second = await read(fetch);

    expect(second).toMatchObject({ value: { text: "first" }, outcome: "hit" });
    expect(second.refreshing).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    // The entry's own time, not the read's.
    expect(second.fetchedAt.getTime()).toBeLessThan(first.fetchedAt.getTime());
    expect((await reads())[1]).toEqual({
      tenant: "visitor-a",
      outcome: "hit",
      age: 1200,
    });
  });

  test("a stale read serves the entry and starts one refresh, whose value the next read hits", async () => {
    const fetch = fetcher("first", "second");
    await read(fetch);
    await age(70);

    const stale = await read(fetch);

    expect(stale).toMatchObject({ value: { text: "first" }, outcome: "stale" });
    expect(stale.refreshing).toBeInstanceOf(Promise);
    expect(fetch).toHaveBeenCalledTimes(2);
    await stale.refreshing;

    const fresh = await read(fetch);
    expect(fresh).toMatchObject({ value: { text: "second" }, outcome: "hit" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await reads()).map((row) => row.outcome)).toEqual([
      "miss",
      "stale",
      "hit",
    ]);
  });

  test("a stale read doesn't wait for its refresh", async () => {
    let land: (value: { text: string }) => void = () => {};
    const fetch = vi
      .fn<() => Promise<{ text: string }>>()
      .mockResolvedValueOnce({ text: "first" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    await read(fetch);
    await age(70);

    const stale = await read(fetch);

    expect(stale.value).toEqual({ text: "first" });
    land({ text: "second" });
    await stale.refreshing;
    expect((await read(fetch)).value).toEqual({ text: "second" });
  });

  test("while one refresh runs, another stale read starts none", async () => {
    const fetch = fetcher("first", "second", "third");
    await read(fetch);
    await age(70);

    const [one, two] = await Promise.all([read(fetch), read(fetch)]);

    expect([one.outcome, two.outcome]).toEqual(["stale", "stale"]);
    expect([one, two].filter((served) => served.refreshing)).toHaveLength(1);
    await Promise.all([one.refreshing, two.refreshing]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("outside a request, closing the database waits for a refresh", async () => {
    let land: (value: { text: string }) => void = () => {};
    const fetch = vi
      .fn<() => Promise<{ text: string }>>()
      .mockResolvedValueOnce({ text: "first" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    await read(fetch);
    await age(70);
    const stale = await read(fetch);
    let closed = false;

    const closing = closeDatabase().then(() => (closed = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toBe(false);
    land({ text: "second" });
    await closing;

    expect(closed).toBe(true);
    await stale.refreshing;
  });

  test("a refresh whose fetch throws at once still serves the stale entry", async () => {
    const fetch = vi
      .fn<() => Promise<{ text: string }>>()
      .mockResolvedValueOnce({ text: "first" })
      .mockImplementationOnce(() => {
        throw new Error("No address to read.");
      });
    await read(fetch);
    await age(70);

    const stale = await read(fetch);
    await stale.refreshing;

    expect(stale).toMatchObject({ value: { text: "first" }, outcome: "stale" });
  });

  test("a refresh that fails leaves the stale entry", async () => {
    const fetch = vi
      .fn<() => Promise<{ text: string }>>()
      .mockResolvedValueOnce({ text: "first" })
      .mockRejectedValueOnce(new Error("The page answered 503."));
    await read(fetch);
    await age(70);

    const stale = await read(fetch);
    await stale.refreshing;

    expect((await read(fetch)).value).toEqual({ text: "first" });
  });

  test("an entry past its stale window is a miss, which waits for the fetch", async () => {
    const fetch = fetcher("first", "second");
    await read(fetch);
    await age(121);

    const late = await read(fetch);

    expect(late).toMatchObject({ value: { text: "second" }, outcome: "miss" });
    expect((await reads())[1]).toEqual({
      tenant: "visitor-a",
      outcome: "miss",
      age: 7260,
    });
  });

  test("one tenant never reads another's entry", async () => {
    await read(fetcher("for a"), "visitor-a");

    const other = await read(fetcher("for b"), "visitor-b");

    expect(other).toMatchObject({ value: { text: "for b" }, outcome: "miss" });
    expect((await read(fetcher(), "visitor-a")).value).toEqual({
      text: "for a",
    });
  });

  test("an entry the schema refuses is a miss, and is replaced, whatever its time", async () => {
    await read(fetcher("first"));
    // Stamped ahead of the read, as after the database's clock stepped
    // back, so only being the entry the read found lets the fetch replace it.
    await query(
      `update cache_entries set value = '{"html": 1}'::jsonb,
         fetched_at = now() + interval '1 minute'`,
    );

    const next = await read(fetcher("second"));

    expect(next).toMatchObject({ value: { text: "second" }, outcome: "miss" });
    expect((await reads())[1]).toEqual({
      tenant: "visitor-a",
      outcome: "miss",
      age: 0,
    });
    expect((await read(fetcher())).value).toEqual({ text: "second" });
  });

  test("a refresh doesn't replace what a later fetch stored", async () => {
    let land: (value: { text: string }) => void = () => {};
    const slow = vi
      .fn<() => Promise<{ text: string }>>()
      .mockResolvedValueOnce({ text: "first" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    await read(slow);
    await age(70);
    const stale = await read(slow);
    // A read past the window, meanwhile, fetches and stores its own.
    await age(121);
    await read(fetcher("later"));

    land({ text: "older" });
    await stale.refreshing;

    expect((await read(fetcher())).value).toEqual({ text: "later" });
  });

  test("a write deletes another key's entry past serving, and keeps the rest", async () => {
    await read(fetcher("old"), "visitor-a", "page:https://old.example/");
    await read(fetcher("kept"), "visitor-a", "page:https://kept.example/");
    await age(121, "page:https://old.example/");

    await read(fetcher("new"), "visitor-b");

    const keys = await query(
      `select tenant, key from cache_entries order by tenant, key`,
    );
    expect(keys).toEqual([
      { tenant: "visitor-a", key: "page:https://kept.example/" },
      { tenant: "visitor-b", key: "page:https://example.com/" },
    ]);
  });

  test("keeps a key past the length an index entry holds", async () => {
    // Random, so the index can't compress it under its limit.
    const key = `page:https://example.com/?q=${randomBytes(6000).toString("base64")}`;

    await read(fetcher("first"), "visitor-a", key);

    expect((await read(fetcher(), "visitor-a", key)).outcome).toBe("hit");
    const [entry] = await query(`select key from cache_entries`);
    expect(entry).toEqual({ key });
  });

  test("a value jsonb can't hold is still read, and fetched again next time", async () => {
    const fetch = fetcher("a\u0000b", "a\u0000b");

    const first = await read(fetch);
    const second = await read(fetch);

    expect(first).toMatchObject({
      value: { text: "a\u0000b" },
      outcome: "miss",
    });
    expect(second.outcome).toBe("miss");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("with the database down, a read fetches as without a cache", async () => {
    database.failing = /./;

    const down = await read(fetcher("first"));

    expect(down).toMatchObject({ value: { text: "first" }, outcome: "miss" });
  });

  test("a read whose log line fails is still served", async () => {
    await read(fetcher("first"));
    database.failing = /insert into cache_reads/;

    const hit = await read(fetcher());

    expect(hit).toMatchObject({ value: { text: "first" }, outcome: "hit" });
  });

  test("logs a read's source, not its key, and deletes the lines past a week", async () => {
    await query(
      `insert into cache_reads (tenant, source, outcome, age_seconds, read_at)
       values ('a', 'page', 'hit', 1, now() - interval '8 days'),
         ('a', 'page', 'hit', 2, now() - interval '6 days')`,
    );

    await read(fetcher("first"));

    expect(
      await query(
        `select source, age_seconds as age from cache_reads order by id`,
      ),
    ).toEqual([
      { source: "page", age: 2 },
      { source: "page", age: null },
    ]);
  });

  test("refuses a key that names no source", async () => {
    await expect(
      withTrace({ tenant: "a", name: "chat" }, () =>
        cached("example.com", HOUR, fetcher("first"), page),
      ),
    ).rejects.toThrow("The cache's key example.com names no source.");
  });

  test("outside any trace, a read fetches and opens no database", async () => {
    const fetch = fetcher("first", "second");

    const first = await cached("page:x", HOUR, fetch, page);
    const second = await cached("page:x", HOUR, fetch, page);

    expect([first.outcome, second.outcome]).toEqual(["miss", "miss"]);
    expect(second.value).toEqual({ text: "second" });
    expect(await query("select 1 from cache_entries")).toEqual([]);
    expect(await reads()).toEqual([]);
  });
});

describe("cacheSummary", () => {
  test("counts the last day's reads of the source and the median age served", async () => {
    await query(
      `insert into cache_reads (tenant, source, outcome, age_seconds, read_at)
       values ('a', 'page', 'miss', null, now()),
         ('a', 'page', 'hit', 60, now()),
         ('b', 'page', 'hit', 300, now()),
         ('a', 'page', 'stale', 4000, now()),
         ('a', 'page', 'miss', 9000, now()),
         ('a', 'page', 'hit', 10, now() - interval '25 hours'),
         ('a', 'other', 'hit', 10, now())`,
    );

    expect(await cacheSummary("page")).toEqual({
      reads: 5,
      hits: 2,
      stale: 1,
      misses: 2,
      // Of 60, 300 and 4,000: a miss serves nothing from the cache.
      medianAge: 300,
    });
  });

  test("has no median with no read served from the cache", async () => {
    await read(fetcher("first"));

    expect(await cacheSummary("page")).toEqual({
      reads: 1,
      hits: 0,
      stale: 0,
      misses: 1,
      medianAge: null,
    });
  });
});

describe("asOf", () => {
  test("gives the time of a value fetched today, and the day of an older one", () => {
    const now = new Date("2026-12-30T00:10:00Z");

    expect(asOf(new Date("2026-12-30T00:02:41Z"), now)).toBe("As of 00:02 UTC");
    expect(asOf(new Date("2026-12-29T23:30:00Z"), now)).toBe(
      "As of 29 Dec, 23:30 UTC",
    );
  });
});
