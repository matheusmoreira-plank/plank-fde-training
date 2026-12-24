import { beforeEach, describe, expect, test } from "vitest";
import { allow, resetRateLimits } from "@/lib/rate-limit";

// 20 in 5 minutes: a token back every 15 seconds.
const LIMIT = { limit: 20, per: 5 * 60_000 };

beforeEach(() => {
  resetRateLimits();
});

describe("allow", () => {
  test("lets a burst of the limit through, then turns the next one down", () => {
    const at = 1_000_000;
    for (let index = 0; index < 20; index++) {
      expect(allow("visitor-1", LIMIT, at)).toEqual({ ok: true });
    }

    expect(allow("visitor-1", LIMIT, at)).toEqual({
      ok: false,
      retryAfterMs: 15_000,
    });
  });

  test("refills a token at a time, evenly over the window", () => {
    const at = 1_000_000;
    for (let index = 0; index < 20; index++) allow("visitor-1", LIMIT, at);

    // 10 seconds on, two thirds of a token: still no.
    expect(allow("visitor-1", LIMIT, at + 10_000)).toEqual({
      ok: false,
      retryAfterMs: 5_000,
    });
    // 15 seconds on, a whole token: one more message, then no again.
    expect(allow("visitor-1", LIMIT, at + 15_000)).toEqual({ ok: true });
    expect(allow("visitor-1", LIMIT, at + 15_000).ok).toBe(false);
    // A full window on, a full bucket, and no more than that.
    let allowed = 0;
    while (allow("visitor-1", LIMIT, at + 400_000).ok) allowed++;
    expect(allowed).toBe(20);
  });

  test("takes no tokens away when the clock steps back", () => {
    allow("v", LIMIT, 1_000_000);

    expect(allow("v", LIMIT, 1_000_000 - 3_600_000).ok).toBe(true);
  });

  test("gives a key whose bucket was emptied a full one once 10,000 newer keys have been used", () => {
    for (let index = 0; index < 20; index++) allow("victim", LIMIT, 0);
    expect(allow("victim", LIMIT, 0).ok).toBe(false);

    for (let index = 0; index < 10_000; index++)
      allow(`key-${index}`, LIMIT, 0);

    let allowed = 0;
    while (allow("victim", LIMIT, 0).ok) allowed++;
    expect(allowed).toBe(20);
  });

  test("keeps each key's bucket apart", () => {
    for (let index = 0; index < 20; index++) allow("visitor-1", LIMIT, 0);

    expect(allow("visitor-1", LIMIT, 0).ok).toBe(false);
    expect(allow("visitor-2", LIMIT, 0)).toEqual({ ok: true });
  });
});
