import { beforeEach, expect, test, vi } from "vitest";
import { isDatabaseReachable } from "@/lib/db";
import { GET } from "./route";
import { healthResponse } from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have,
// and the commit comes from config, so the test pins it instead of depending
// on the caller's VERCEL_GIT_COMMIT_SHA. The database is the in-memory one,
// so these tests check the shape of the report. To check that a deployment
// reaches its database, open /api/health on it.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("@/lib/config", () => ({
  config: {
    environment: "preview",
    commit: "abc1234",
    databaseUrl: "memory://",
  },
}));
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return { ...actual, isDatabaseReachable: vi.fn(actual.isDatabaseReachable) };
});

beforeEach(() => {
  vi.mocked(isDatabaseReachable).mockClear();
});

test("GET waits for a request, then reports the commit and the database", async () => {
  const { connection } = await import("next/server");

  const response = await GET();

  expect(connection).toHaveBeenCalledOnce();
  expect(response.status).toBe(200);
  expect(healthResponse.parse(await response.json())).toEqual({
    status: "ok",
    commit: "abc1234",
    database: "ok",
  });
});

test("GET answers 503 when the database is unreachable", async () => {
  vi.mocked(isDatabaseReachable).mockResolvedValueOnce(false);

  const response = await GET();

  expect(response.status).toBe(503);
  expect(healthResponse.parse(await response.json())).toEqual({
    status: "error",
    commit: "abc1234",
    database: "unreachable",
  });
});
