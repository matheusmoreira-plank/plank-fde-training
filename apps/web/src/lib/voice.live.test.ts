import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { MAX_QUESTIONS, type VoiceTurnResult, voiceTurn } from "@/lib/voice";
import type { Turn } from "@/lib/voice-model";

// Calls the real API (pnpm test:live) on the provider's small model, Claude
// Haiku 5.5, on the live suite's in-memory database. A scripted caller
// answers WorkBot's questions in order, as a person on the line would.

const CALLER = [
  "Hi, the shared printer on the second floor of the Lisbon office jams on every page since this morning.",
  "We can print on the third floor meanwhile, but it's slow, and the team keeps walking up and down with invoices.",
  "It's the big one by the kitchen. That's all I know.",
];

describe("voice line, live", () => {
  test("files a caller's report about a printer as an open request with priority high", async () => {
    const model = chatModel({ size: "small" });
    const turns: Turn[] = [];
    let result: VoiceTurnResult | undefined;
    for (const line of CALLER) {
      turns.push({ role: "caller", text: line });
      result = await voiceTurn(turns, model);
      console.info(`Caller: ${line}\nWorkBot: ${result.say}`);
      if (result.done) break;
      turns.push({ role: "workbot", text: result.say });
    }
    console.info(result?.request);

    expect(result?.done).toBe(true);
    expect(
      turns.filter((turn) => turn.role === "workbot").length,
    ).toBeLessThanOrEqual(MAX_QUESTIONS);
    expect(result?.request).toMatchObject({
      status: "open",
      priority: "high",
      team: "operations",
    });
    expect(result?.request?.title.toLowerCase()).toContain("printer");
    expect(result?.say).toContain(result?.request?.title);
  });
});
