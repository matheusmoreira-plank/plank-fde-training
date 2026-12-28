import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  safeValidateUIMessages,
  type SystemModelMessage,
  streamText,
  tool,
  type ToolSet,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { after } from "next/server";
import { config } from "@/lib/config";
import {
  CONTEXT_BUDGET,
  fitContext,
  summarize,
  summaryNote,
} from "@/lib/context";
import {
  type Exchange,
  extractMemories,
  listMemories,
  memoryNote,
  remember,
} from "@/lib/memory";
import type { Memory } from "@/lib/memory-model";
import { SYSTEM_PROMPT_NAME } from "@/lib/prompt-model";
import { type LivePrompt, promptOf } from "@/lib/prompts";
import { MAX_ROUNDS } from "@/lib/providers";
import { ModelSetupError, modelFor } from "@/lib/routing";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";
import { runTool, type Tool } from "@/lib/tool";
import { customerTools, employeeTools } from "@/lib/tools";
import { TENANTS } from "@/lib/trace-model";
import { currentTrace, withTrace } from "@/lib/tracing";

// The web chat runs on the AI SDK, which carries a model's stream from the
// route handler to the browser for either provider. The terminal keeps the
// Provider loop from Days 6 and 7. The chat's models come from the routing
// table (src/lib/routing.ts): the answer is the chat task's, a history's
// summary the summarize task's, and its memories the extract task's. Both
// run the same tools from src/lib/tools.ts.

// What a failed run throws. The SDK sends an error's toString() to the model
// and the page, so this one's is runTool's message alone, with no "Error: ".
class ToolFailure extends Error {
  override toString(): string {
    return this.message;
  }
}

// The registry's tools in the AI SDK's shape, keyed by name. The SDK checks
// the input against the same schema, and runTool runs the tool. A failed run
// throws its message, so the SDK sends it to the model as an error result and
// the page shows the call as failed.
export function chatTools(tools: readonly Tool[] = customerTools()): ToolSet {
  return Object.fromEntries(
    tools.map((entry) => [
      entry.name,
      tool({
        description: entry.description,
        inputSchema: entry.input,
        async execute(input) {
          const call = await runTool(tools, entry.name, input);
          if (call.failed) throw new ToolFailure(call.result);
          return call.result;
        },
      }),
    ]),
  );
}

// What the SDK found wrong with the messages, by path, such as
// "messages[0].parts: Invalid input: expected array, received undefined".
// Its own message quotes the whole body, so the page never sees that.
function describeInvalid(error: Error): string {
  if (!(error.cause instanceof z.ZodError)) {
    return "they don't match the AI SDK's UI message format.";
  }
  return error.cause.issues
    .map((issue) => {
      const path = issue.path
        .map((key) =>
          typeof key === "number" ? `[${key}]` : `.${String(key)}`,
        )
        .join("");
      return `messages${path}: ${issue.message}`;
    })
    .join("; ");
}

// A part's tool name, or undefined for a part that isn't a tool call.
function toolNameOf(part: UIMessage["parts"][number]): string | undefined {
  if (part.type === "dynamic-tool") return part.toolName;
  if (part.type.startsWith("tool-")) return part.type.slice("tool-".length);
  return undefined;
}

// A conversation saved in the browser can hold a call to one of WorkBot's own
// tools that this chat no longer has, such as save_note from before the web
// chat lost it. Those calls are left out of what the model reads, so the
// conversation goes on, and the tool stays out of reach. A tool WorkBot never
// had is still refused.
function withoutRetiredTools(
  messages: UIMessage[],
  tools: ToolSet,
): UIMessage[] {
  // Every name WorkBot has used, web_search included, whatever the keys.
  const retired = new Set(
    employeeTools("any-key")
      .map((entry) => entry.name)
      .filter((name) => !Object.hasOwn(tools, name)),
  );
  if (retired.size === 0) return messages;
  return messages
    .map((message) => ({
      ...message,
      parts: message.parts.filter((part) => {
        const name = toolNameOf(part);
        return name === undefined || !retired.has(name);
      }),
    }))
    .filter((message) => message.parts.length > 0);
}

// The tools the messages' tool parts name that aren't in the set. The SDK's
// validation checks the parts of known tools only.
function unknownTools(messages: UIMessage[], tools: ToolSet): string[] {
  const names = messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      const name = toolNameOf(part);
      return name === undefined ? [] : [name];
    }),
  );
  return [...new Set(names)].filter((name) => !Object.hasOwn(tools, name));
}

// The messages a visitor may send the chat (src/lib/rate-limit.ts): 20 in
// any 5 minutes, refilled evenly, so a burst of 20 and then one every 15
// seconds.
export const CHAT_RATE_LIMIT = { limit: 20, per: 5 * 60_000 };

// A side task's model, or none when its route can't be made, such as on a
// provider with no key: the chat answers without that task, as it does when
// the task fails.
function sideModel(
  task: "summarize" | "extract",
  given: LanguageModel | undefined,
): LanguageModel | undefined {
  if (given) return given;
  try {
    return modelFor(task);
  } catch (error) {
    if (!(error instanceof ModelSetupError)) throw error;
    console.warn(`The chat goes on without its ${task} task: ${error.message}`);
    return undefined;
  }
}

// What the person sees when a turn fails, such as when every model of the
// chat's route is down.
export const CHAT_FAILURE =
  "WorkBot cannot reach its model right now. Try again in a minute.";

// The longest reply a step may write, as in the terminal.
const MAX_OUTPUT_TOKENS = 16_000;

export type ChatOptions = {
  model?: LanguageModel;
  // One model in place of both side tasks' routes, the summary of a history
  // cut to the budget and the memories extracted after the reply.
  sideModel?: LanguageModel;
  // The history's budget in tokens, when not CHAT_CONTEXT_BUDGET's or the
  // default.
  contextBudget?: number;
  tools?: ToolSet;
  abortSignal?: AbortSignal;
  // Who is asking (src/lib/visitor.ts). Without one, WorkBot reads no
  // memories and keeps none.
  visitor?: string;
  // The system prompt's text, the version chatPrompt picked; the code's
  // without one.
  system?: string;
};

// The system prompt's version for the tenant (src/lib/prompts.ts), seeded
// from the code on first use. When the prompts can't be read, the chat goes
// on with the code's own, named workbot/system@code in the traces.
export async function chatPrompt(tenant: string): Promise<LivePrompt> {
  try {
    return await promptOf(SYSTEM_PROMPT_NAME, tenant, SYSTEM_PROMPT);
  } catch (error) {
    console.error("WorkBot couldn't read the system prompt's versions:", error);
    return {
      name: SYSTEM_PROMPT_NAME,
      version: 0,
      text: SYSTEM_PROMPT,
      label: `${SYSTEM_PROMPT_NAME}@code`,
    };
  }
}

// Anthropic's cache breakpoint. The cached prefix runs from the tool
// definitions through the block it marks.
const CACHED = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

// A system prompt as the chat's first system message, alone and marked for
// Anthropic's prompt cache. The evals send theirs the same way.
export function promptMessage(text: string): SystemModelMessage {
  return { role: "system", content: text, providerOptions: CACHED };
}

export type ChatResult =
  | { ok: true; response: Response }
  | { ok: false; status: 400 | 503; error: string };

// Answers a conversation from the browser with a UI message stream: the
// reply's text, and each tool call with its input and its output or error.
// The messages are checked first, against the tools too, so a bad one gets a
// 400 that names it rather than a stream that fails halfway.
export async function streamChat(
  messages: unknown,
  options: ChatOptions = {},
): Promise<ChatResult> {
  const tools = options.tools ?? chatTools();
  const validated = await safeValidateUIMessages({ messages, tools });
  if (!validated.success) {
    return {
      ok: false,
      status: 400,
      error: `The messages aren't valid: ${describeInvalid(validated.error)}`,
    };
  }
  const conversation = withoutRetiredTools(validated.data, tools);
  const unknown = unknownTools(conversation, tools);
  if (unknown.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `The messages call tools WorkBot doesn't have: ${unknown.join(", ")}.`,
    };
  }

  // A long conversation is fitted to the budget before each reply: the first
  // message and as many recent ones as fit go to the model, and the small
  // model summarizes the rest below.
  const { kept, dropped } = fitContext(
    conversation,
    options.contextBudget ?? config.chat.contextBudget ?? CONTEXT_BUDGET,
  );

  // A reply stopped between a tool's input and its result leaves a call with
  // no result in the history, which the SDK refuses to send. Leaving it out
  // lets the conversation go on. A part that passes validation can still fail
  // here, such as a file part with a malformed URL, and that is the body's
  // fault too.
  let history: ModelMessage[];
  try {
    history = await convertToModelMessages(kept, {
      tools,
      ignoreIncompleteToolCalls: true,
    });
  } catch (error) {
    return {
      ok: false,
      status: 400,
      error: `The messages can't be sent to the model: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const { visitor } = options;
  let model: LanguageModel;
  try {
    model = options.model ?? modelFor("chat");
  } catch (error) {
    if (error instanceof ModelSetupError) {
      return { ok: false, status: 503, error: error.message };
    }
    throw error;
  }

  // The side tasks: a summary of a history that was cut, and the memories
  // in a visitor's reply. Each is made on its own, after the answer's, so a
  // route that can't be made only leaves its task out.
  const summarizer =
    dropped.length > 0 ? sideModel("summarize", options.sideModel) : undefined;
  const learner = visitor ? sideModel("extract", options.sideModel) : undefined;

  // The side tasks are charged to the same tenant under their own names. The
  // memories are extracted after the response, outside this request's
  // context, so it is passed on.
  const tenant = currentTrace()?.tenant ?? (visitor || TENANTS.anonymous);
  const [memories, summary] = await Promise.all([
    visitor ? recall(visitor) : [],
    summarizer
      ? withTrace({ tenant, name: "chat/summary" }, () =>
          recap(summarizer, dropped, options.abortSignal),
        )
      : undefined,
  ]);
  if (dropped.length > 0) {
    console.info(
      `Fitted the history to its budget: ${kept.length} messages sent, ${dropped.length} ${summary ? "summarized" : "left out"}.`,
    );
  }
  // The system prompt goes first, alone, marked for Anthropic's prompt
  // cache: with the tools before it, it is the same on every call of a
  // version, so later calls read it from the cache at a fraction of the
  // input price. The memories and the summary change from one conversation
  // to the next, so they follow in a second system message, after the
  // breakpoint, and only when there is something to say: the API rejects an
  // empty text block.
  const context = [memoryNote(memories), summary ? summaryNote(summary) : ""]
    .filter(Boolean)
    .join("\n\n");
  const instructions: SystemModelMessage[] = [
    promptMessage(options.system ?? SYSTEM_PROMPT),
    ...(context ? [{ role: "system" as const, content: context }] : []),
  ];

  const result = streamText({
    model,
    instructions,
    messages: history,
    tools,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // The 8 rounds of the Day 7 loop. The last one lets the model call no
    // tool, so the reply ends with an answer.
    stopWhen: isStepCount(MAX_ROUNDS),
    prepareStep: ({ stepNumber }) =>
      stepNumber === MAX_ROUNDS - 1 ? { toolChoice: "none" } : {},
    // Stateless on OpenAI, as in the terminal: nothing is stored there, and
    // the reasoning comes back encrypted for the next step.
    providerOptions: {
      openai: { store: false, include: ["reasoning.encrypted_content"] },
    },
    abortSignal: options.abortSignal,
  });

  return {
    ok: true,
    response: createUIMessageStreamResponse({
      stream: toUIMessageStream({
        // The history holds text and tool calls only, so it can move between
        // providers, as in the terminal. Reasoning and provider-specific
        // parts, such as Anthropic's message_start with its token counts,
        // stay on the server.
        stream: result.stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (part.type !== "custom") controller.enqueue(part);
            },
          }),
        ),
        tools,
        originalMessages: validated.data,
        sendReasoning: false,
        // A provider error stays in the server log; the page gets a short
        // message. Tool errors are WorkBot's own, written for the model, so
        // they reach the page as they are.
        // One sentence for the person, whatever failed: by default the
        // stream would say "An error occurred." The provider's own message
        // goes to the log, and the failed call's kind to its trace.
        onError(error) {
          console.error("The chat stream failed:", error);
          return CHAT_FAILURE;
        },
        redactToolErrors: false,
        // Once the reply is out, the extract task reads the exchange for
        // lasting facts about the person. after() runs it when the response
        // is done, so it adds nothing to the reply's latency, and the next
        // conversation sees what it learned.
        onEnd({ responseMessage, isAborted }) {
          if (!visitor || !learner || isAborted) return;
          const exchange = {
            user: textOf(validated.data.at(-1)),
            assistant: textOf(responseMessage),
          };
          if (!exchange.user || !exchange.assistant) return;
          const extractor = learner;
          after(() =>
            withTrace({ tenant, name: "chat/memory" }, () =>
              learn(
                extractor,
                visitor,
                exchange,
                memories.map((entry) => entry.text),
              ),
            ),
          );
        },
      }),
    }),
  };
}

// A message's text parts, joined.
function textOf(message: UIMessage | undefined): string {
  if (!message) return "";
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
}

// A summary of the messages cut from the history, or none when the small
// model fails: the reply goes on with the messages that fit.
async function recap(
  model: LanguageModel,
  dropped: readonly UIMessage[],
  abortSignal?: AbortSignal,
): Promise<string | undefined> {
  try {
    return (await summarize(model, dropped, abortSignal)) || undefined;
  } catch (error) {
    // A person who left the page stopped it; the reply stops as well.
    if (abortSignal?.aborted) return undefined;
    console.error("WorkBot couldn't summarize the earlier messages:", error);
    return undefined;
  }
}

// The visitor's memories, or none when the database can't be read: the
// reply goes on without them.
async function recall(visitor: string): Promise<Memory[]> {
  try {
    return await listMemories(visitor);
  } catch (error) {
    console.error("WorkBot couldn't read the visitor's memories:", error);
    return [];
  }
}

// Extracts and stores the exchange's lasting facts. A failure is logged and
// costs only the memory, never the reply.
export async function learn(
  model: LanguageModel,
  visitor: string,
  exchange: Exchange,
  known: readonly string[],
): Promise<void> {
  try {
    await remember(visitor, await extractMemories(model, exchange, known));
  } catch (error) {
    console.error("WorkBot couldn't extract memories:", error);
  }
}
