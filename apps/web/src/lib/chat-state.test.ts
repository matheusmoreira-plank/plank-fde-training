import { beforeEach, describe, expect, test } from "vitest";
import type { QueueEntry } from "chat";
import { chatState } from "@/lib/chat-state";
import { query } from "@/lib/db";

const state = chatState();

beforeEach(async () => {
  await query("delete from chat_state");
});

describe("the Chat SDK's state on WorkBot's database", () => {
  test("a thread's lock is held by one, extended by its holder, and released", async () => {
    const lock = await state.acquireLock("t1", 60_000);
    expect(lock).not.toBeNull();
    expect(await state.acquireLock("t1", 60_000)).toBeNull();
    expect(await state.extendLock(lock!, 60_000)).toBe(true);
    expect(
      await state.extendLock({ ...lock!, token: "someone else" }, 60_000),
    ).toBe(false);
    await state.releaseLock(lock!);
    expect(await state.acquireLock("t1", 60_000)).not.toBeNull();
  });

  test("keys, a key set only once, and lists kept to their newest items", async () => {
    await state.set("k", { a: 1 });
    expect(await state.get("k")).toEqual({ a: 1 });
    expect(await state.setIfNotExists("dedupe:1", true, 60_000)).toBe(true);
    expect(await state.setIfNotExists("dedupe:1", true, 60_000)).toBe(false);
    for (const n of [1, 2, 3, 4]) {
      await state.appendToList("l", n, { maxLength: 3 });
    }
    expect(await state.getList("l")).toEqual([2, 3, 4]);
    await state.subscribe("t1");
    expect(await state.isSubscribed("t1")).toBe(true);
    await state.unsubscribe("t1");
    expect(await state.isSubscribed("t1")).toBe(false);
  });

  test("a thread's queue pops in order and drops a stale entry", async () => {
    const entry = (text: string, expiresAt = Date.now() + 60_000) =>
      ({
        enqueuedAt: Date.now(),
        expiresAt,
        message: { text },
      }) as unknown as QueueEntry;
    await state.enqueue("t1", entry("old", Date.now() - 1), 10);
    await state.enqueue("t1", entry("first"), 10);
    expect(await state.enqueue("t1", entry("second"), 10)).toBe(3);

    expect((await state.dequeue("t1"))?.message).toEqual({ text: "first" });
    expect(await state.queueDepth("t1")).toBe(1);
    expect((await state.dequeue("t1"))?.message).toEqual({ text: "second" });
    expect(await state.dequeue("t1")).toBeNull();
  });
});
