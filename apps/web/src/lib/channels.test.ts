import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import {
  CODE_ALPHABET,
  linkCode,
  linkCommand,
  recordInbound,
  redeem,
  roleOf,
} from "@/lib/channels";
import { createUser } from "@/lib/auth";

beforeEach(async () => {
  await query("delete from channels");
  await query("delete from link_codes");
});

describe("linking a sender to a person", () => {
  test("a code is 8 characters with no look-alikes, links once, and is stored as its hash", async () => {
    const conversation = crypto.randomUUID();
    const { code } = await linkCode("visitor:v1", conversation);

    expect(code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{8}$`));
    expect(code).not.toMatch(/[01OI]/);
    const [stored] = await query(`select hash from link_codes`);
    expect(stored.hash).not.toContain(code);

    const linked = await redeem("whatsapp", "+15105550142", code);
    expect(linked).toMatchObject({ person: "visitor:v1", conversation });
    expect(await redeem("sms", "+15105550199", code)).toBeUndefined();
  });

  test("a wrong code or an expired one links nothing", async () => {
    const { code } = await linkCode("visitor:v1", crypto.randomUUID());
    expect(
      await redeem("whatsapp", "+15105550142", "ABCDEFGH"),
    ).toBeUndefined();

    await query(
      `update link_codes set expires_at = now() - interval '1 second'`,
    );
    expect(await redeem("whatsapp", "+15105550142", code)).toBeUndefined();
  });

  test("a number that never sent a code keeps a conversation of its own", async () => {
    const first = await recordInbound("whatsapp", "+15105550142");
    const again = await recordInbound("whatsapp", "+15105550142");
    const other = await recordInbound("sms", "+15105550142");

    expect(first.person).toBe("whatsapp:+15105550142");
    expect(again.conversation).toBe(first.conversation);
    expect(other.conversation).not.toBe(first.conversation);
    expect(first.linkedAt).toBeNull();
  });

  test("a message's window opens when it arrived, not when its workflow ran", async () => {
    await recordInbound("whatsapp", "+15105550142");
    const late = await recordInbound(
      "whatsapp",
      "+15105550142",
      new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
    );
    // The later arrival stands.
    expect(late.windowOpen).toBe(true);

    await query("delete from channels");
    const old = await recordInbound(
      "whatsapp",
      "+15105550142",
      new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
    );
    expect(old.windowOpen).toBe(false);
  });

  test("reads the link command, and a linked user's role", async () => {
    expect(linkCommand("  link 7kq2m9xa ")).toBe("7KQ2M9XA");
    expect(linkCommand("link me to someone")).toBeUndefined();
    const user = await createUser({ name: "Ana", role: "agent" });
    expect(await roleOf(`user:${user.id}`)).toBe("agent");
    expect(await roleOf("whatsapp:+15105550142")).toBe("public");
  });
});
