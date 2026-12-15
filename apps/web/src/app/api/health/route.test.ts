import { expect, test, vi } from "vitest";
import { GET } from "./route";

// connection() needs a Next.js request scope, which a unit test doesn't have,
// and the commit comes from config, so the test pins it instead of depending
// on the caller's VERCEL_GIT_COMMIT_SHA.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("@/lib/config", () => ({
  config: { environment: "preview", commit: "abc1234" },
}));

test("GET waits for a request, then reports status and commit", async () => {
  const { connection } = await import("next/server");

  const response = await GET();

  expect(connection).toHaveBeenCalledOnce();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok", commit: "abc1234" });
});
