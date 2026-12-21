import { cookies } from "next/headers";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { isVisitorId, visitorId } from "@/lib/visitor";

// cookies() needs a Next.js request scope, which a unit test doesn't have, so
// it answers with the cookie the test sets.
let cookie: string | undefined;
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "visitor" && cookie !== undefined
        ? { name, value: cookie }
        : undefined,
  })),
}));

beforeEach(() => {
  cookie = undefined;
  vi.mocked(cookies).mockClear();
});

describe("visitorId", () => {
  test("is the visitor cookie's id", async () => {
    cookie = "6c1f2e4a-1b2c-4d3e-8f90-123456789abc";

    expect(await visitorId()).toBe(cookie);
  });

  test("is undefined without the cookie, as for a curl to the API", async () => {
    expect(await visitorId()).toBeUndefined();
  });

  test("is undefined for a cookie that isn't a UUID", async () => {
    cookie = "admin";

    expect(await visitorId()).toBeUndefined();
  });
});

describe("isVisitorId", () => {
  test("takes a UUID only", () => {
    expect(isVisitorId("6c1f2e4a-1b2c-4d3e-8f90-123456789abc")).toBe(true);
    expect(isVisitorId("6c1f2e4a")).toBe(false);
    expect(isVisitorId(undefined)).toBe(false);
  });
});
