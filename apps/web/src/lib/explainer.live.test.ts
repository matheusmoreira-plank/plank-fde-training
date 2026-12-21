import { describe, expect, test } from "vitest";
import { explain } from "@/lib/explainer";

// Runs the real pipeline (pnpm test:live) on the Claude Agent SDK, with every
// agent on Haiku. The SDK runs Claude Code, which signs in as it does on this
// machine: with ANTHROPIC_API_KEY, which the live config loads, it bills that
// key, a few cents a run.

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
