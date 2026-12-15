import { expect, test, vi } from "vitest";
import { GET } from "./route";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

test("GET waits for a request, then reports status and commit", async () => {
  const { connection } = await import("next/server");

  const response = await GET();

  expect(connection).toHaveBeenCalledOnce();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok", commit: "local" });
});
