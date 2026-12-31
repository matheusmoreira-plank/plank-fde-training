import { config } from "@/lib/config";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import {
  permits,
  type Role,
  SESSION_COOKIE,
  type StaffRole,
  type User,
} from "@/lib/auth-model";
import { query } from "@/lib/db";

// Sign-in, roles and keys (Day 30). People and services sign in with a key,
// shown once and stored as a hash. A browser exchanges a key for a 7-day
// session, whose token is stored as a hash too; revoking the key ends its
// sessions on the next request. The check that counts runs where the data
// is read: each page (Guarded in src/lib/guard.tsx), each server action
// (requireUser) and each route (authorized); the proxy only turns away a
// request with no credentials at all.

const SESSION_DAYS = 7;

const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

const user = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["person", "service"]),
  role: z.enum(["viewer", "agent", "admin"]),
});

export async function createUser(input: {
  name: string;
  role: StaffRole;
  kind?: "person" | "service";
}): Promise<User> {
  const [row] = await query(
    `insert into users (name, role, kind) values ($1, $2, $3)
     returning id, name, kind, role`,
    [input.name, input.role, input.kind ?? "person"],
  );
  return user.parse(row);
}

// A new key for a user, which is shown here once: only its hash and its
// last 4 characters are kept.
export async function issueKey(
  userId: string,
): Promise<{ id: string; key: string; last4: string }> {
  const key = `wb_${randomBytes(24).toString("base64url")}`;
  const [row] = await query(
    `insert into keys (user_id, hash, last4) values ($1, $2, $3) returning id`,
    [userId, hash(key), key.slice(-4)],
  );
  return { id: z.uuid().parse(row.id), key, last4: key.slice(-4) };
}

export async function revokeKey(keyId: string): Promise<boolean> {
  const rows = await query(
    `update keys set revoked_at = now() where id = $1 and revoked_at is null
     returning id`,
    [keyId],
  );
  return rows.length > 0;
}

// The user a live key names, marking the key used at most once a minute:
// marking it on every call made every call by one key wait on its row's
// lock, which capped an integration's calls however many replicas served
// them (Day 36's bench).
async function userByKey(
  key: string,
): Promise<{ user: User; keyId: string } | null> {
  const [row] = await query(
    `with found as (
       select keys.id as "keyId", keys.used_at, users.id, users.name,
              users.kind, users.role
       from keys join users on users.id = keys.user_id
       where keys.hash = $1 and keys.revoked_at is null
     ), marked as (
       update keys set used_at = now() from found
       where keys.id = found."keyId"
         and (found.used_at is null or found.used_at < now() - interval '1 minute')
     )
     select "keyId", id, name, kind, role from found`,
    [hash(key)],
  );
  if (!row) return null;
  return { user: user.parse(row), keyId: z.uuid().parse(row.keyId) };
}

// A session for a key: its token, set as the browser's cookie, and when it
// ends; null for a key that isn't live.
export async function startSession(
  key: string,
): Promise<{ token: string; expiresAt: Date; user: User } | null> {
  const found = await userByKey(key.trim());
  if (!found) return null;
  const token = randomBytes(32).toString("base64url");
  const [row] = await query(
    `insert into sessions (key_id, hash, expires_at)
     values ($1, $2, now() + interval '${SESSION_DAYS} days')
     returning expires_at as "expiresAt"`,
    [found.keyId, hash(token)],
  );
  return {
    token,
    expiresAt: new Date(String(row.expiresAt)),
    user: found.user,
  };
}

// The user a session token names, while the session is live and its key
// is not revoked.
async function userBySession(token: string): Promise<User | null> {
  const [row] = await query(
    `select users.id, users.name, users.kind, users.role
     from sessions
     join keys on keys.id = sessions.key_id
     join users on users.id = keys.user_id
     where sessions.hash = $1 and sessions.expires_at > now()
       and keys.revoked_at is null`,
    [hash(token)],
  );
  return row ? user.parse(row) : null;
}

const cookieOf = (header: string | null, name: string) =>
  header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];

// The caller a request names: a bearer key, else the session cookie.
export async function userOf(given: Headers): Promise<User | null> {
  const bearer = given.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) return (await userByKey(bearer))?.user ?? null;
  const token = cookieOf(given.get("cookie"), SESSION_COOKIE);
  return token ? userBySession(decodeURIComponent(token)) : null;
}

// The signed-in caller of this render, looked up once however many
// components ask.
export const currentUser = cache(async (): Promise<User | null> =>
  userOf(await headers()),
);

// For a page or a server action: the caller with at least the role, or a
// redirect to sign in, back to the path, or an error for a role too low.
export async function requireUser(role: Role, path = "/admin"): Promise<User> {
  const caller = await currentUser();
  if (!caller) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (!permits(caller.role, role)) {
    throw new Error(
      `This needs the ${role} role, and ${caller.name} is a ${caller.role}.`,
    );
  }
  return caller;
}

// For a route: the caller with at least the role, or the answer to send,
// 401 with no caller and 403 for a role too low.
export async function authorized(
  request: Request,
  role: Role,
): Promise<User | Response> {
  const caller = await userOf(request.headers);
  if (!caller) {
    return Response.json(
      {
        error: "Sign in: send a key as Authorization: Bearer <key>.",
        errors: {},
      },
      { status: 401 },
    );
  }
  if (!permits(caller.role, role)) {
    return Response.json(
      { error: `This needs the ${role} role.`, errors: {} },
      { status: 403 },
    );
  }
  return caller;
}

// Sets the session's cookie for the browser, httpOnly and until it ends.
export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    expires: expiresAt,
    // A parent domain, when the realtime server has a host of its own, so
    // its handshake carries the cookie too (COOKIE_DOMAIN).
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  });
}

// Each user with their keys, newest first, for /admin/users and pnpm users.
export async function listUsers(): Promise<
  (User & {
    keys: {
      id: string;
      last4: string;
      usedAt: string | null;
      revoked: boolean;
    }[];
  })[]
> {
  const rows = await query(
    `select users.id, users.name, users.kind, users.role,
       coalesce(jsonb_agg(jsonb_build_object('id', keys.id, 'last4', keys.last4,
         'usedAt', to_char(keys.used_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'revoked', keys.revoked_at is not null) order by keys.created_at desc)
         filter (where keys.id is not null), '[]'::jsonb) as keys
     from users left join keys on keys.user_id = users.id
     group by users.id order by users.created_at desc`,
  );
  return rows.map((row) =>
    user
      .extend({
        keys: z.array(
          z.object({
            id: z.uuid(),
            last4: z.string(),
            usedAt: z.string().nullable(),
            revoked: z.boolean(),
          }),
        ),
      })
      .parse(row),
  );
}
