import { describe, expect, test } from "vitest";
import { record, replay, replyUnderWay } from "@/lib/resumable";

// A reply's server-sent events, written a part at a time, slowly.
function slowly(parts: string[], ms: number): ReadableStream<string> {
  let index = 0;
  return new ReadableStream<string>({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (index < parts.length) controller.enqueue(parts[index++]);
      else controller.close();
    },
  });
}

async function text(stream: ReadableStream<string>): Promise<string> {
  let all = "";
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return all;
    all += value;
  }
}

describe("a reply that survives a reload", () => {
  test("a reply cut off midway is replayed from its start and followed to its end", async () => {
    const key = `visitor:a:${crypto.randomUUID()}`;
    const parts = Array.from(
      { length: 8 },
      (_, n) => `data: {"delta":"${n}"}\n\n`,
    );
    const recording = record(key, slowly(parts, 40), { partMs: 50 });

    // The page reloads while the reply is under way.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const stream = await replyUnderWay(key);
    expect(stream).toBeDefined();
    const replayed = await text(replay(stream ?? "", { pollMs: 20 }));
    await recording;

    expect(replayed).toBe(parts.join(""));
    // Once it is done there is nothing to resume: the route answers 204.
    expect(await replyUnderWay(key)).toBeUndefined();
  });

  test("a conversation with no reply under way has none, and a replay stops at its limit", async () => {
    expect(await replyUnderWay("visitor:nobody:x")).toBeUndefined();
    const nothing = await text(
      replay(crypto.randomUUID(), { pollMs: 10, followMs: 50 }),
    );
    expect(nothing).toBe("");
  });
});
