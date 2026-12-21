import { describe, expect, test } from "vitest";
import { readPolicy, searchKnowledgeBase } from "@/lib/knowledge-tools";

describe("knowledge tools", () => {
  test("search_knowledge_base lists the matching policies, best first, with their lines", async () => {
    const result = await searchKnowledgeBase.run({
      query: "refund approve support agent",
    });

    expect(result.startsWith("customer-refunds: Customer refunds")).toBe(true);
    expect(result).toContain("  ## Which customers qualify for a refund");
  });

  test("search_knowledge_base says when nothing matches", async () => {
    expect(await searchKnowledgeBase.run({ query: "zebras" })).toBe(
      "No policy mentions those words. Try other words, or say the knowledge base doesn't cover it.",
    );
  });

  test("read_policy returns a policy with its path, and throws for an unknown slug", async () => {
    expect(await readPolicy.run({ slug: "customer-refunds" })).toContain(
      "Customer refunds (content/knowledge/policies/customer-refunds.md, owned by support",
    );
    await expect(readPolicy.run({ slug: "refunds" })).rejects.toThrow(
      'There is no policy "refunds".',
    );
  });

  test("take object schemas, whose shape the Agent SDK uses", () => {
    expect(Object.keys(searchKnowledgeBase.input.shape)).toEqual(["query"]);
    expect(Object.keys(readPolicy.input.shape)).toEqual(["slug"]);
  });
});
