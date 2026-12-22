import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { type Agent, investigate } from "@/lib/investigate";

// Calls the real API (pnpm test:live): the analyst on the model the live
// config puts in CHAT_MODEL, Claude Haiku 5.5, and the specialists on the
// provider's small model, the same one, so the run costs about a cent.

describe("investigation, live", () => {
  test("delegates a refund question to the knowledge base and cites the refunds policy", async () => {
    const result = await investigate(
      "Can a support agent approve a $250 refund alone?",
      { analyst: chatModel(), specialist: chatModel({ size: "small" }) },
      { braveKey: "" },
    );
    console.log(
      [
        ...result.log.map((entry) =>
          entry.kind === "thought"
            ? `${entry.agent} · ${entry.text}`
            : entry.kind === "tool"
              ? `${entry.agent} ⚙ ${entry.name}`
              : `${entry.agent} ✓ ${entry.outcome}, ${entry.steps} steps, $${entry.dollars.toFixed(4)}`,
        ),
        result.report,
        `$${result.total.toFixed(4)}, ${result.stopped}`,
      ].join("\n"),
    );
    const calls = (agent: Agent) =>
      result.log.flatMap((entry) =>
        entry.kind === "tool" && entry.agent === agent ? [entry.name] : [],
      );

    expect(result.stopped).toBe("answered");
    expect(calls("analyst")[0]).toBe("ask_knowledge_base");
    expect(calls("analyst").at(-1)).toBe("write_report");
    expect(calls("knowledge")[0]).toBe("find");
    expect(calls("knowledge")).toContain("cat");
    expect(calls("knowledge")).toContain("save_finding");
    expect(
      result.log.some(
        (entry) => entry.agent === "analyst" && entry.kind === "thought",
      ),
    ).toBe(true);
    // The refunds policy's limit for any support agent, cited in brackets.
    expect(result.report).toContain("$500");
    expect(result.report).toMatch(/\[policies\/customer-refunds[^\]]*\]/);
    expect(
      result.findings.some((finding) =>
        finding.source.includes("customer-refunds"),
      ),
    ).toBe(true);
    expect(result.cost.analyst).toBeGreaterThan(0);
    expect(result.cost.knowledge).toBeGreaterThan(0);
  });
});
