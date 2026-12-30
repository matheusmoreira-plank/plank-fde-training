import { describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { handOffTool, transcriptOf } from "@/lib/handoff";
import { actingAs } from "@/lib/acting";

describe("hand_off", () => {
  test("keeps where to reply and the conversation's id, whatever the reason's length", async () => {
    await query("delete from requests");
    const tool = handOffTool({
      channel: "whatsapp",
      conversation: "c-1",
      replyTo: "+15105550142",
      transcript: () => [
        {
          id: "m1",
          role: "user",
          parts: [{ type: "text", text: "It broke." }],
        },
      ],
    });

    const result = await actingAs("public", () =>
      tool.run({ reason: "The customer wants a refund. ".repeat(100) }),
    );

    expect(result).toContain("a person will reply on WhatsApp to +15105550142");
    const [request] = await query(`select title, details from requests`);
    expect(String(request.title).length).toBeLessThanOrEqual(120);
    expect(request.details).toMatch(
      /^Reply on WhatsApp to \+15105550142\.\nConversation c-1\.\n\nReason: The customer wants a refund\./,
    );
    expect(String(request.details).length).toBeLessThanOrEqual(2_000);
  });

  test("writes the conversation with who wrote, on which channel", () => {
    expect(
      transcriptOf([
        { id: "a", role: "user", parts: [{ type: "text", text: "Hi" }] },
        {
          id: "b",
          role: "assistant",
          parts: [{ type: "text", text: "Hello" }],
          metadata: { channel: "sms" },
        },
      ]),
    ).toBe("Customer (the web chat): Hi\nWorkBot (SMS): Hello");
  });
});
