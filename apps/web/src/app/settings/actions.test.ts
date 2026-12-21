import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { forgetAllMemories, forgetMemory } from "@/app/settings/actions";
import { query } from "@/lib/db";
import { listMemories, remember } from "@/lib/memory";

// refresh() only works inside a Server Action that Next.js runs, and
// cookies() inside a request, so both answer as the test sets them.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));
let cookie: string | undefined;
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "visitor" && cookie !== undefined
        ? { name, value: cookie }
        : undefined,
  })),
}));

const ana = "6c1f2e4a-1b2c-4d3e-8f90-123456789abc";
const ben = "0b7e9d3c-2a4f-4e1b-9c8d-abcdef012345";

beforeEach(async () => {
  await query("delete from memories");
  cookie = ana;
  vi.mocked(refresh).mockClear();
});

describe("forgetMemory", () => {
  test("forgets the visitor's memory, then refreshes the page", async () => {
    const [memory] = await remember(ana, [
      { kind: "preference", text: "The person wants short answers." },
    ]);

    await forgetMemory(memory.id);

    expect(await listMemories(ana)).toEqual([]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("can't forget another visitor's memory", async () => {
    const [bens] = await remember(ben, [
      { kind: "case", text: "The person owns the VPN rollout." },
    ]);

    await forgetMemory(bens.id);

    expect(await listMemories(ben)).toHaveLength(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("does nothing for an id that isn't a UUID, or without a visitor", async () => {
    const [memory] = await remember(ana, [
      { kind: "preference", text: "The person wants short answers." },
    ]);

    await forgetMemory("' or 1=1 --");
    cookie = undefined;
    await forgetMemory(memory.id);

    expect(await listMemories(ana)).toHaveLength(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("forgetAllMemories", () => {
  test("forgets only the visitor's memories", async () => {
    await remember(ana, [
      { kind: "preference", text: "The person wants short answers." },
      { kind: "entity", text: "The person works on the finance team." },
    ]);
    await remember(ben, [
      { kind: "case", text: "The person owns the VPN rollout." },
    ]);

    await forgetAllMemories();

    expect(await listMemories(ana)).toEqual([]);
    expect(await listMemories(ben)).toHaveLength(1);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
