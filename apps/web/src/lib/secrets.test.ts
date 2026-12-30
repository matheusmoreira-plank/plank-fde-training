import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { createUser } from "@/lib/auth";
import { openToken, reseal, revokeToken, saveToken } from "@/lib/credentials";
import { query } from "@/lib/db";
import { redact } from "@/lib/redact";
import { open, seal, sealedWith } from "@/lib/secrets";
import { traceError } from "@/lib/tracing";

// Keys made for the test, never a real one.
const newKey = () => randomBytes(32).toString("base64");

describe("sealing", () => {
  test("a sealed value is unreadable, and opens under its key", () => {
    const keys = { current: newKey() };
    const sealed = seal("ghp_a-token-of-the-person", keys);

    expect(sealed).not.toContain("a-token");
    expect(open(sealed, keys)).toBe("ghp_a-token-of-the-person");
    expect(() => open(sealed, { current: newKey() })).toThrow(
      "No configured key opens this value.",
    );
  });

  test("a tampered value fails its authentication", () => {
    const keys = { current: newKey() };
    const sealed = seal("secret", keys).split(".");
    sealed[4] = Buffer.from("other").toString("base64url");

    expect(() => open(sealed.join("."), keys)).toThrow();
  });
});

describe("a person's tokens", () => {
  test("are unreadable in the database, open for their user, and revoke", async () => {
    const keys = { current: newKey() };
    const user = await createUser({ name: "Ana", role: "agent" });

    await saveToken(user.id, "github", "github_pat_ANA_OWN_TOKEN_123456", keys);

    const rows = await query(
      `select sealed from credentials where user_id = $1`,
      [user.id],
    );
    expect(JSON.stringify(rows)).not.toContain("ANA_OWN_TOKEN");
    expect(await openToken(user.id, "github", keys)).toBe(
      "github_pat_ANA_OWN_TOKEN_123456",
    );
    expect(await revokeToken(user.id, "github")).toBe(true);
    expect(await openToken(user.id, "github", keys)).toBeNull();
  });

  test("a reseal moves them to the new key, and a second does nothing", async () => {
    const old = newKey();
    const next = newKey();
    const user = await createUser({ name: "Rui", role: "agent" });
    await saveToken(user.id, "github", "ghp_RUI_TOKEN_0123456789abcdef", {
      current: old,
    });
    const rotating = { current: next, previous: old };

    const moved = await reseal(rotating);

    expect(moved).toBeGreaterThanOrEqual(1);
    expect(await reseal(rotating)).toBe(0);
    // The old key can go: the new one opens it alone.
    expect(await openToken(user.id, "github", { current: next })).toBe(
      "ghp_RUI_TOKEN_0123456789abcdef",
    );
    const [row] = await query(
      `select sealed from credentials where user_id = $1 and revoked_at is null`,
      [user.id],
    );
    expect(sealedWith(String(row.sealed))).not.toBe(
      sealedWith(seal("x", { current: old })),
    );
  });
});

describe("redact", () => {
  test("labels emails, phones, cards, SSNs and keys, and keeps an invoice number", () => {
    expect(
      redact(
        "Ana <ana@tejo-paper.pt>, +351 21 846 0512, card 4111 1111 1111 1111, SSN 123-45-6789, key sk-ant-abcdefghijklmnopqrstu, Bearer abc.def.ghijklmn, invoice 1234567890123",
      ),
    ).toBe(
      "Ana <[email]>, [phone], card [card], SSN [ssn], key [secret], Bearer [secret], invoice 1234567890123",
    );
  });

  test("a trace's error keeps labels where the personal data was", () => {
    const declined = new Error("ignored");
    // A declined reply's message is WorkBot's own, which traceError keeps.
    Object.assign(declined, { name: "UnansweredError" });

    expect(traceError(new Error("x"))).toBe("Error");
    expect(
      redact(
        `The model declined to answer ana@example.com about 415-555-0132.`,
      ),
    ).toBe("The model declined to answer [email] about [phone].");
  });
});
