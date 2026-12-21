import { describe, expect, test } from "vitest";
import { anthropic } from "@/lib/providers";
import { research } from "@/lib/research";

// The research chain on the real API (pnpm test:live), on the small model
// in both roles, to keep the run cheap.

describe("research, live", () => {
  test("answers the refund limit from the refunds policy and cites it", async () => {
    const steps: string[] = [];

    const { answer } = await research(
      "How much can a support agent refund without approval?",
      anthropic(),
      {
        step: (message) => steps.push(message),
        text: () => {},
        spend: () => {},
      },
      { models: { small: "claude-haiku-5-5", large: "claude-haiku-5-5" } },
    );

    console.info(`${steps.join("\n")}\n\n${answer}`);
    expect(answer).toContain("$500");
    expect(answer).toMatch(/\[1\]/);
    expect(answer).toContain("content/knowledge/policies/customer-refunds.md");
  });
});
