import { NoObjectGeneratedError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listRequests } from "@/lib/requests";
import { MAX_LINE, voiceTurn } from "@/lib/voice";
import type { Turn } from "@/lib/voice-model";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

// One scripted reply, as JSON text, which Output.object parses.
function reply(value: object): GenerateResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: {
        total: 100,
        noCache: 100,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
  };
}

const report: Turn = {
  role: "caller",
  text: "The printer on the second floor jams on every page.",
};
const printer = {
  title: "Printer on the 2nd floor of the Lisbon office jams on every page",
  body: "The printer on the second floor jams on every page. It's in Lisbon.",
  team: "operations",
  priority: "high",
};

function prompt(model: MockLanguageModelV4, call: number): string {
  return JSON.stringify(model.doGenerateCalls[call].prompt);
}

beforeEach(async () => {
  await query("delete from requests");
});

describe("voiceTurn", () => {
  test("asks a question while it needs a detail, and files nothing", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({ say: "Which office is that printer in?", done: false }),
      ],
    });

    const result = await voiceTurn([report], model);

    expect(result).toEqual({
      say: "Which office is that printer in?",
      done: false,
    });
    expect(prompt(model, 0)).toContain(
      "Caller: The printer on the second floor jams on every page.",
    );
    expect(prompt(model, 0)).toContain("Ask at most 2 questions");
    expect(await listRequests()).toEqual([]);
  });

  test("files the request through intake once it knows enough, and says where it went", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ say: "Thanks.", done: true }), reply(printer)],
    });
    const turns: Turn[] = [
      report,
      { role: "workbot", text: "Which office is that printer in?" },
      { role: "caller", text: "Lisbon. We print on the 3rd floor meanwhile." },
    ];

    const result = await voiceTurn(turns, model);

    expect(result.done).toBe(true);
    expect(result.say).toBe(
      `Thanks. I've filed this for the Operations team as "${printer.title}". They'll follow up on it.`,
    );
    expect(result.request).toMatchObject({
      title: printer.title,
      team: "operations",
      priority: "high",
      status: "open",
    });
    expect((await listRequests()).map((request) => request.id)).toEqual([
      result.request?.id,
    ]);
    // Intake triaged the whole call.
    expect(prompt(model, 1)).toContain(
      "WorkBot: Which office is that printer in?\\nCaller: Lisbon. We print on the 3rd floor meanwhile.",
    );
  });

  test("files after its 2 questions without asking the model for another", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [reply(printer)] });
    const turns: Turn[] = [
      report,
      { role: "workbot", text: "Which office is that printer in?" },
      { role: "caller", text: "Lisbon." },
      { role: "workbot", text: "Can people print somewhere else?" },
      { role: "caller", text: "On the 3rd floor, but it's slow." },
    ];

    const result = await voiceTurn(turns, model);

    expect(model.doGenerateCalls).toHaveLength(1);
    expect(result.done).toBe(true);
    expect(result.request?.title).toBe(printer.title);
  });

  test("takes a blank line for an unreadable reply", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ say: "   ", done: false })],
    });

    await expect(voiceTurn([report], model)).rejects.toThrow(
      NoObjectGeneratedError,
    );
  });

  test("cuts a line that runs too long at its last sentence that fits", async () => {
    const long = `${"Sorry to hear that. ".repeat(16)}Which office is it in?`;
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ say: long, done: false })],
    });

    const { say } = await voiceTurn([report], model);

    expect(say.length).toBeLessThanOrEqual(MAX_LINE);
    expect(say).toMatch(/^Sorry to hear that\..*\.$/);
  });

  test("cuts a line of exclamations at its last one that fits", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ say: "Got it! ".repeat(40), done: false })],
    });

    const { say } = await voiceTurn([report], model);

    expect(say.length).toBeLessThanOrEqual(MAX_LINE);
    expect(say).toMatch(/!$/);
  });

  test("keeps a sentence that ends exactly at the limit", async () => {
    const first = `${"a".repeat(MAX_LINE - 1)}.`;
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ say: `${first} Next one.`, done: false })],
    });

    const { say } = await voiceTurn([report], model);

    expect(say).toBe(first);
  });
});
