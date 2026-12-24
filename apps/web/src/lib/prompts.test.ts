import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as db from "@/lib/db";
import { query } from "@/lib/db";
import {
  addVersion,
  bucketOf,
  fnv1a,
  promptOf,
  setShares,
  versions,
} from "@/lib/prompts";

const NAME = "workbot/system";
const SEED = "You are WorkBot.";

beforeEach(async () => {
  await query("delete from prompts");
});

describe("promptOf", () => {
  test("seeds version 1 from the code on first use, with all the traffic", async () => {
    expect(await promptOf(NAME, "visitor-1", SEED)).toEqual({
      name: NAME,
      version: 1,
      text: SEED,
      label: "workbot/system@1",
    });
    expect(await versions(NAME)).toEqual([
      expect.objectContaining({ version: 1, text: SEED, share: 100 }),
    ]);
  });

  test("seeds once when 2 first requests come at once", async () => {
    const [first, second] = await Promise.all([
      promptOf(NAME, "visitor-1", SEED),
      promptOf(NAME, "visitor-2", SEED),
    ]);

    expect([first.version, second.version]).toEqual([1, 1]);
    expect(await versions(NAME)).toHaveLength(1);
  });

  test("splits 200 tenants on a 50/50 split, each staying on its version", async () => {
    await promptOf(NAME, "seed", SEED);
    await addVersion(NAME, "You are WorkBot. End with a source line.", "B");
    expect(await setShares(NAME, { 1: 50, 2: 50 })).toEqual({ ok: true });

    const tenants = Array.from({ length: 200 }, () => randomUUID());
    const picked = await Promise.all(
      tenants.map((tenant) => promptOf(NAME, tenant, SEED)),
    );
    const onTwo = picked.filter((prompt) => prompt.version === 2).length;
    expect(onTwo).toBeGreaterThan(60);
    expect(200 - onTwo).toBeGreaterThan(60);

    // The same tenant gets the same version every time.
    for (const [index, tenant] of tenants.slice(0, 20).entries()) {
      expect((await promptOf(NAME, tenant, SEED)).version).toBe(
        picked[index].version,
      );
    }
  });

  test("gives a bucket below the first share the first version", async () => {
    await promptOf(NAME, "seed", SEED);
    await addVersion(NAME, "Version 2.", "B");
    await setShares(NAME, { 1: 30, 2: 70 });
    // Tenants whose buckets fall on each side of 30.
    const tenants = Array.from({ length: 50 }, (_, index) => `tenant-${index}`);
    const low = tenants.find((tenant) => bucketOf(tenant) < 30)!;
    const high = tenants.find((tenant) => bucketOf(tenant) >= 30)!;

    expect((await promptOf(NAME, low, SEED)).version).toBe(1);
    expect((await promptOf(NAME, high, SEED)).version).toBe(2);
  });
});

describe("addVersion", () => {
  test("adds the next version with no traffic", async () => {
    await promptOf(NAME, "visitor-1", SEED);

    const added = await addVersion(NAME, "Version 2.", "Shorter answers");

    expect(added).toMatchObject({
      version: 2,
      text: "Version 2.",
      note: "Shorter answers",
      share: 0,
    });
    // Every tenant stays on version 1 until the split gives 2 some traffic.
    for (const tenant of ["a", "b", "c", "d", "e"]) {
      expect((await promptOf(NAME, tenant, SEED)).version).toBe(1);
    }
  });

  test("tries the next number when another add took this one", async () => {
    await promptOf(NAME, "visitor-1", SEED);
    // Another add wins the race for version 2 between this one's read of
    // the last version and its insert: the insert hits the unique (name,
    // version), as on Postgres.
    const real = db.query;
    let raced = false;
    vi.spyOn(db, "query").mockImplementation(async (text, params) => {
      if (!raced && text.trimStart().startsWith("insert into prompts")) {
        raced = true;
        await real(
          "insert into prompts (name, version, text) values ($1, 2, 'Theirs.')",
          [NAME],
        );
        throw Object.assign(new Error("duplicate key value"), {
          code: "23505",
        });
      }
      return real(text, params);
    });

    const added = await addVersion(NAME, "Mine.", "Mine");

    expect(added).toMatchObject({ version: 3, text: "Mine." });
    expect((await versions(NAME)).map((entry) => entry.version)).toEqual([
      1, 2, 3,
    ]);
    vi.restoreAllMocks();
  });

  test("gives a prompt's first version all the traffic", async () => {
    expect(await addVersion("other/prompt", "Hello.", "")).toMatchObject({
      version: 1,
      share: 100,
    });
  });
});

describe("setShares", () => {
  beforeEach(async () => {
    await promptOf(NAME, "seed", SEED);
    await addVersion(NAME, "Version 2.", "B");
  });

  test("turns down a split that doesn't add up to 100", async () => {
    expect(await setShares(NAME, { 1: 60, 2: 30 })).toEqual({
      ok: false,
      error: "The shares add up to 90, not 100.",
    });
    expect(await setShares(NAME, { 1: 50.5, 2: 49.5 })).toEqual({
      ok: false,
      error: "Version 1's share is a whole number from 0 to 100.",
    });
    expect(await setShares(NAME, { 1: 50, 3: 50 })).toEqual({
      ok: false,
      error: "workbot/system has no version 3.",
    });
    // Nothing changed.
    expect((await versions(NAME)).map((entry) => entry.share)).toEqual([
      100, 0,
    ]);
  });

  test("rolls back by giving version 1 all the traffic again", async () => {
    await setShares(NAME, { 1: 0, 2: 100 });
    expect((await promptOf(NAME, "visitor-1", SEED)).version).toBe(2);

    await setShares(NAME, { 1: 100 });

    expect((await versions(NAME)).map((entry) => entry.share)).toEqual([
      100, 0,
    ]);
    expect((await promptOf(NAME, "visitor-1", SEED)).version).toBe(1);
  });
});

describe("fnv1a", () => {
  test("matches the reference hash", () => {
    // FNV-1a, 32 bits, from the algorithm's published test vectors.
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
  });
});
