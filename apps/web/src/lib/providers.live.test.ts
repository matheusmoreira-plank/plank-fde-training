import { describe, expect, test } from "vitest";
import {
  anthropic,
  costOf,
  priceOf,
  type ToolCall,
  type Usage,
} from "@/lib/providers";
import { employeeTools } from "@/lib/tools";

// Calls the real API (pnpm test:live). It uses the small model on purpose:
// it proves the integration works, not that the answers are good.

const MODEL = "claude-haiku-5-5";

function dollars(usage: Usage[]): number {
  const price = priceOf(anthropic(), MODEL)!;
  return usage.reduce((sum, request) => sum + costOf(price, request), 0);
}

describe("anthropic, live", () => {
  test("Claude Haiku 5.5 answers in one word and reports its usage", async () => {
    let reply = "";

    const usage = await anthropic().stream(
      {
        model: MODEL,
        system: "Answer in one word.",
        messages: [
          { role: "user", content: "What color is a clear daytime sky?" },
        ],
        maxTokens: 1_024,
        effort: "low",
      },
      {
        text: (delta) => {
          reply += delta;
        },
      },
    );

    expect(reply.toLowerCase()).toContain("blue");
    expect(usage).toHaveLength(1);
    expect(usage[0].inputTokens).toBeGreaterThan(0);
    expect(usage[0].outputTokens).toBeGreaterThan(0);
    expect(dollars(usage)).toBeLessThan(0.01);
  });

  test("Claude Haiku 5.5 multiplies through the calculator", async () => {
    let reply = "";
    const calls: ToolCall[] = [];

    const usage = await anthropic().stream(
      {
        model: MODEL,
        system: "Use the calculator for any arithmetic.",
        messages: [{ role: "user", content: "What is 1234 * 5678?" }],
        maxTokens: 2_048,
        effort: "low",
        tools: employeeTools(undefined),
      },
      {
        text: (delta) => {
          reply += delta;
        },
        tool: (call) => {
          calls.push(call);
          console.info(
            `tool call: ${call.name} ${JSON.stringify(call.input)} → ${call.result}`,
          );
        },
      },
    );

    expect(calls).toContainEqual(
      expect.objectContaining({
        name: "calculator",
        result: "7006652",
        failed: false,
      }),
    );
    expect(reply.replace(/[,\s]/g, "")).toContain("7006652");
    // One request asked for the tool, and one answered with its result.
    expect(usage.length).toBeGreaterThanOrEqual(2);
    expect(dollars(usage)).toBeLessThan(0.01);
  });
});
