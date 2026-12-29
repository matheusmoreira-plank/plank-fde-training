import { describe, expect, test, vi } from "vitest";
import {
  anthropic,
  type Completion,
  type Provider,
  type Usage,
} from "@/lib/providers";
import { research, type ResearchEvents } from "@/lib/research";

// OpenAI's provider, scripted: the models it was asked for, and an answer
// for each step. A route can put a step on it while the session is on
// Anthropic's.
const openai = vi.hoisted(() => ({ asked: [] as string[], hasKey: true }));
// Whether Anthropic's provider says it has its key: no, as the offline
// tests run, unless a test says so.
const keys = vi.hoisted(() => ({ anthropic: false }));
vi.mock("@/lib/providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/providers")>();
  const scriptedOpenAI = (): Provider => ({
    name: "openai",
    models: [{ id: "gpt-6-luna", price: { input: 1, output: 1 } }],
    small: "gpt-6-luna",
    efforts: [],
    hasKey: openai.hasKey,
    async stream(completion, events) {
      openai.asked.push(completion.model);
      events.text(
        completion.system.includes("You plan the research")
          ? '{"policies": ["customer-refunds"], "searches": []}'
          : completion.system.includes("You read one source")
            ? "- Up to $500: any support agent."
            : "A support agent can refund up to $500 [1].",
      );
      return [{ inputTokens: 100, outputTokens: 10 }];
    },
  });
  return {
    ...actual,
    providers: {
      anthropic: (options?: Parameters<typeof actual.anthropic>[0]) => ({
        ...actual.anthropic(options),
        hasKey: keys.anthropic,
      }),
      openai: scriptedOpenAI,
    },
  };
});

const models = { small: "small-model", large: "large-model" };
const usage: Usage[] = [{ inputTokens: 100, outputTokens: 10 }];

type Step = "plan" | "extract" | "write";

function stepOf(completion: Completion): Step {
  if (completion.system.includes("You plan the research")) return "plan";
  if (completion.system.includes("You read one source")) return "extract";
  return "write";
}

// A scripted answer: its text, or a slower text, or a failure.
type Answer = string | { text: string; delayMs: number } | Error;

// A provider that answers each step from a script and records every call.
function scripted(answers: Partial<Record<Step, Answer[]>>) {
  const calls: { step: Step; model: string; completion: Completion }[] = [];
  const provider: Provider = {
    name: "anthropic",
    models: [],
    small: "claude-haiku-5-5",
    efforts: [],
    async stream(completion, events) {
      const step = stepOf(completion);
      calls.push({ step, model: completion.model, completion });
      const answer = answers[step]?.shift();
      if (answer === undefined) throw new Error(`No scripted ${step} answer.`);
      if (answer instanceof Error) throw answer;
      const reply = typeof answer === "string" ? answer : answer.text;
      if (typeof answer !== "string") {
        await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
      }
      for (const word of reply.split(/(?<= )/)) events.text(word);
      return usage;
    },
  };
  return { provider, calls };
}

function recorder() {
  const steps: string[] = [];
  const spent: string[] = [];
  // The calls that failed, with what they threw.
  const failed: { model: string; error: unknown }[] = [];
  let text = "";
  const on: ResearchEvents = {
    step: (message) => steps.push(message),
    text: (delta) => {
      text += delta;
    },
    spend: (model, _usage, error) => {
      if (error === undefined) spent.push(model);
      else failed.push({ model, error });
    },
  };
  return { on, steps, spent, failed, text: () => text };
}

const refundPlan =
  '{"policies": ["customer-refunds"], "searches": ["refund law"]}';

describe("research", () => {
  test("refuses a route on a provider with no key before the plan", async () => {
    const { provider, calls } = scripted({ plan: [refundPlan] });
    openai.asked.length = 0;
    openai.hasKey = false;
    await expect(
      research("Refund limit?", provider, recorder().on, {
        models: { small: "small-model", large: "gpt-6-luna" },
      }),
    ).rejects.toThrow("gpt-6-luna runs on openai, whose key isn't set");
    // Nothing was paid for: no plan on the session, nothing on OpenAI.
    expect(calls).toEqual([]);
    expect(openai.asked).toEqual([]);
    openai.hasKey = true;
  });

  test("refuses a run whose session provider has no key before the plan", async () => {
    // The plan on OpenAI, with its key; the rest on the session's Anthropic,
    // made with an empty key.
    openai.asked.length = 0;
    await expect(
      research("Refund limit?", anthropic({ apiKey: "" }), recorder().on, {
        models: { small: "gpt-6-luna", large: "claude-opus-5-5" },
      }),
    ).rejects.toThrow("claude-opus-5-5 runs on anthropic, whose key isn't set");
    expect(openai.asked).toEqual([]);
  });

  test("runs a step on the provider whose list holds its model", async () => {
    // The session is on Anthropic; the routes put every step on OpenAI.
    const { provider, calls } = scripted({});
    openai.asked.length = 0;
    const { answer } = await research(
      "Refund limit?",
      provider,
      recorder().on,
      { models: { small: "gpt-6-luna", large: "gpt-6-luna" } },
    );
    expect(answer).toContain("$500 [1]");
    expect(calls).toEqual([]);
    expect(openai.asked).toEqual(["gpt-6-luna", "gpt-6-luna", "gpt-6-luna"]);
  });

  test("hands a step whose models are down to the next of its route", async () => {
    // The plan's route: Haiku, Opus on the same session, then OpenAI's
    // small model. Both Anthropic models answer 529; OpenAI's plans.
    const overloaded = Object.assign(new Error("Overloaded"), { status: 529 });
    const { provider, calls } = scripted({
      plan: [overloaded, overloaded],
      extract: ["- Up to $500: any support agent."],
      write: ["A support agent can refund up to $500 [1]."],
    });
    openai.asked.length = 0;
    const record = recorder();
    const { answer } = await research("Refund limit?", provider, record.on);
    expect(answer).toContain("$500 [1]");
    // The research route puts Haiku first too (Day 26), so it reads and
    // writes.
    expect(calls.map((call) => [call.step, call.model])).toEqual([
      ["plan", "claude-haiku-5-5"],
      ["plan", "claude-opus-5-5"],
      ["extract", "claude-haiku-5-5"],
      ["write", "claude-haiku-5-5"],
    ]);
    expect(openai.asked).toEqual(["gpt-6-luna"]);
    expect(record.failed.map((entry) => entry.model)).toEqual([
      "claude-haiku-5-5",
      "claude-opus-5-5",
    ]);
  });

  test("checks a fallback's key on the session that will run it", async () => {
    // The environment has no Anthropic key, but the session's provider can
    // run Opus, so Opus stands next behind Haiku, before OpenAI's model.
    keys.anthropic = false;
    const overloaded = Object.assign(new Error("Overloaded"), { status: 529 });
    const { provider, calls } = scripted({
      plan: [overloaded, refundPlan],
      extract: ["- Up to $500: any support agent."],
      write: ["A support agent can refund up to $500 [1]."],
    });
    openai.asked.length = 0;
    await research("Refund limit?", provider, recorder().on);
    expect(calls.map((call) => [call.step, call.model])).toEqual([
      ["plan", "claude-haiku-5-5"],
      ["plan", "claude-opus-5-5"],
      ["extract", "claude-haiku-5-5"],
      ["write", "claude-haiku-5-5"],
    ]);
    expect(openai.asked).toEqual([]);
  });

  test("runs a step on its first model alone with FALLBACK off", async () => {
    vi.stubEnv("FALLBACK", "off");
    vi.resetModules();
    const { research } = await import("@/lib/research");
    const overloaded = Object.assign(new Error("Overloaded"), { status: 529 });
    const { provider, calls } = scripted({ plan: [overloaded] });
    openai.asked.length = 0;
    await expect(
      research("Refund limit?", provider, recorder().on),
    ).rejects.toThrow("Overloaded");
    expect(calls.map((call) => call.model)).toEqual(["claude-haiku-5-5"]);
    expect(openai.asked).toEqual([]);
    vi.unstubAllEnvs();
  });

  test("reports a rehearsed outage, and the next model answers", async () => {
    vi.stubEnv("OUTAGE", "claude-haiku-5-5");
    vi.resetModules();
    const { research } = await import("@/lib/research");
    const { provider, calls } = scripted({
      plan: [refundPlan],
      extract: ["- Up to $500: any support agent."],
      write: ["A support agent can refund up to $500 [1]."],
    });
    const record = recorder();
    await research("Refund limit?", provider, record.on);
    // Haiku was never called: its failure is reported at each step, as the
    // plan's route and the research route both put it first, and Opus
    // answered each.
    expect(calls.map((call) => [call.step, call.model])).toEqual([
      ["plan", "claude-opus-5-5"],
      ["extract", "claude-opus-5-5"],
      ["write", "claude-opus-5-5"],
    ]);
    expect(record.failed).toEqual(
      Array.from({ length: 3 }, () => ({
        model: "claude-haiku-5-5",
        error: expect.objectContaining({
          message: "Simulated outage of claude-haiku-5-5",
        }),
      })),
    );
    vi.unstubAllEnvs();
  });

  test("keeps the failure of an answer that has started to stream", async () => {
    const overloaded = Object.assign(new Error("Overloaded"), { status: 529 });
    const { provider } = scripted({
      plan: [refundPlan],
      extract: ["- Up to $500: any support agent."],
    });
    const stream = provider.stream.bind(provider);
    provider.stream = async (completion, events) => {
      if (stepOf(completion) !== "write") return stream(completion, events);
      events.text("A support agent ");
      throw overloaded;
    };
    openai.asked.length = 0;
    await expect(
      research("Refund limit?", provider, recorder().on),
    ).rejects.toThrow("Overloaded");
    // The answer was on the page: no other model wrote it again.
    expect(openai.asked).toEqual([]);
  });

  test("runs the 4 steps, each on its model, and cites the sources", async () => {
    const { provider, calls } = scripted({
      plan: [refundPlan],
      extract: ["- Up to $500: any support agent."],
      write: ["A support agent can refund up to $500 [1]."],
    });
    const record = recorder();

    const { answer, sources } = await research(
      "How much can a support agent refund?",
      provider,
      record.on,
      { models, braveKey: undefined },
    );

    expect(record.steps).toEqual([
      "Planning with small-model",
      "Reading 1 policy (no Brave Search key, so 1 web search skipped)",
      "Extracting facts from 1 source with large-model",
      "Writing the answer with large-model",
    ]);
    expect(calls.map((call) => [call.step, call.model])).toEqual([
      ["plan", "small-model"],
      ["extract", "large-model"],
      ["write", "large-model"],
    ]);
    expect(record.spent).toEqual(["small-model", "large-model", "large-model"]);
    expect(sources.map((source) => source.location)).toEqual([
      "content/knowledge/policies/customer-refunds.md",
    ]);
    // The extraction reads the policy itself, under its number.
    const extraction = calls[1].completion.messages[0].content;
    expect(extraction).toContain(
      "Source [1]: Customer refunds (content/knowledge/policies/customer-refunds.md)",
    );
    expect(extraction).toContain("Up to $500: any support agent.");
    // The writer gets the notes under the same number.
    expect(calls[2].completion.messages[0].content).toContain(
      "[1] Customer refunds (content/knowledge/policies/customer-refunds.md)\n- Up to $500: any support agent.",
    );
    const expected =
      "A support agent can refund up to $500 [1].\n\nSources\n[1] Customer refunds, content/knowledge/policies/customer-refunds.md";
    expect(answer).toBe(expected);
    expect(record.text()).toBe(expected);
  });

  test("retries a plan that isn't valid JSON once, with the error", async () => {
    const { provider, calls } = scripted({
      plan: ["Sure, I'd check the refunds policy.", refundPlan],
      extract: ["- Up to $500."],
      write: ["Up to $500 [1]."],
    });

    await research("Refund limit?", provider, recorder().on, { models });

    const plans = calls.filter((call) => call.step === "plan");
    expect(plans).toHaveLength(2);
    expect(plans[1].completion.messages.slice(1)).toEqual([
      { role: "assistant", content: "Sure, I'd check the refunds policy." },
      {
        role: "user",
        content:
          "That plan isn't valid: it isn't JSON. Reply with the JSON only.",
      },
    ]);
  });

  test("throws with the model's text when the retry fails too", async () => {
    const { provider, calls } = scripted({
      plan: [
        '{"policies": ["pets"], "searches": []}',
        '{"policies": ["office-pets"], "searches": []}',
      ],
    });

    await expect(
      research("Can I bring my dog?", provider, recorder().on, { models }),
    ).rejects.toThrow(
      /wasn't valid twice .*The model wrote: \{"policies": \["office-pets"\]/,
    );
    expect(calls.map((call) => call.step)).toEqual(["plan", "plan"]);
  });

  test("reads a page once when two searches lead to it, and keeps the numbers consecutive", async () => {
    const { provider, calls } = scripted({
      plan: [
        '{"policies": ["customer-refunds"], "searches": ["refund law", "refund rules", "chargebacks"]}',
      ],
      extract: ["- Policy fact.", "- Law fact.", "- Chargeback fact."],
      write: ["Facts [2][3]."],
    });
    const search = vi.fn(async (query: string) => [
      {
        title: `${query} result`,
        url:
          query === "chargebacks"
            ? "https://example.com/chargebacks"
            : "https://example.com/shared",
        snippet: `Snippet about ${query}.`,
      },
    ]);
    const read = vi.fn(async (url: string) => ({
      url,
      title: "A page",
      text: "The page's text.",
    }));

    const { sources } = await research("Refunds?", provider, recorder().on, {
      models,
      search,
      read,
    });

    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith("https://example.com/shared");
    expect(
      sources.map(({ number, location }) => ({ number, location })),
    ).toEqual([
      {
        number: 1,
        location: "content/knowledge/policies/customer-refunds.md",
      },
      { number: 2, location: "https://example.com/shared" },
      { number: 3, location: "https://example.com/chargebacks" },
    ]);
    expect(calls.filter((call) => call.step === "extract")).toHaveLength(3);
  });

  test("with a search key, reads the top result of each search, or its snippet", async () => {
    const { provider, calls } = scripted({
      plan: [
        '{"policies": ["customer-refunds"], "searches": ["refund law", "chargebacks"]}',
      ],
      extract: ["- Policy fact.", "- Law fact.", "- Chargeback fact."],
      write: ["Facts [2][3]."],
    });
    const search = vi.fn(async (query: string) => [
      {
        title: `${query} result`,
        url: `https://example.com/${query.replace(" ", "-")}`,
        snippet: `Snippet about ${query}.`,
      },
    ]);
    const read = vi.fn(async (url: string) => {
      if (url.endsWith("chargebacks")) throw new Error("Timed out.");
      return { url, title: "Refund law page", text: "The page's text." };
    });

    const { answer, sources } = await research(
      "Refunds?",
      provider,
      recorder().on,
      {
        models,
        search,
        read,
      },
    );

    expect(
      sources.map(({ number, title, location, text }) => ({
        number,
        title,
        location,
        text,
      })),
    ).toEqual([
      {
        number: 1,
        title: "Customer refunds",
        location: "content/knowledge/policies/customer-refunds.md",
        text: expect.stringContaining("Refund approval limits"),
      },
      {
        number: 2,
        title: "Refund law page",
        location: "https://example.com/refund-law",
        text: "The page's text.",
      },
      {
        number: 3,
        title: "chargebacks result",
        location: "https://example.com/chargebacks",
        text: "Snippet about chargebacks.",
      },
    ]);
    expect(calls.filter((call) => call.step === "extract")).toHaveLength(3);
    // The source list holds the sources the answer cited.
    expect(answer).toBe(
      "Facts [2][3].\n\nSources\n[2] Refund law page, https://example.com/refund-law\n[3] chargebacks result, https://example.com/chargebacks",
    );
  });

  test("a failed extraction throws, and nothing is written", async () => {
    const { provider, calls } = scripted({ plan: [refundPlan] });
    const record = recorder();

    await expect(
      research("Refund limit?", provider, record.on, { models }),
    ).rejects.toThrow("No scripted extract answer.");
    expect(calls.map((call) => call.step)).toEqual(["plan", "extract"]);
    expect(record.text()).toBe("");
    // The plan was billed, so it still counts.
    expect(record.spent).toEqual(["small-model"]);
  });

  test("waits for every extraction before a failure surfaces", async () => {
    const { provider } = scripted({
      plan: [
        '{"policies": ["customer-refunds", "expense-reimbursement"], "searches": []}',
      ],
      extract: [new Error("Overloaded."), { text: "- A fact.", delayMs: 20 }],
    });
    const record = recorder();

    await expect(
      research("Refunds and expenses?", provider, record.on, { models }),
    ).rejects.toThrow("Overloaded.");
    // The slower extraction finished and counted before the run failed, and
    // the failed one is reported with its error, for the traces.
    expect(record.spent).toEqual(["small-model", "large-model"]);
    expect(record.failed).toEqual([
      { model: "large-model", error: new Error("Overloaded.") },
    ]);
  });

  test("fails on an empty answer, after counting the writer's call", async () => {
    const { provider } = scripted({
      plan: [refundPlan],
      extract: ["- Up to $500."],
      write: [""],
    });
    const record = recorder();

    await expect(
      research("Refund limit?", provider, record.on, { models }),
    ).rejects.toThrow("The writer sent no answer");
    expect(record.spent).toEqual(["small-model", "large-model", "large-model"]);
    expect(record.text()).toBe("");
  });
});
