import { describe, expect, test } from "vitest";
import { anthropic, costOf, priceOf } from "@/lib/providers";

// Calls the real API (pnpm test:live). It uses the small model on purpose:
// it proves the integration works, not that the answers are good.

describe("anthropic, live", () => {
  test("Claude Haiku 5.5 answers in one word and reports its usage", async () => {
    const provider = anthropic();
    let reply = "";

    const usage = await provider.stream(
      {
        model: "claude-haiku-5-5",
        system: "Answer in one word.",
        messages: [
          { role: "user", content: "What color is a clear daytime sky?" },
        ],
        maxTokens: 1_024,
        effort: "low",
      },
      (text) => {
        reply += text;
      },
    );

    expect(reply.toLowerCase()).toContain("blue");
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBeGreaterThan(0);
    expect(costOf(priceOf(provider, "claude-haiku-5-5")!, usage)).toBeLessThan(
      0.01,
    );
  });
});
