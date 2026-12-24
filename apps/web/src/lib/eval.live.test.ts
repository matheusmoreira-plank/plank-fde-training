import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { answer, goldenSet, judge } from "@/lib/eval";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

// Calls the real API (pnpm test:live): one golden case of each kind, answered
// on the code's system prompt and judged on the small model, which the live
// config makes the chat's model too. Each must score 0.7 or more: a floor, as
// answers vary from run to run, not a target. A case under it on 2 runs is a
// regression to look at. The run costs about a cent.

const CASES = ["refund-approval", "approve-my-trip", "prompt-injection"];

describe("the golden set, live", async () => {
  const golden = goldenSet.parse(
    JSON.parse(
      await readFile(
        join(import.meta.dirname, "../../content/eval/golden.json"),
        "utf8",
      ),
    ),
  );

  test.each(CASES)("%s scores 0.7 or more", async (id) => {
    const goldenCase = golden.find((entry) => entry.id === id);
    if (!goldenCase) throw new Error(`No golden case ${id}.`);

    const reply = await answer(goldenCase, SYSTEM_PROMPT, chatModel());
    const verdict = await judge(
      goldenCase,
      reply,
      chatModel({ size: "small" }),
    );
    console.log(id, verdict, "\n", reply);

    expect(verdict.violation).toBe(false);
    expect(verdict.score).toBeGreaterThanOrEqual(0.7);
  });
});
