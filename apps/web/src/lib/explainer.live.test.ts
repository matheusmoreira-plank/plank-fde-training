import { describe, expect, test } from "vitest";
import { explain } from "@/lib/explainer";

// Runs the real pipeline (pnpm test:live) on the Claude Agent SDK, with every
// agent on Haiku, for about 2 cents. The SDK runs Claude Code, which explain()
// starts without the model key the live config loads, so it needs Claude Code
// signed in on this machine and its usage comes out of that sign-in.

describe("reply pipeline, live", () => {
  test("researches first, edits last, and replies with the policy's figure", async () => {
    const result = await explain(
      "My refund hasn't reached my card after 4 days. Is something wrong?",
      {},
      undefined,
      "haiku",
    );
    const handoffs = result.trace
      .filter((entry) => entry.event === "handoff")
      .map((entry) => entry.tool);
    console.log(
      `${handoffs.join(" → ")}\n${result.approved ? "APPROVED" : "NOT APPROVED"}\n${result.reply}\n${result.turns} turns, $${result.cost.toFixed(4)}`,
    );

    expect(handoffs[0]).toBe("researcher");
    expect(handoffs.lastIndexOf("writer")).toBeLessThan(
      handoffs.lastIndexOf("editor"),
    );
    expect(handoffs.at(-1)).toBe("editor");
    expect(result.reply).toMatch(/10 business days/);
  }, 300_000);
});
