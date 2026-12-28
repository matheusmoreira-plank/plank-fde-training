import { describe, expect, test, vi } from "vitest";
import { streamChat } from "@/lib/chat";
import { modelFor } from "@/lib/routing";
import { extractMemories, listMemories } from "@/lib/memory";

// Calls the real API (pnpm test:live) as smoke tests, on the small model:
// Claude Haiku 5.5 extracts, and the live config routes the reply to it too,
// so the run costs well under a cent.

// after() needs a Next.js request scope; here it keeps the callback for the
// test to run once the reply is read.
const pending: (() => unknown)[] = [];
vi.mock("next/server", () => ({
  after: (callback: () => unknown) => {
    pending.push(callback);
  },
}));

describe("memory, live", () => {
  test("extraction returns at least one fact about the person", async () => {
    const facts = await extractMemories(
      modelFor("extract"),
      {
        user: "I'm on the finance team and I want short answers. What's our refund limit?",
        assistant: "Support agents can approve refunds of up to $500.",
      },
      [],
    );
    console.log(facts);

    expect(facts.length).toBeGreaterThanOrEqual(1);
    expect(facts.every((fact) => /the person/i.test(fact.text))).toBe(true);
  });

  test("a real reply leaves at least one memory behind", async () => {
    const visitor = crypto.randomUUID();
    const result = await streamChat(
      [
        {
          id: "m1",
          role: "user",
          parts: [
            {
              type: "text",
              text: "I run payroll for the people team, and I like bullet points. What is 12 * 12?",
            },
          ],
        },
      ],
      { visitor },
    );
    if (!result.ok) throw new Error(result.error);
    await result.response.text();
    await Promise.all(pending.map((callback) => callback()));

    const memories = await listMemories(visitor);
    console.log(memories.map((entry) => `${entry.kind}: ${entry.text}`));
    expect(memories.length).toBeGreaterThanOrEqual(1);
  });
});
