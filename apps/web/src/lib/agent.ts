import {
  generateText,
  type LanguageModel,
  type ModelMessage,
  tool as sdkTool,
  type ToolResultPart,
  type ToolSet,
} from "ai";
import { costOf, type Usage } from "@/lib/providers";
import { runTool, type Tool, type ToolCall } from "@/lib/tool";

// An agent is a loop: ask the model, run the tools it calls, hand back the
// results and ask again, until it answers in text or calls the tool that ends
// the task. Day 7's tool loop runs inside one chat turn; this one runs a whole
// task on its own, within explicit limits. It runs on the AI SDK: the tools are
// declared without execute, so each call returns the model's tool calls for
// this loop to run.

// A loop that picks its own next step can also keep going long after it
// should stop, or spend more than the task is worth, so every run has 3
// limits, and each one ends it with what it has so far.
export type AgentLimits = {
  // Model calls.
  steps: number;
  // US dollars, at the model's price on the provider lists.
  dollars: number;
  // Wall-clock seconds from the start of the run.
  seconds: number;
};

export const DEFAULT_LIMITS: AgentLimits = {
  steps: 15,
  dollars: 0.5,
  seconds: 120,
};

// Why a run ended: the model answered in text or called the done tool, or a
// limit stopped it first.
export type StopReason = "answered" | "steps" | "dollars" | "time";

export type AgentEvents = {
  // The model's words before its tool calls: its reasoning, ReAct style.
  thought?(text: string): void;
  // Each tool call once it has run, with its input and its result or error.
  tool?(call: ToolCall): void;
  // What each model call used, for a running cost.
  spend?(usage: Usage, model: string): void;
};

export type AgentOptions = {
  model: LanguageModel;
  system: string;
  task: string;
  tools: readonly Tool[];
  // The name of the tool that ends the task, such as write_report. An agent
  // without one ends when it answers in text.
  done?: string;
  limits?: Partial<AgentLimits>;
  on?: AgentEvents;
  // What the run's tools have spent on models of their own, such as a
  // browser agent's, in US dollars. It counts against the dollar limit with
  // the loop's own calls.
  toolDollars?: () => number;
};

export type AgentRun = {
  stopped: StopReason;
  // The model's last text, when it answered without the done tool.
  text: string;
  // The done tool's call, when the run ended with it.
  done?: ToolCall;
  // Every tool call, in order.
  calls: ToolCall[];
  steps: number;
  usage: Usage;
  // What the run cost, or 0 for a model with no listed price.
  dollars: number;
};

// The longest a step's own text may be; a report goes to the done tool.
const MAX_OUTPUT_TOKENS = 4_000;

function sdkTools(tools: readonly Tool[]): ToolSet {
  return Object.fromEntries(
    tools.map((entry) => [
      entry.name,
      sdkTool({ description: entry.description, inputSchema: entry.input }),
    ]),
  );
}

// Waits for work until the deadline, then resolves with "time" instead: a
// tool can't be cancelled, so the run stops waiting for it. The timer is
// cleared either way, so a finished run leaves nothing running.
async function beforeDeadline<T>(
  work: Promise<T>,
  deadline: number,
): Promise<T | "time"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"time">((resolve) => {
    timer = setTimeout(
      () => resolve("time"),
      Math.max(0, deadline - Date.now()),
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function runAgent(options: AgentOptions): Promise<AgentRun> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const tools = sdkTools(options.tools);
  const modelId =
    typeof options.model === "string" ? options.model : options.model.modelId;
  const deadline = Date.now() + limits.seconds * 1000;
  const messages: ModelMessage[] = [{ role: "user", content: options.task }];
  const calls: ToolCall[] = [];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let steps = 0;
  let dollars = 0;

  const finish = (
    stopped: StopReason,
    text = "",
    done?: ToolCall,
  ): AgentRun => ({ stopped, text, done, calls, steps, usage, dollars });

  for (;;) {
    // The limits are checked before each model call, so a run never starts
    // a step it can't afford.
    if (steps >= limits.steps) return finish("steps");
    if (dollars + (options.toolDollars?.() ?? 0) >= limits.dollars) {
      return finish("dollars");
    }
    if (Date.now() >= deadline) return finish("time");
    steps += 1;

    let result: Awaited<ReturnType<typeof generateText<ToolSet>>>;
    // The deadline cancels a model call that runs past it, retries included.
    const late = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    try {
      result = await generateText({
        model: options.model,
        instructions: options.system,
        messages,
        tools,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        // Nothing is stored at OpenAI, as with the chat.
        providerOptions: { openai: { store: false } },
        abortSignal: late,
      });
    } catch (error) {
      // The timer can fire a moment before the clock reaches the deadline,
      // so the signal says whether the deadline cut the call off.
      if (late.aborted || Date.now() >= deadline) return finish("time");
      throw error;
    }
    const spent = {
      inputTokens: result.usage.inputTokens ?? 0,
      outputTokens: result.usage.outputTokens ?? 0,
    };
    usage.inputTokens += spent.inputTokens;
    usage.outputTokens += spent.outputTokens;
    // Priced as the model that answered, which a route's fallback can make
    // another than the first (src/lib/routing.ts).
    const answeredBy = result.response.modelId || modelId;
    dollars += costOf(answeredBy, spent);
    options.on?.spend?.(spent, answeredBy);
    // The assistant's message, with its tool calls. For an invalid call the
    // SDK adds a tool message of its own; this loop answers every call
    // itself, once, below.
    messages.push(
      ...result.response.messages.filter((message) => message.role !== "tool"),
    );

    const text = result.text.trim();
    if (result.toolCalls.length === 0) return finish("answered", text);
    if (text) options.on?.thought?.(text);

    // Every call runs through the tools the loop was given. An unknown tool,
    // input the schema rejects and a tool that throws all come back as error
    // results, which the model can read and recover from.
    const results: ToolResultPart[] = [];
    for (const call of result.toolCalls) {
      // No tool starts after the deadline.
      if (Date.now() >= deadline) return finish("time", text);
      const ran = await beforeDeadline(
        runTool(options.tools, call.toolName, call.input),
        deadline,
      );
      if (ran === "time") return finish("time", text);
      calls.push(ran);
      options.on?.tool?.(ran);
      results.push({
        type: "tool-result",
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        output: ran.failed
          ? { type: "error-text", value: ran.result }
          : { type: "text", value: ran.result },
      });
      // The task is over once the done tool succeeds, so no call after it
      // in the same response runs.
      if (options.done && call.toolName === options.done && !ran.failed) {
        return finish("answered", text, ran);
      }
    }
    messages.push({ role: "tool", content: results });
  }
}
