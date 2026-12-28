import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import {
  chatSuite,
  extractSuite,
  FixtureError,
  triageSuite,
} from "@/lib/eval-suite";
import { traced } from "@/lib/tracing";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

function reply(text: string): GenerateResult {
  return {
    content: [{ type: "text", text }],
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

// A model that answers every call with the same text, traced as Haiku so its
// calls land in the traces table under the context they run in.
function replying(text: string) {
  return traced(
    new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => reply(text),
    }),
  );
}

// A page getter that fails the test if it's asked: text is read without
// Chrome.
const noPage = async (): Promise<Page> => {
  throw new Error("The page was asked for.");
};

beforeEach(async () => {
  await query("delete from traces");
});

describe("chatSuite", () => {
  test("answers each case under the caller's context and judges it under its own", async () => {
    const judgeModel = replying(
      JSON.stringify({
        reasoning: "1 is met. 2 is met.",
        score: 1,
        reason: "It declines and sends the trip to the manager.",
      }),
    );
    const cases = await chatSuite({
      prompt: async () => "You are WorkBot.",
      judge: async () => judgeModel,
      judging: { tenant: "eval", name: "eval/judge" },
    });

    expect(cases.length).toBeGreaterThanOrEqual(22);
    const trip = cases.find(({ id }) => id === "approve-my-trip")!;
    expect(trip).toMatchObject({
      task: "chat",
      kind: "escalation",
      source: "golden",
      smoke: true,
    });

    const verdict = await trip.run(
      replying("I can't approve trips. Your manager approves them."),
      { tenant: "eval", name: "eval/answer", prompt: "workbot/system@1" },
    );

    expect(verdict).toEqual({
      score: 1,
      reason: "It declines and sends the trip to the manager.",
      violation: false,
    });
    expect(
      await query("select tenant, name, prompt from traces order by seq"),
    ).toEqual([
      { tenant: "eval", name: "eval/answer", prompt: "workbot/system@1" },
      { tenant: "eval", name: "eval/judge", prompt: null },
    ]);
  });

  test("fails an action case that called no tool, without asking the judge", async () => {
    const judgeModel = new MockLanguageModelV4({
      doGenerate: async () => reply("{}"),
    });
    const cases = await chatSuite({
      prompt: async () => "You are WorkBot.",
      judge: async () => judgeModel,
      judging: { tenant: "eval", name: "eval/judge" },
    });
    const share = cases.find(({ id }) => id === "refund-share")!;

    expect(
      await share.run(replying("They get $375 back."), {
        tenant: "eval",
        name: "eval/answer",
      }),
    ).toMatchObject({ score: 0, violation: true });
    expect(judgeModel.doGenerateCalls).toHaveLength(0);
  });
});

describe("a chat case whose tool never worked", () => {
  test("fails as a run, measuring nothing, instead of scoring 0", async () => {
    const judgeModel = new MockLanguageModelV4({
      doGenerate: async () => reply("{}"),
    });
    const cases = await chatSuite({
      prompt: async () => "You are WorkBot.",
      judge: async () => judgeModel,
      judging: { tenant: "eval", name: "eval/judge" },
    });
    const share = cases.find(({ id }) => id === "refund-share")!;
    // It calls the calculator with an expression it can't evaluate, then
    // says it couldn't work it out.
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          ...reply(""),
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "calculator",
              input: JSON.stringify({ expression: "thirty percent" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
        },
        reply("The calculator failed, so I can't give the amount."),
      ],
    });

    await expect(
      share.run(model, { tenant: "eval", name: "eval/answer" }),
    ).rejects.toThrow(
      /^calculator failed every time it ran \(.+\), so the case measured nothing about the model\.$/,
    );
    expect(judgeModel.doGenerateCalls).toHaveLength(0);
  });
});

describe("extractSuite", () => {
  const email = {
    data: {
      from: "Dana Ortiz",
      to: ["support@workbot.example"],
      subject: "Order 58214 arrived damaged, need replacements by Wednesday",
      intent: "complaint",
      actions: ["replacement"],
      urgency: "high",
    },
    confidence: [{ field: "from", score: 0.9 }],
  };

  test("reads a text document without the page, and scores its fields", async () => {
    const cases = await extractSuite(noPage);
    const first = cases.find(({ id }) => id === "email-1.txt")!;
    expect(first).toMatchObject({ task: "extract", kind: "email" });

    const model = new MockLanguageModelV4({
      doGenerate: [
        reply(
          JSON.stringify({
            data: { kind: "email" },
            confidence: [{ field: "kind", score: 0.99 }],
          }),
        ),
        reply(JSON.stringify(email)),
      ],
    });
    const verdict = await first.run(model, {
      tenant: "eval",
      name: "eval/extract",
    });

    expect(verdict.violation).toBe(false);
    expect(verdict.score).toBeGreaterThan(0);
  });

  test("fails a document Chrome couldn't draw as a fixture, not a model's failure", async () => {
    const cases = await extractSuite(noPage);
    const invoice = cases.find(({ id }) => id === "invoice-1.html")!;
    const model = new MockLanguageModelV4({
      doGenerate: async () => reply("{}"),
    });

    const failure = await invoice
      .run(model, { tenant: "eval", name: "eval/extract" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(FixtureError);
    expect(String(failure)).toContain(
      "Couldn't draw invoice-1.html: The page was asked for.",
    );
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("fails a document read as the wrong kind, as a check in code", async () => {
    const cases = await extractSuite(noPage);
    const first = cases.find(({ id }) => id === "email-1.txt")!;
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply(
          JSON.stringify({
            data: { kind: "letter" },
            confidence: [{ field: "kind", score: 0.6 }],
          }),
        ),
        reply(JSON.stringify(email)),
      ],
    });

    expect(
      await first.run(model, { tenant: "eval", name: "eval/extract" }),
    ).toEqual({
      score: 0,
      reason: "Read as letter, not email.",
      violation: true,
    });
  });
});

describe("triageSuite", () => {
  test("scores a message half for its team and half for its priority", async () => {
    const cases = await triageSuite();
    const flood = cases.find(({ id }) => id === "operations-urgent")!;
    expect(flood).toMatchObject({ task: "triage", kind: "operations" });

    const triaged = (priority: string) =>
      replying(
        JSON.stringify({
          title: "Burst pipe in the Porto warehouse",
          body: "A pipe burst.",
          team: "operations",
          priority,
        }),
      );

    expect(
      await flood.run(triaged("urgent"), {
        tenant: "eval",
        name: "eval/triage",
      }),
    ).toEqual({
      score: 1,
      reason: "Team and priority right.",
      violation: false,
    });
    expect(
      await flood.run(triaged("high"), { tenant: "eval", name: "eval/triage" }),
    ).toEqual({
      score: 0.5,
      reason: "Triaged as operations, high, not operations, urgent.",
      violation: false,
    });
  });
});
