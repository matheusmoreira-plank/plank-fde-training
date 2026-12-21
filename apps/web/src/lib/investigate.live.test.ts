import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { investigate } from "@/lib/investigate";
import type { ToolCall } from "@/lib/tools";

// Calls the real API (pnpm test:live) on the model the live config puts in
// CHAT_MODEL: Claude Haiku 5.5, so the run costs about a tenth of a cent.

describe("investigation, live", () => {
  test("answers a refund question from the refunds policy, with sources", async () => {
    const thoughts: string[] = [];
    const calls: ToolCall[] = [];

    const result = await investigate(
      "Can a support agent approve a $250 refund alone?",
      {
        model: chatModel(),
        limits: { steps: 10, dollars: 0.1, seconds: 150 },
        on: {
          thought: (text) => thoughts.push(text),
          tool: (call) => calls.push(call),
        },
      },
    );
    console.log(
      [
        ...thoughts.map((text) => `… ${text}`),
        ...calls.map((call) => `→ ${call.name}`),
        result.report,
        `${result.run.steps} steps, $${result.run.dollars.toFixed(4)}, ${result.stopped}`,
      ].join("\n"),
    );

    expect(result.stopped).toBe("answered");
    const names = calls.map((call) => call.name);
    expect(names[0]).toBe("search_knowledge_base");
    expect(names).toContain("read_policy");
    expect(names).toContain("save_finding");
    expect(names.at(-1)).toBe("write_report");
    expect(thoughts.length).toBeGreaterThanOrEqual(1);
    // The refunds policy's limit for any support agent, with its source.
    expect(result.report).toContain("$500");
    expect(
      result.findings.some((finding) =>
        finding.source.includes("customer-refunds"),
      ),
    ).toBe(true);
  });
});
