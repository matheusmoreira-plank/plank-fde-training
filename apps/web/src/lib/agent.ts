import {
  generateText,
  type LanguageModel,
  type ModelMessage,
  tool as sdkTool,
  type ToolResultPart,
  type ToolSet,
} from "ai";
import type { Usage } from "@/lib/providers";
import { runTool, type Tool, type ToolCall } from "@/lib/tools";

// An agent is a loop: ask the model, run the tools it calls, hand back the
// results and ask again, until it answers in text or calls the tool that ends
// the task. Day 7's tool loop runs inside one chat turn; this one runs a whole
// task on its own, within explicit limits. It runs on the AI SDK: the tools are
// declared without execute, so each call returns the model's tool calls for
// this loop to run.

export type AgentLimits = {
  // Model calls.
  steps: number;
};

export const DEFAULT_LIMITS: AgentLimits = { steps: 15 };

// Why a run ended: the model answered in text or called the done tool, or a
// limit stopped it first.
export type StopReason = "answered" | "steps";

export type AgentEvents = {
  // The model's words before its tool calls: its reasoning, ReAct style.
  thought?(text: string): void;
  // Each tool call once it has run, with its input and its result or error.
  tool?(call: ToolCall): void;
};

export type AgentOptions = {
  model: LanguageModel;
  system: string;
  task: string;
  tools: readonly Tool[];
  // The name of the tool that ends the task, such as write_report.
  done: string;
  limits?: Partial<AgentLimits>;
  on?: AgentEvents;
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

export async function runAgent(options: AgentOptions): Promise<AgentRun> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const tools = sdkTools(options.tools);
  const messages: ModelMessage[] = [{ role: "user", content: options.task }];
  const calls: ToolCall[] = [];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let steps = 0;

  const finish = (
    stopped: StopReason,
    text = "",
    done?: ToolCall,
  ): AgentRun => ({ stopped, text, done, calls, steps, usage });

  for (;;) {
    if (steps >= limits.steps) return finish("steps");
    steps += 1;

    const result = await generateText({
      model: options.model,
      instructions: options.system,
      messages,
      tools,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      // Nothing is stored at OpenAI, as with the chat.
      providerOptions: { openai: { store: false } },
    });
    usage.inputTokens += result.usage.inputTokens ?? 0;
    usage.outputTokens += result.usage.outputTokens ?? 0;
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
      const ran = await runTool(options.tools, call.toolName, call.input);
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
      if (call.toolName === options.done && !ran.failed) {
        return finish("answered", text, ran);
      }
    }
    messages.push({ role: "tool", content: results });
  }
}
