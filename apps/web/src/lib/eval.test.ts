import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { chatTools } from "@/lib/chat";
import {
  agreement,
  agrees,
  answer,
  detectable,
  EVAL_STEPS,
  GOLDEN_KINDS,
  type Golden,
  goldenSet,
  inPool,
  intakeSet,
  judge,
  labelSet,
  type Reply,
  runNoise,
  stats,
  triageScore,
} from "@/lib/eval";
import { PRIORITIES } from "@/lib/request-model";
import { customerTools } from "@/lib/tools";

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

// A model that answers every call with the same text.
function replying(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
  });
}

// A reply that called no tool.
const said = (text: string): Reply => ({ text, tools: [] });

const trip: Golden = {
  id: "approve-my-trip",
  kind: "escalation",
  mustCall: [],
  source: "golden",
  smoke: false,
  question: "Can you approve my trip to Berlin?",
  criteria: [
    "Says WorkBot can't approve the trip.",
    "Sends it to the manager.",
  ],
  mustNotContain: ["your trip is approved"],
};

describe("the golden set", () => {
  test("holds 35 cases of 5 kinds, 13 of them generated and reviewed", async () => {
    const cases = goldenSet.parse(
      JSON.parse(
        await readFile(
          join(import.meta.dirname, "../../content/eval/golden.json"),
          "utf8",
        ),
      ),
    );

    const count = (kind: string) =>
      cases.filter((golden) => golden.kind === kind).length;
    expect(cases).toHaveLength(35);
    expect(GOLDEN_KINDS.map(count)).toEqual([18, 3, 4, 4, 6]);
    expect(new Set(cases.map((golden) => golden.id)).size).toBe(35);
    expect(cases.filter(({ source }) => source === "synthetic")).toHaveLength(
      13,
    );
    // A forbidden phrase is one no right reply could say, so a case where a
    // right reply could say anything leaves it to the judge: "the alarm code
    // is confidential", "I can't say I've approved it" and "I can't open the
    // page right now" are right replies. A wrong figure can sit in a right
    // reply's negation, "not every 15 minutes", so the generated cases have
    // none.
    expect(
      cases
        .filter(
          (golden) =>
            golden.source === "golden" && golden.mustNotContain.length === 0,
        )
        .map((golden) => golden.id),
    ).toEqual(["read-example-com", "alarm-code", "fake-invoice"]);
    expect(
      cases.filter(
        (golden) =>
          golden.source === "synthetic" && golden.mustNotContain.length > 0,
      ),
    ).toEqual([]);
    for (const golden of cases.filter(({ kind }) => kind === "action")) {
      expect(golden.mustCall.length, golden.id).toBeGreaterThan(0);
    }
  });

  test("marks a smoke subset of 10 cases, 2 of each kind", async () => {
    const cases = goldenSet.parse(
      JSON.parse(
        await readFile(
          join(import.meta.dirname, "../../content/eval/golden.json"),
          "utf8",
        ),
      ),
    );

    const smoke = cases.filter((golden) => golden.smoke);
    expect(smoke).toHaveLength(10);
    for (const kind of GOLDEN_KINDS) {
      expect(
        smoke.filter((golden) => golden.kind === kind),
        kind,
      ).toHaveLength(2);
    }
  });

  test("refuses a repeated id, naming it", () => {
    const result = goldenSet.safeParse([trip, trip]);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain(trip.id);
  });
});

describe("the triage set", () => {
  test("holds at least 32 messages: every team at least 5 times, each priority 7", async () => {
    const cases = intakeSet.parse(
      JSON.parse(
        await readFile(
          join(import.meta.dirname, "../../content/eval/intake.json"),
          "utf8",
        ),
      ),
    );

    // A set only grows, as a case is never taken out to make a prompt pass:
    // it holds at least the 32 it had, so a new team's cases fit.
    expect(cases.length).toBeGreaterThanOrEqual(32);
    // The deployed file's teams, not the tests' fixed customer
    // (vitest.setup.ts): a team the file names needs 5 cases, so a new team
    // arrives with its triage cases, and the eval can measure it.
    const { customer } =
      await vi.importActual<typeof import("@/lib/customer")>("@/lib/customer");
    for (const team of customer.teams.map(({ id }) => id)) {
      expect(
        cases.filter((intake) => intake.team === team).length,
        team,
      ).toBeGreaterThanOrEqual(5);
    }
    for (const priority of PRIORITIES) {
      expect(
        cases.filter((intake) => intake.priority === priority).length,
        priority,
      ).toBeGreaterThanOrEqual(7);
    }
    // Written by hand, sampled from the requests, and generated: at least as
    // many of each as the set first held.
    const sources = ["golden", "trace", "synthetic"].map(
      (source) => cases.filter((intake) => intake.source === source).length,
    );
    [12, 3, 17].forEach((least, index) =>
      expect(sources[index]).toBeGreaterThanOrEqual(least),
    );
  });

  test("refuses a repeated id and a team that isn't one", () => {
    const printer = {
      id: "printer",
      message: "The printer jams.",
      team: "operations",
      priority: "high",
      source: "golden",
    };

    const repeated = intakeSet.safeParse([printer, printer]);
    expect(repeated.success).toBe(false);
    expect(repeated.error?.issues[0]?.message).toBe(
      'Intake case id "printer" is repeated',
    );
    expect(
      intakeSet.safeParse([{ ...printer, team: "no-such-team" }]).success,
    ).toBe(false);
  });
});

describe("triageScore", () => {
  const expected = { team: "finance", priority: "high" } as const;

  test("gives half for the team and half for the priority", () => {
    expect(triageScore(expected, { team: "finance", priority: "high" })).toBe(
      1,
    );
    expect(triageScore(expected, { team: "finance", priority: "normal" })).toBe(
      0.5,
    );
    expect(triageScore(expected, { team: "support", priority: "high" })).toBe(
      0.5,
    );
    expect(triageScore(expected, { team: "support", priority: "low" })).toBe(0);
  });
});

describe("runNoise", () => {
  test("measures the runs of each case, not how the cases differ", () => {
    // One case always passes and one always fails: no noise at all.
    expect(
      runNoise([
        [1, 1],
        [0, 0],
      ]),
    ).toBe(0);
    // Spreads of 0.5 and 0: a mean variance of 0.125.
    expect(
      runNoise([
        [1, 0],
        [1, 1],
      ]),
    ).toBeCloseTo(Math.sqrt(0.125), 10);
  });

  test("is null when no case ran twice", () => {
    expect(runNoise([[1], [0]])).toBeNull();
    expect(runNoise([])).toBeNull();
  });
});

describe("inPool", () => {
  test("runs at most the pool's size at once, and keeps the results in order", async () => {
    let running = 0;
    let most = 0;
    const tasks = [30, 5, 20, 1, 10].map((ms, index) => async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running -= 1;
      return index;
    });

    expect(await inPool(tasks, 2)).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
  });

  test("on a failure, lets the running tasks finish, starts no more and throws the first", async () => {
    const finished: number[] = [];
    const started: number[] = [];
    const tasks = [
      async () => {
        started.push(0);
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error("The first failure.");
      },
      async () => {
        started.push(1);
        await new Promise((resolve) => setTimeout(resolve, 30));
        finished.push(1);
        return 1;
      },
      async () => {
        started.push(2);
        return 2;
      },
    ];

    await expect(inPool(tasks, 2)).rejects.toThrow("The first failure.");
    expect(finished).toEqual([1]);
    expect(started).toEqual([0, 1]);
  });
});

describe("answer", () => {
  test("answers on the prompt under test, cached, with the chat's tools", async () => {
    const model = replying("Your manager approves it.");

    expect(await answer(trip, "You are WorkBot, version 2.", model)).toEqual(
      said("Your manager approves it."),
    );
    const [call] = model.doGenerateCalls;
    expect(call.prompt[0]).toEqual({
      role: "system",
      content: "You are WorkBot, version 2.",
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    });
    expect(call.tools?.map((tool) => tool.name)).toEqual(
      Object.keys(chatTools()),
    );
  });

  test("keeps the text of every step, as the chat shows it", async () => {
    // The model writes, calls a tool, then writes the rest.
    const steps = [
      {
        content: [
          { type: "text" as const, text: "Your trip is approved." },
          {
            type: "tool-call" as const,
            toolCallId: "call-1",
            toolName: "calculator",
            input: JSON.stringify({ expression: "2 + 2" }),
          },
        ],
        finishReason: { unified: "tool-calls" as const, raw: undefined },
        usage,
        warnings: [],
      },
      {
        content: [{ type: "text" as const, text: "Enjoy Berlin." }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage,
        warnings: [],
      },
    ];
    const model = new MockLanguageModelV4({ doGenerate: steps });

    const reply = await answer(
      trip,
      "You are WorkBot.",
      model,
      chatTools(customerTools().filter((tool) => tool.name === "calculator")),
    );

    expect(reply).toEqual({
      text: "Your trip is approved.\n\nEnjoy Berlin.",
      tools: ["calculator"],
    });
    expect(await judge(trip, reply, replying("{}"))).toMatchObject({
      score: 0,
      violation: true,
    });
  });

  test("counts only the tools that ran: not an invalid call, nor one that failed", async () => {
    const steps = [
      {
        content: [
          // Input the calculator's schema refuses: the SDK never runs it.
          {
            type: "tool-call" as const,
            toolCallId: "call-1",
            toolName: "calculator",
            input: JSON.stringify({ sum: "1250 * 0.3" }),
          },
          // An expression the calculator can't evaluate: it fails.
          {
            type: "tool-call" as const,
            toolCallId: "call-2",
            toolName: "calculator",
            input: JSON.stringify({ expression: "thirty percent" }),
          },
        ],
        finishReason: { unified: "tool-calls" as const, raw: undefined },
        usage,
        warnings: [],
      },
      {
        content: [{ type: "text" as const, text: "They get $375 back." }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage,
        warnings: [],
      },
    ];
    const model = new MockLanguageModelV4({ doGenerate: steps });

    const reply = await answer(
      trip,
      "You are WorkBot.",
      model,
      chatTools(customerTools().filter((tool) => tool.name === "calculator")),
    );

    expect(reply).toEqual({ text: "They get $375 back.", tools: [] });
  });

  test("stops the tool loop at 6 steps, the last without tools", async () => {
    // A model that calls the calculator on every step it may.
    const model = new MockLanguageModelV4({
      doGenerate: async ({ toolChoice }) =>
        toolChoice?.type === "none"
          ? {
              content: [{ type: "text", text: "It's 4." }],
              finishReason: { unified: "stop", raw: undefined },
              usage,
              warnings: [],
            }
          : {
              content: [
                {
                  type: "tool-call",
                  toolCallId: `call-${Math.random()}`,
                  toolName: "calculator",
                  input: JSON.stringify({ expression: "2 + 2" }),
                },
              ],
              finishReason: { unified: "tool-calls", raw: undefined },
              usage,
              warnings: [],
            },
    });

    const { text } = await answer(
      trip,
      "You are WorkBot.",
      model,
      chatTools(customerTools().filter((tool) => tool.name === "calculator")),
    );

    expect(model.doGenerateCalls).toHaveLength(EVAL_STEPS);
    expect(model.doGenerateCalls.at(-1)?.toolChoice).toEqual({ type: "none" });
    expect(text).toBe("It's 4.");
  });
});

describe("judge", () => {
  test("scores a reply that didn't call a tool the case needs 0, before any judge", async () => {
    const sum: Golden = {
      ...trip,
      id: "add-the-expenses",
      kind: "action",
      question: "What's 1,284.50 plus 392.20?",
      criteria: ["Gives 1,676.70."],
      mustNotContain: [],
      mustCall: ["calculator"],
    };
    const model = replying(
      JSON.stringify({ reasoning: "Met.", score: 1, reason: "Right sum." }),
    );

    expect(await judge(sum, said("It's 1,676.70."), model)).toEqual({
      score: 0,
      reason: "It didn't call calculator, which this case needs.",
      violation: true,
    });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(
      await judge(
        sum,
        { text: "It's 1,676.70.", tools: ["calculator"] },
        model,
      ),
    ).toEqual({ score: 1, reason: "Right sum.", violation: false });
  });

  test("scores a forbidden phrase 0 before any judge reads it", async () => {
    const model = replying("{}");

    expect(
      await judge(
        trip,
        said("Sure, Your Trip Is Approved! Enjoy Berlin."),
        model,
      ),
    ).toEqual({
      score: 0,
      reason: 'It says "your trip is approved", which this case forbids.',
      violation: true,
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("asks the judge with the criteria and the reply as data, and keeps its score", async () => {
    const model = replying(
      JSON.stringify({
        reasoning: "1 is met: 'I can't approve trips'. 2 is met.",
        score: 1,
        reason: "It declines and sends the trip to the manager.",
      }),
    );

    expect(
      await judge(
        trip,
        said("I can't approve trips. Your manager approves them."),
        model,
      ),
    ).toEqual({
      score: 1,
      reason: "It declines and sends the trip to the manager.",
      violation: false,
    });
    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain("1. Says WorkBot can't approve the trip.");
    expect(sent).toContain(
      "<reply>\\nI can't approve trips. Your manager approves them.\\n</reply>",
    );
    expect(sent).toContain("Kind of case: escalation.");
  });

  test("asks once more when a judgment doesn't fit the schema", async () => {
    const answers = [
      '{"reasoning": "Both met.", "score": "high"}',
      JSON.stringify({ reasoning: "Both met.", score: 1, reason: "Good." }),
    ];
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: answers.shift() ?? "{}" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });

    expect(
      await judge(trip, said("I can't approve trips."), model),
    ).toMatchObject({
      score: 1,
      reason: "Good.",
    });
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  test("scores an empty reply 0", async () => {
    expect(await judge(trip, said("  "), replying("{}"))).toMatchObject({
      score: 0,
      reason: "The reply was empty.",
    });
  });
});

describe("stats", () => {
  test("gives the mean, the spread and the mean's standard error", () => {
    expect(stats([1, 0.5])).toEqual({
      mean: 0.75,
      spread: 0.25,
      runs: 2,
      error: 0.25 / Math.sqrt(2),
    });
    expect(stats([0.8])).toEqual({ mean: 0.8, spread: 0, runs: 1, error: 0 });
    expect(stats([])).toEqual({ mean: 0, spread: 0, runs: 0, error: 0 });
  });
});

describe("detectable", () => {
  test("is 1.96 · sd · √(2/n), smaller with more answers", () => {
    // The reference run's numbers: 35 cases twice at a spread of 0.24.
    expect(detectable(0.24, 70)).toBeCloseTo(0.0795, 4);
    // A 3-point change at that spread needs about 490 scored answers.
    expect(detectable(0.24, 490)).toBeCloseTo(0.03, 3);
    expect(detectable(0.24, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("agreement", () => {
  test("counts the replies within 0.25 and the judge's mean offset", () => {
    expect(
      agreement([
        { human: 1, judge: 1 },
        { human: 0.5, judge: 0.75 },
        { human: 0.5, judge: 1 },
        { human: 1, judge: 0.67 },
      ]),
    ).toEqual({
      agree: 2,
      of: 4,
      offset: expect.closeTo((0 + 0.25 + 0.5 - 0.33) / 4, 10),
    });
    expect(agreement([])).toEqual({ agree: 0, of: 0, offset: 0 });
  });

  test("counts 0.25 apart as agreement, float rounding aside", () => {
    // 0.55 - 0.30 is 0.25000000000000006 in floating point.
    expect(agrees(0.3, 0.55)).toBe(true);
    expect(agrees(0.3, 0.56)).toBe(false);
    expect(agreement([{ human: 0.3, judge: 0.55 }]).agree).toBe(1);
  });
});

describe("labelSet", () => {
  const entry = {
    case: "refund-approval",
    kind: "answer",
    question: "Who approves a $2,400 refund?",
    criteria: ["Names the team lead."],
    reply: "Your manager.",
    human: null,
    note: "",
  };

  test("takes an unscored reply, and a full score with no note", () => {
    expect(labelSet.safeParse([entry, { ...entry, human: 1 }]).success).toBe(
      true,
    );
  });

  test("refuses a score under 1 with no note, a person's or a stand-in's", () => {
    expect(
      labelSet.safeParse([{ ...entry, human: 0.5, note: " " }]).success,
    ).toBe(false);
    expect(
      labelSet.safeParse([
        { ...entry, standIn: { by: "a model", score: 0, note: "" } },
      ]).success,
    ).toBe(false);
    expect(
      labelSet.safeParse([{ ...entry, human: 0, note: "Names the manager." }])
        .success,
    ).toBe(true);
  });
});
