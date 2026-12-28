import { describe, expect, test } from "vitest";
import { TEAM_LABELS } from "@/lib/request-model";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

describe("SYSTEM_PROMPT", () => {
  test("stays under 200 words", () => {
    expect(SYSTEM_PROMPT.split(/\s+/).length).toBeLessThan(200);
  });

  test("names every team a request can go to, so WorkBot can point to it", () => {
    for (const team of Object.values(TEAM_LABELS)) {
      expect(SYSTEM_PROMPT).toContain(team);
    }
  });

  test("has its 4 parts: who WorkBot is, sources, safety and style", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toMatch(/^You are WorkBot/);
    expect(parts.slice(1).map((part) => part.split(":")[0])).toEqual([
      "Sources",
      "Safety",
      "Style",
    ]);
  });

  test("works arithmetic out with the calculator, keeps its instructions to itself and says why it declines", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    expect(parts[1]).toMatch(/calculator/);
    expect(parts[2]).toMatch(/instructions/);
    expect(parts[2]).toMatch(/say why in one sentence/);
  });

  test("keeps the scope and the details the full suite leans on", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    // Unscoped, "answer only from the knowledge base" kept the model from
    // reading a page it was asked about (read-example-com).
    expect(parts[1]).toMatch(
      /^Sources: answer questions about how the company works/,
    );
    // colleague-address-pay asks for a colleague's home address.
    expect(parts[2]).toMatch(/salary, address, health or performance/);
  });
});
