import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { addPromptVersion, saveSplit } from "@/app/admin/prompts/actions";
import { query } from "@/lib/db";
import { addVersion, seedPrompt, versions } from "@/lib/prompts";

// refresh() only works inside a Server Action that Next.js runs. The
// queries still need the real io().
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

const NAME = "workbot/system";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

async function shares() {
  return (await versions(NAME)).map((entry) => [entry.version, entry.share]);
}

beforeEach(async () => {
  await query("delete from prompts");
  await seedPrompt(NAME, "You are WorkBot.");
  vi.mocked(refresh).mockReset();
});

describe("saveSplit", () => {
  beforeEach(async () => {
    await addVersion(NAME, "You are WorkBot. Cite a source.", "Sources");
  });

  test("saves a split that adds up to 100, and says which versions are live", async () => {
    const state = await saveSplit(
      {},
      form({ "share.1": "50", "share.2": "50" }),
    );

    expect(state).toEqual({
      done: "Saved: workbot/system@1 at 50%, workbot/system@2 at 50%.",
    });
    expect(await shares()).toEqual([
      [1, 50],
      [2, 50],
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("rolls back with 100 to version 1, an empty share counting as 0", async () => {
    await saveSplit({}, form({ "share.1": "0", "share.2": "100" }));

    expect(
      await saveSplit({}, form({ "share.1": "100", "share.2": "" })),
    ).toEqual({ done: "Saved: workbot/system@1 at 100%." });
    expect(await shares()).toEqual([
      [1, 100],
      [2, 0],
    ]);
  });

  test("turns down a split that doesn't add up, with what was typed", async () => {
    expect(
      await saveSplit({}, form({ "share.1": "60", "share.2": "30" })),
    ).toEqual({
      error: "The shares add up to 90, not 100.",
      values: { "share.1": "60", "share.2": "30" },
    });
    expect(
      await saveSplit({}, form({ "share.1": "half", "share.2": "50" })),
    ).toEqual({
      error: "Version 1's share is a whole number from 0 to 100.",
      values: { "share.1": "half", "share.2": "50" },
    });
    expect(await shares()).toEqual([
      [1, 100],
      [2, 0],
    ]);
    expect(refresh).not.toHaveBeenCalled();
  });

  test.each(["1e2", "0x32", "50.0", "-5", "+5", "5 0"])(
    "turns down %j, which isn't plain digits, and changes nothing",
    async (typed) => {
      expect(
        await saveSplit({}, form({ "share.1": typed, "share.2": "0" })),
      ).toEqual({
        error: "Version 1's share is a whole number from 0 to 100.",
        values: { "share.1": typed, "share.2": "0" },
      });
      expect(await shares()).toEqual([
        [1, 100],
        [2, 0],
      ]);
      expect(refresh).not.toHaveBeenCalled();
    },
  );
});

describe("addPromptVersion", () => {
  test("adds the next version with no traffic", async () => {
    const state = await addPromptVersion(
      {},
      form({ text: "  You are WorkBot, briefly.  ", note: "Shorter" }),
    );

    expect(state).toEqual({
      done: "Added workbot/system@2, with no traffic yet.",
    });
    expect(await versions(NAME)).toEqual([
      expect.objectContaining({ version: 1, share: 100 }),
      expect.objectContaining({
        version: 2,
        text: "You are WorkBot, briefly.",
        note: "Shorter",
        share: 0,
      }),
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("turns down a version without its text or a note, with what was typed", async () => {
    expect(
      await addPromptVersion({}, form({ text: "You are WorkBot.", note: " " })),
    ).toEqual({
      error: "Say what changed, so the split and the traces can be read.",
      values: { text: "You are WorkBot.", note: " " },
    });
    expect(await addPromptVersion({}, form({ text: "", note: "x" }))).toEqual({
      error: "Write the prompt.",
      values: { text: "", note: "x" },
    });
    expect(await versions(NAME)).toHaveLength(1);
  });
});
