import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { summarize } from "@/lib/context";

// Calls the real API (pnpm test:live) on the small model, Claude Haiku 5.5,
// so the run costs well under a cent.

describe("context, live", () => {
  test("summarizes 3 messages in under 150 words, keeping their facts", async () => {
    const summary = await summarize(chatModel({ size: "small" }), [
      {
        id: "u1",
        role: "user",
        parts: [
          {
            type: "text",
            text: "I'm writing the Friday newsletter about Lisbon's trams, and it's due Thursday at 5 pm.",
          },
        ],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "text",
            text: "Got it: a newsletter piece on Lisbon's trams, due Thursday at 5 pm. Which lines should it cover?",
          },
        ],
      },
      {
        id: "u2",
        role: "user",
        parts: [
          {
            type: "text",
            text: "Lead with line 28, from Martim Moniz to Campo de Ourique, and leave out the funiculars.",
          },
        ],
      },
    ]);
    console.log(summary);

    expect(summary.split(/\s+/).length).toBeLessThan(150);
    expect(summary).toMatch(/28/);
    expect(summary).toMatch(/Thursday/);
  });
});
