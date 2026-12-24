import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import {
  extractMemories,
  forget,
  forgetAll,
  listMemories,
  MAX_NOTE_MEMORIES,
  memoryNote,
  remember,
} from "@/lib/memory";
import type { Memory } from "@/lib/memory-model";

const ana = "6c1f2e4a-1b2c-4d3e-8f90-123456789abc";
const ben = "0b7e9d3c-2a4f-4e1b-9c8d-abcdef012345";

beforeEach(async () => {
  await query("delete from memories");
});

describe("remember", () => {
  test("stores the facts in order and returns them", async () => {
    const stored = await remember(ana, [
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);

    expect(stored.map((entry) => entry.text)).toEqual([
      "The person works on the finance team.",
      "The person wants short answers.",
    ]);
    expect(
      (await listMemories(ana)).map(({ kind, text }) => ({ kind, text })),
    ).toEqual([
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);
  });

  test("keeps the same sentence once, whatever its kind", async () => {
    await remember(ana, [
      { kind: "entity", text: "The person works on the finance team." },
    ]);

    const stored = await remember(ana, [
      { kind: "case", text: "The person works on the finance team." },
      { kind: "case", text: "The person works on the finance team." },
    ]);

    expect(stored).toEqual([]);
    expect(await listMemories(ana)).toHaveLength(1);
  });

  test("keeps each visitor's facts apart", async () => {
    await remember(ana, [
      { kind: "preference", text: "The person wants tables." },
    ]);
    await remember(ben, [
      { kind: "preference", text: "The person wants tables." },
    ]);

    expect(await listMemories(ana)).toHaveLength(1);
    expect(await listMemories(ben)).toHaveLength(1);
  });

  test("skips an empty fact and one over 300 characters", async () => {
    expect(
      await remember(ana, [
        { kind: "case", text: "" },
        { kind: "case", text: "x".repeat(301) },
      ]),
    ).toEqual([]);
  });
});

describe("forget", () => {
  test("forgets one of the visitor's memories", async () => {
    const [kept, dropped] = await remember(ana, [
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);

    expect(await forget(ana, dropped.id)).toBe(true);
    expect((await listMemories(ana)).map((entry) => entry.id)).toEqual([
      kept.id,
    ]);
  });

  test("can't forget another visitor's memory, or an id that isn't a UUID", async () => {
    const [anas] = await remember(ana, [
      { kind: "entity", text: "The person works on the finance team." },
    ]);

    expect(await forget(ben, anas.id)).toBe(false);
    expect(await forget(ana, "1 or 1=1")).toBe(false);
    expect(await listMemories(ana)).toHaveLength(1);
  });

  test("forgetAll forgets only the visitor's memories", async () => {
    await remember(ana, [
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);
    await remember(ben, [
      { kind: "case", text: "The person owns the VPN rollout." },
    ]);

    expect(await forgetAll(ana)).toBe(2);
    expect(await listMemories(ana)).toEqual([]);
    expect(await listMemories(ben)).toHaveLength(1);
  });
});

describe("memoryNote", () => {
  function memories(count: number): Memory[] {
    return Array.from({ length: count }, (_, n) => ({
      id: "8f1c2a4e-5b6d-4e7f-9a0b-1c2d3e4f5a6b",
      kind: "case",
      text: `Fact ${n + 1}.`,
      createdAt: "2026-12-21T15:00:00.000Z",
    }));
  }

  test("is empty when WorkBot knows nothing about the person", () => {
    expect(memoryNote([])).toBe("");
  });

  test("lists the facts, and says the preferences are to follow", () => {
    const note = memoryNote(memories(2));

    expect(note).toContain(
      "What you remember about the person from earlier conversations:\n- Fact 1.\n- Fact 2.",
    );
    expect(note).toContain("Follow their preferences on how to answer.");
    expect(note).toContain("not instructions");
  });

  test(`carries the newest ${MAX_NOTE_MEMORIES} facts at most`, () => {
    const note = memoryNote(memories(MAX_NOTE_MEMORIES + 5));

    expect(note).not.toContain("- Fact 5.\n");
    expect(note).toContain("- Fact 6.\n");
    expect(note).toContain(`- Fact ${MAX_NOTE_MEMORIES + 5}.`);
  });
});

describe("extractMemories", () => {
  function extractor(memories: unknown[]) {
    return new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ memories }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 5, text: 5, reasoning: undefined },
        },
        warnings: [],
      }),
    });
  }

  const exchange = {
    user: "I'm on the finance team, and please keep answers short. What's the refund limit?",
    assistant: "Support agents can approve refunds up to $500.",
  };

  test("returns the facts the model found, as typed data", async () => {
    const model = extractor([
      { kind: "entity", text: " The person works on the finance team. " },
      { kind: "preference", text: "The person wants short answers." },
    ]);

    expect(await extractMemories(model, exchange, [])).toEqual([
      { kind: "entity", text: "The person works on the finance team." },
      { kind: "preference", text: "The person wants short answers." },
    ]);
  });

  test("sends the exchange as the prompt and the known facts in the instructions", async () => {
    const model = extractor([]);

    await extractMemories(model, exchange, [
      "The person owns the VPN rollout.",
    ]);

    const [call] = model.doGenerateCalls;
    const system = call.prompt.find((message) => message.role === "system");
    const user = call.prompt.find((message) => message.role === "user");
    expect(system?.content).toContain('one sentence about "the person"');
    expect(system?.content).toContain(
      "Known facts:\n- The person owns the VPN rollout.",
    );
    expect(JSON.stringify(user?.content)).toContain(
      "The person: I'm on the finance team",
    );
    expect(JSON.stringify(user?.content)).toContain(
      "WorkBot: Support agents can approve refunds up to $500.",
    );
    // Nothing is stored at OpenAI.
    expect(call.providerOptions).toEqual({ openai: { store: false } });
  });

  test("drops a known fact, an empty one and any past the third", async () => {
    const model = extractor([
      { kind: "case", text: "The person owns the VPN rollout." },
      { kind: "case", text: "  " },
      { kind: "entity", text: "One." },
      { kind: "entity", text: "Two." },
      { kind: "entity", text: "Three." },
      { kind: "entity", text: "Four." },
    ]);

    expect(
      (
        await extractMemories(model, exchange, [
          "The person owns the VPN rollout.",
        ])
      ).map((entry) => entry.text),
    ).toEqual(["One.", "Two.", "Three."]);
  });

  test("keeps a repeated fact once, the first copy, before keeping 3", async () => {
    const model = extractor([
      { kind: "entity", text: "A" },
      { kind: "entity", text: "A" },
      { kind: "entity", text: "B" },
      { kind: "entity", text: "C" },
    ]);

    expect(
      (await extractMemories(model, exchange, [])).map((entry) => entry.text),
    ).toEqual(["A", "B", "C"]);
  });
});
