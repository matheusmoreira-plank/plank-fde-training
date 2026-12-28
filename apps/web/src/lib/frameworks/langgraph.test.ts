import { MemorySaver } from "@langchain/langgraph";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import {
  openCheckpointer,
  researchGraph,
  runLangGraph,
} from "@/lib/frameworks/langgraph";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Content = GenerateResult["content"][number];

const usage = {
  inputTokens: {
    total: 1_000,
    noCache: 1_000,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 100, text: 100, reasoning: undefined },
};

function step(text: string, ...calls: [string, object][]): GenerateResult {
  const content: Content[] = [];
  if (text) content.push({ type: "text", text });
  calls.forEach(([toolName, input], index) =>
    content.push({
      type: "tool-call",
      toolCallId: `call-${toolName}-${index}`,
      toolName,
      input: JSON.stringify(input),
    }),
  );
  return {
    content,
    finishReason: {
      unified: calls.length > 0 ? "tool-calls" : "stop",
      raw: undefined,
    },
    usage,
    warnings: [],
  };
}

const FINDING = {
  text: "Any support agent can approve a refund of up to $500.",
  source: "Customer refunds",
};
const REPORT = "Any support agent can approve up to $500. [Customer refunds]";

// The plan, a research turn that searches and saves, a second research turn
// that dies the first time (as a killed process would) and stops calling
// tools the second, and the report.
function scriptedModel() {
  const script = [
    step("Search for the refund approval limits."),
    step(
      "",
      ["web_search", { query: "refund approval limits" }],
      ["save_finding", FINDING],
    ),
    "kill",
    step("The findings answer the question."),
    step("", ["write_report", { report: REPORT }]),
  ] as const;
  let call = 0;
  let killed = false;
  const model = new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      // Each call takes 20 ms, so the run's time can be told apart.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const next = script[call];
      if (next === "kill" && !killed) {
        killed = true;
        throw new Error("The process was killed.");
      }
      call += 1;
      const result = script[call - 1];
      if (result === "kill") {
        call += 1;
        return script[call - 1] as GenerateResult;
      }
      return result;
    },
  });
  return { model, calls: () => model.doGenerateCalls.length };
}

const tools = { braveKey: undefined, embedder: undefined };

// A checkpointer that saves a node's writes but dies before the checkpoint
// after them, the n-th one, as a process killed between the two would.
class DyingSaver extends MemorySaver {
  private puts = 0;

  constructor(private readonly dieAt: number) {
    super();
  }

  override async put(...args: Parameters<MemorySaver["put"]>) {
    this.puts += 1;
    if (this.puts === this.dieAt) throw new Error("The process was killed.");
    return super.put(...args);
  }
}

describe("the LangGraph research agent", () => {
  test("resumes a killed run from its last checkpoint, keeping its findings", async () => {
    const { model, calls } = scriptedModel();
    const checkpointer = new MemorySaver();
    const options = {
      model,
      checkpointer,
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-1",
    };

    await expect(runLangGraph(options)).rejects.toThrow(
      "The process was killed.",
    );
    // The checkpoint holds the finding the tools saved before the kill, and
    // the run stopped before its second research turn.
    const graph = researchGraph({ model, checkpointer, tools });
    const saved = await graph.getState({
      configurable: { thread_id: "thread-1" },
    });
    expect(saved.values.findings).toEqual([FINDING]);
    expect(saved.next).toEqual(["research"]);
    expect(calls()).toBe(3);

    const result = await runLangGraph(options);
    expect(result.thread).toBe("resumed");
    // Neither the plan nor the first research turn ran again: 2 more calls,
    // the second research turn and the report.
    expect(calls()).toBe(5);
    expect(result.findings).toEqual([FINDING]);
    expect(result.report).toBe(REPORT);
    expect(result.toolCalls).toBe(3);
    expect(result.usage.inputTokens).toBe(4_000);
    expect(result.dollars).toBeGreaterThan(0);
    // The 4 calls that finished, before the kill and after it: not only the
    // second start's 2.
    expect(result.ms).toBeGreaterThanOrEqual(80);

    // Finished, the thread isn't run again on top of its state: it returns
    // what it saved, so a report lost after the run can be kept again.
    // It needs no model for that, as it calls none.
    const again = await runLangGraph({
      ...options,
      model: () => {
        throw new Error("There is no model key.");
      },
    });
    expect(again.thread).toBe("finished");
    expect(calls()).toBe(5);
    expect(again.report).toBe(REPORT);
    expect(again.findings).toEqual([FINDING]);
    expect(again.usage).toEqual(result.usage);
  });

  test("resumes a run killed after a node's writes, before its checkpoint", async () => {
    const script = [
      step("Search for the refund approval limits."),
      step("", ["save_finding", FINDING]),
      step("The findings answer the question."),
      step("", ["write_report", { report: REPORT }]),
    ];
    let call = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => script[call++],
    });
    // The checkpoints: the input, the start, the plan, then the first
    // research turn's, which never lands.
    const checkpointer = new DyingSaver(4);
    const options = {
      model,
      checkpointer,
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-4",
    };
    await expect(runLangGraph(options)).rejects.toThrow("killed");
    // The research turn's writes were saved, so nothing is left to run at
    // that checkpoint, though the graph never reached its end.
    const graph = researchGraph({ model, checkpointer, tools });
    const saved = await graph.getState({
      configurable: { thread_id: "thread-4" },
    });
    expect(saved.next).toEqual([]);

    const result = await runLangGraph(options);
    expect(result.thread).toBe("resumed");
    // The research turn didn't run again.
    expect(model.doGenerateCalls).toHaveLength(4);
    expect(result.findings).toEqual([FINDING]);
    expect(result.report).toBe(REPORT);
  });

  test("asks again when write_report refuses the report", async () => {
    const script = [
      step("Search for the refund approval limits."),
      step("", ["save_finding", FINDING]),
      step("The findings answer the question."),
      // Past write_report's 8,000 characters.
      step("", ["write_report", { report: "x".repeat(8_001) }]),
      step("", ["write_report", { report: REPORT }]),
    ];
    let call = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => script[call++],
    });
    const result = await runLangGraph({
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-7",
    });
    expect(model.doGenerateCalls).toHaveLength(5);
    expect(result.report).toBe(REPORT);
    // The second try read the tool's error.
    const retry = JSON.stringify(model.doGenerateCalls[4].prompt);
    expect(retry).toContain("8000");
    // Both tries are counted and priced.
    expect(result.toolCalls).toBe(3);
    expect(result.usage.inputTokens).toBe(5_000);
  });

  test("answers every call to write_report before asking again", async () => {
    const script = [
      step("Search for the refund approval limits."),
      step("", ["save_finding", FINDING]),
      step("The findings answer the question."),
      // 2 calls in one turn, both refused.
      step(
        "",
        ["write_report", { report: " " }],
        ["write_report", { report: " " }],
      ),
      step(
        "",
        ["write_report", { report: REPORT }],
        ["write_report", { report: "Again." }],
      ),
    ];
    let call = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => script[call++],
    });
    const result = await runLangGraph({
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-10",
    });
    expect(model.doGenerateCalls).toHaveLength(5);
    // The first call the tool took wrote the report; the one after it
    // didn't run.
    expect(result.report).toBe(REPORT);
    expect(result.toolCalls).toBe(5);
  });

  test("ends without a report when write_report refuses it at the limit", async () => {
    // One research turn saves a finding, the next stops, and every try at
    // the report is refused.
    let researched = false;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async (options) => {
        const tools = options.tools ?? [];
        if (tools.length === 0) return step("Plan.");
        if (tools.length === 1) {
          return step("", ["write_report", { report: " " }]);
        }
        if (researched) return step("The findings answer the question.");
        researched = true;
        return step("", ["save_finding", FINDING]);
      },
    });
    const options = {
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-9",
    };
    const result = await runLangGraph(options);
    // The plan, 2 research turns and 17 tries at the report.
    expect(model.doGenerateCalls).toHaveLength(20);
    expect(result.report).toBeUndefined();
    expect(result.findings).toEqual([FINDING]);
    // Finished: the thread gives back its state without another call.
    // It needs no model for that, as it calls none.
    const again = await runLangGraph({
      ...options,
      model: () => {
        throw new Error("There is no model key.");
      },
    });
    expect(again.thread).toBe("finished");
    expect(model.doGenerateCalls).toHaveLength(20);
  });

  test("ends without a report, or a call for one, when nothing was found", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => step("Nothing to search for."),
    });
    const result = await runLangGraph({
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-8",
    });
    // The plan and one research turn: write had no finding to report.
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(result.report).toBeUndefined();
    expect(result.findings).toEqual([]);
  });

  test("saves each checkpoint before the next node starts", async () => {
    const { model, calls } = scriptedModel();
    // The checkpoints: the input, the start, the plan, then the first
    // research turn's, which never lands.
    await expect(
      runLangGraph({
        model,
        checkpointer: new DyingSaver(4),
        tools,
        topic: "refunds",
        question: "Who can approve a customer refund?",
        threadId: "thread-5",
      }),
    ).rejects.toThrow("killed");
    // The plan and the first research turn: the tools didn't run, nor the
    // research turn after them, on a checkpoint that wasn't saved.
    expect(calls()).toBe(2);
  });

  test("runs a thread once at a time", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return step("Nothing to search for.");
      },
    });
    const options = {
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-11",
    };
    const first = runLangGraph(options);
    await expect(runLangGraph(options)).rejects.toThrow(
      "Thread thread-11 is already running",
    );
    expect((await first).thread).toBe("new");
    // Only the first run called the model: the plan and one research turn.
    expect(model.doGenerateCalls).toHaveLength(2);
    // Released at its end, the thread can be read again.
    expect((await runLangGraph(options)).thread).toBe("finished");
  });

  test("stops a run whose hold on its thread is lost", async () => {
    const lost = new AbortController();
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => {
        // The lock's connection fails during the first research turn.
        if (model.doGenerateCalls.length === 2) {
          lost.abort(new Error("The lock was lost."));
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return step("", ["web_search", { query: "refund" }]);
      },
    });
    const checkpointer = new MemorySaver();
    await expect(
      runLangGraph({
        model,
        checkpointer,
        tools,
        topic: "refunds",
        question: "Who can approve a customer refund?",
        threadId: "thread-12",
        hold: async () => ({ release: async () => {}, lost: lost.signal }),
      }),
    ).rejects.toThrow("The lock was lost.");
    // The model call in flight was stopped, and no call came after it.
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(model.doGenerateCalls[1].abortSignal?.aborted).toBe(true);
    // The thread stopped before the research turn's checkpoint.
    const graph = researchGraph({ model, checkpointer, tools });
    const saved = await graph.getState({
      configurable: { thread_id: "thread-12" },
    });
    expect(saved.next).toEqual(["research"]);
  });

  test("writes nothing to a thread once its hold is lost", async () => {
    const { model } = scriptedModel();
    const checkpointer = new MemorySaver();
    const options = {
      model,
      checkpointer,
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-14",
    };
    await expect(runLangGraph(options)).rejects.toThrow("killed");
    const graph = researchGraph({ model, checkpointer, tools });
    const config = { configurable: { thread_id: "thread-14" } };
    const steps = (await graph.getState(config)).values.steps;

    const lost = new AbortController();
    lost.abort(new Error("The lock was lost."));
    await expect(
      runLangGraph({
        ...options,
        hold: async () => ({ release: async () => {}, lost: lost.signal }),
      }),
    ).rejects.toThrow("The lock was lost.");
    // The resume's count of the cut-off call wasn't written.
    expect((await graph.getState(config)).values.steps).toBe(steps);
  });

  test("writes no checkpoint once the hold is lost midway", async () => {
    const lost = new AbortController();
    // Whether the hold was lost, at each write that reached the saver.
    const reached: boolean[] = [];
    class Watching extends MemorySaver {
      override async put(...args: Parameters<MemorySaver["put"]>) {
        reached.push(lost.signal.aborted);
        return super.put(...args);
      }

      override async putWrites(...args: Parameters<MemorySaver["putWrites"]>) {
        reached.push(lost.signal.aborted);
        // The lock's connection fails while the plan's writes are saved.
        if (reached.length === 4) lost.abort(new Error("The lock was lost."));
        return super.putWrites(...args);
      }
    }
    const { model } = scriptedModel();
    await expect(
      runLangGraph({
        model,
        checkpointer: new Watching(),
        tools,
        topic: "refunds",
        question: "Who can approve a customer refund?",
        threadId: "thread-15",
        hold: async () => ({ release: async () => {}, lost: lost.signal }),
      }),
    ).rejects.toThrow("The lock was lost.");
    expect(reached).toHaveLength(4);
    expect(reached).not.toContain(true);
  });

  test("refuses to continue a thread on another question", async () => {
    const { model } = scriptedModel();
    const checkpointer = new MemorySaver();
    const options = {
      model,
      checkpointer,
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-3",
    };
    await expect(runLangGraph(options)).rejects.toThrow("killed");
    await expect(
      runLangGraph({
        ...options,
        topic: "chargebacks",
        question: "What do we do about a chargeback?",
      }),
    ).rejects.toThrow("Thread thread-3 holds a run on another question");
  });

  test("spends at most 20 model calls, the plan and the report included", async () => {
    let turn = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async (options) => {
        const tools = options.tools ?? [];
        if (tools.length === 0) return step("Plan.");
        // Only write binds a single tool.
        if (tools.length === 1) {
          return step("", ["write_report", { report: "18 facts found." }]);
        }
        // Every research turn saves a new fact, so only the limit stops it.
        turn += 1;
        return step("", [
          "save_finding",
          { text: `Fact ${turn}.`, source: "Customer refunds" },
        ]);
      },
    });
    const result = await runLangGraph({
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-2",
    });
    // The plan, 18 research turns and the report.
    expect(model.doGenerateCalls).toHaveLength(20);
    // The tools cost no model call, so the last research turn's ran too,
    // and its fact reached the report.
    expect(result.findings).toHaveLength(18);
    expect(result.findings.at(-1)?.text).toBe("Fact 18.");
    expect(result.toolCalls).toBe(19);
    expect(result.report).toBe("18 facts found.");
  });

  test("counts a failed call when its thread resumes", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => {
        throw new Error("The model is down.");
      },
    });
    const options = {
      model,
      checkpointer: new MemorySaver(),
      tools,
      topic: "refunds",
      question: "Who can approve a customer refund?",
      threadId: "thread-13",
    };
    // Started again and again, the thread stops calling at the limit, and
    // finishes without a report.
    let result;
    for (let start = 0; start < 30 && result === undefined; start += 1) {
      result = await runLangGraph(options).catch(() => undefined);
    }
    expect(result?.report).toBeUndefined();
    expect(model.doGenerateCalls.length).toBeLessThanOrEqual(20);
    expect((await runLangGraph(options)).thread).toBe("finished");
  });

  test("doesn't retry a failed call past the step limit's count", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => {
        throw new APICallError({
          message: "Overloaded",
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode: 529,
          isRetryable: true,
        });
      },
    });
    await expect(
      runLangGraph({
        model,
        checkpointer: new MemorySaver(),
        tools,
        topic: "refunds",
        question: "Who can approve a customer refund?",
        threadId: "thread-6",
      }),
    ).rejects.toThrow("Overloaded");
    // One try: started again, the run continues from its checkpoint.
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("keeps checkpoints in memory without a Postgres address", async () => {
    const { checkpointer, durable, close } =
      await openCheckpointer("memory://");
    expect(checkpointer).toBeInstanceOf(MemorySaver);
    // So the terminal warns that a --thread ends with the process.
    expect(durable).toBe(false);
    await close();
  });
});
