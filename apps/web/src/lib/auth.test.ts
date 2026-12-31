import { describe, expect, test, vi } from "vitest";
import { safeNext } from "@/lib/auth-model";
import { query } from "@/lib/db";

// The real checks, not the admin vitest.setup.ts stands in for elsewhere.
vi.unmock("@/lib/auth");
const { createUser, issueKey, revokeKey, startSession, userOf } =
  await import("@/lib/auth");

const cookie = (token: string) =>
  new Headers({ cookie: `other=1; workbot_session=${token}` });

describe("keys", () => {
  test("are stored as a hash and their last 4, never whole", async () => {
    const user = await createUser({ name: "Ana", role: "viewer" });
    const { key, last4 } = await issueKey(user.id);

    const [row] = await query(
      `select hash, last4 from keys where user_id = $1`,
      [user.id],
    );
    expect(row.last4).toBe(last4);
    expect(row.hash).not.toContain(key);
    expect(JSON.stringify(row)).not.toContain(key.slice(3, 20));
  });

  test("a second key works beside the first, and a revoked one doesn't", async () => {
    const user = await createUser({
      name: "Billing sync",
      role: "agent",
      kind: "service",
    });
    const first = await issueKey(user.id);
    const second = await issueKey(user.id);
    const as = (key: string) =>
      userOf(new Headers({ authorization: `Bearer ${key}` }));

    expect((await as(first.key))?.id).toBe(user.id);
    expect((await as(second.key))?.id).toBe(user.id);
    await revokeKey(first.id);
    expect(await as(first.key)).toBeNull();
    expect((await as(second.key))?.role).toBe("agent");
  });
  test("marks a key used at most once a minute, so its calls never wait on its row", async () => {
    const user = await createUser({
      name: "Bench",
      role: "agent",
      kind: "service",
    });
    const { id, key } = await issueKey(user.id);
    const as = () => userOf(new Headers({ authorization: `Bearer ${key}` }));
    const usedAt = async () =>
      String(
        (await query(`select used_at from keys where id = $1`, [id]))[0]
          .used_at,
      );

    expect((await as())?.id).toBe(user.id);
    const first = await usedAt();
    expect(first).not.toBe("null");
    // Within the minute, the call reads the key and writes nothing.
    expect((await as())?.id).toBe(user.id);
    expect(await usedAt()).toBe(first);
    // A minute on, it marks the key again.
    await query(
      `update keys set used_at = now() - interval '2 minutes' where id = $1`,
      [id],
    );
    const stale = await usedAt();
    expect((await as())?.id).toBe(user.id);
    expect(await usedAt()).not.toBe(stale);
  });
});

describe("sessions", () => {
  test("a key starts one, which its cookie reads, and revoking the key ends it", async () => {
    const user = await createUser({ name: "Rui", role: "admin" });
    const { id, key } = await issueKey(user.id);
    const session = await startSession(key);
    if (!session) throw new Error("No session");

    expect((await userOf(cookie(session.token)))?.name).toBe("Rui");
    expect(session.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      6.9 * 86_400_000,
    );
    await revokeKey(id);
    expect(await userOf(cookie(session.token))).toBeNull();
  });

  test("ends at its expiry, and a dead key starts none", async () => {
    const user = await createUser({ name: "Inês", role: "viewer" });
    const { key } = await issueKey(user.id);
    const session = await startSession(key);
    if (!session) throw new Error("No session");
    await query(`update sessions set expires_at = now() - interval '1 minute'`);

    expect(await userOf(cookie(session.token))).toBeNull();
    expect(await startSession("wb_not-a-key")).toBeNull();
    expect(await userOf(new Headers())).toBeNull();
  });
});

describe("safeNext", () => {
  test("keeps a path on this site, and turns any other away", () => {
    expect(safeNext("/admin/inbox?status=open")).toBe(
      "/admin/inbox?status=open",
    );
    expect(safeNext("https://evil.example/admin")).toBe("/admin");
    expect(safeNext("//evil.example")).toBe("/admin");
    expect(safeNext("/\\evil.example")).toBe("/admin");
    expect(safeNext(undefined)).toBe("/admin");
  });
});
