import { io } from "next/cache";
import { query } from "@/lib/db";
import {
  type PromptVersion,
  promptLabel,
  promptVersion,
} from "@/lib/prompt-model";

// Prompts kept in the database, with numbered versions, so one can change
// without a deploy and be tried on part of the traffic. Each version has a
// share, and a tenant's bucket, the FNV-1a hash of its name modulo 100, picks
// the version it gets, so the same person sees the same one. A new version
// starts with no traffic; to roll back, give the old version its share again.
// Langfuse's prompt management returns the same fields, and promptOf is the
// one place it would plug in.

const COLUMNS = `name, version, text, note, share,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

async function load(name: string): Promise<PromptVersion[]> {
  const rows = await query(
    `select ${COLUMNS} from prompts where name = $1 order by version`,
    [name],
  );
  return rows.map((row) => promptVersion.parse(row));
}

// The prompt's versions, the first first.
export async function versions(name: string): Promise<PromptVersion[]> {
  await io();
  return load(name);
}

// Writes version 1 from the code with all the traffic, unless the prompt has
// a version already. Two first requests at once write it once.
export async function seedPrompt(name: string, seed: string): Promise<void> {
  await query(
    `insert into prompts (name, version, text, note, share)
     values ($1, 1, $2, 'Version 1, from the code.', 100)
     on conflict (name, version) do nothing`,
    [name, seed],
  );
}

// Postgres's code for a unique violation.
const UNIQUE_VIOLATION = "23505";

// The times addVersion tries when another version takes its number.
const ADD_ATTEMPTS = 3;

// Adds the next version, with no traffic: the split gives it some once it
// has passed the evals. The first version of a prompt gets all of it. Two
// adds at once can read the same last version, and the unique (name,
// version) turns one down; that one tries again with the next number.
export async function addVersion(
  name: string,
  text: string,
  note: string,
): Promise<PromptVersion> {
  for (let attempt = 1; ; attempt++) {
    try {
      const [row] = await query(
        `insert into prompts (name, version, text, note, share)
         select $1, coalesce(max(version), 0) + 1, $2, $3,
           case when max(version) is null then 100 else 0 end
         from prompts where name = $1
         returning ${COLUMNS}`,
        [name, text, note],
      );
      return promptVersion.parse(row);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code !== UNIQUE_VIOLATION || attempt === ADD_ATTEMPTS) throw error;
    }
  }
}

export type SetSharesResult = { ok: true } | { ok: false; error: string };

// Splits the traffic between the versions, by version number. The shares
// are whole percentages that add up to 100, and a version left out gets 0.
export async function setShares(
  name: string,
  shares: Record<number, number>,
): Promise<SetSharesResult> {
  const entries = Object.entries(shares).map(
    ([version, share]) => [Number(version), share] as const,
  );
  const bad = entries.find(
    ([, share]) => !Number.isInteger(share) || share < 0 || share > 100,
  );
  if (bad) {
    return {
      ok: false,
      error: `Version ${bad[0]}'s share is a whole number from 0 to 100.`,
    };
  }
  const total = entries.reduce((sum, [, share]) => sum + share, 0);
  if (total !== 100) {
    return { ok: false, error: `The shares add up to ${total}, not 100.` };
  }
  const known = new Set((await load(name)).map((entry) => entry.version));
  const missing = entries.find(([version]) => !known.has(version));
  if (missing) {
    return { ok: false, error: `${name} has no version ${missing[0]}.` };
  }
  await query(
    `update prompts
     set share = coalesce(($2::text::jsonb ->> version::text)::int, 0)
     where name = $1`,
    [name, JSON.stringify(Object.fromEntries(entries))],
  );
  return { ok: true };
}

// FNV-1a, 32 bits, over the text's UTF-8 bytes: a fast hash that spreads
// similar ids, such as 2 visitors' UUIDs, across the buckets.
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

// The tenant's bucket, 0 to 99.
export function bucketOf(tenant: string): number {
  return fnv1a(tenant) % 100;
}

export type LivePrompt = {
  name: string;
  version: number;
  text: string;
  // name@version, for the traces.
  label: string;
};

// The version the tenant gets: the buckets are laid out by version, each as
// wide as its share, so a 50/50 split gives buckets 0 to 49 to the first
// version and 50 to 99 to the second. On first use it seeds version 1 from
// the code. One indexed query per request; a product at scale would cache it
// for a minute.
export async function promptOf(
  name: string,
  tenant: string,
  seed: string,
): Promise<LivePrompt> {
  let all = await load(name);
  if (all.length === 0) {
    await seedPrompt(name, seed);
    all = await load(name);
  }
  const bucket = bucketOf(tenant);
  let edge = 0;
  // The live shares add up to 100; the last version covers a split that
  // somehow doesn't.
  const chosen =
    all.find((entry) => {
      edge += entry.share;
      return bucket < edge;
    }) ?? all.at(-1)!;
  return {
    name,
    version: chosen.version,
    text: chosen.text,
    label: promptLabel(name, chosen.version),
  };
}

// The live version, the one with the most traffic, which an eval scores by
// default; of 2 with the same share, the older. On first use it seeds
// version 1 from the code.
export async function liveVersion(
  name: string,
  seed: string,
): Promise<LivePrompt> {
  await seedPrompt(name, seed);
  const all = await versions(name);
  const live = all.reduce((most, entry) =>
    entry.share > most.share ? entry : most,
  );
  return {
    name,
    version: live.version,
    text: live.text,
    label: promptLabel(name, live.version),
  };
}
