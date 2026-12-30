import { z } from "zod";
import { query } from "@/lib/db";
import {
  currentFingerprint,
  type Keys,
  open,
  seal,
  sealedWith,
} from "@/lib/secrets";

// A person's integration tokens (Day 30), such as their own GitHub token,
// sealed at rest (src/lib/secrets.ts), opened only for the call that needs
// it, and revocable. One live token per person and provider.

export type Provider = "github";

// Seals and keeps a token, in place of the person's live one.
export async function saveToken(
  userId: string,
  provider: Provider,
  token: string,
  keys?: Keys,
): Promise<void> {
  const sealed = seal(token, keys);
  await query(
    `with revoked as (
       update credentials set revoked_at = now()
       where user_id = $1 and provider = $2 and revoked_at is null
     )
     insert into credentials (user_id, provider, sealed, fingerprint)
     values ($1, $2, $3, $4)`,
    [userId, provider, sealed, sealedWith(sealed)],
  );
}

// The person's live token, opened, or null without one.
export async function openToken(
  userId: string,
  provider: Provider,
  keys?: Keys,
): Promise<string | null> {
  const [row] = await query(
    `select sealed from credentials
     where user_id = $1 and provider = $2 and revoked_at is null
     order by created_at desc limit 1`,
    [userId, provider],
  );
  return row ? open(z.string().parse(row.sealed), keys) : null;
}

export async function revokeToken(
  userId: string,
  provider: Provider,
): Promise<boolean> {
  const rows = await query(
    `update credentials set revoked_at = now()
     where user_id = $1 and provider = $2 and revoked_at is null
     returning id`,
    [userId, provider],
  );
  return rows.length > 0;
}

// Moves every live token sealed under another key to the current one, and
// gives how many it moved: safe to run again, so an interrupted reseal is
// finished by running it once more.
export async function reseal(keys?: Keys): Promise<number> {
  const current = currentFingerprint(keys);
  const rows = await query(
    `select id, sealed from credentials
     where revoked_at is null and fingerprint <> $1`,
    [current],
  );
  for (const row of rows) {
    const sealed = seal(open(z.string().parse(row.sealed), keys), keys);
    await query(
      `update credentials set sealed = $2, fingerprint = $3 where id = $1`,
      [row.id, sealed, sealedWith(sealed)],
    );
  }
  return rows.length;
}
