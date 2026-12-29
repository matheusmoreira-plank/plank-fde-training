import {
  generateText,
  getToolName,
  isToolUIPart,
  type LanguageModel,
  type UIMessage,
} from "ai";
import { customer } from "@/lib/customer";

// Keeping one conversation within limits. Each reply sends the history to the
// model, and the history keeps growing, so before each reply it is fitted to a
// token budget: the first message, which holds the person's intent, and as
// many recent messages as fit. The small model summarizes the part cut out.
// It's the idea behind Claude Code's /compact, run before every reply.

// The history's budget, in tokens: well under the reply model's context
// window, so the summary controls cost before it is ever a limit.
export const CONTEXT_BUDGET = 24_000;

// English runs about 4 characters a token: a rough count that needs no
// tokenizer. The usage on each response gives the exact count afterwards.
const CHARS_PER_TOKEN = 4;

// A message's size in tokens, counting every part: text, and a tool call's
// input and its result or error.
export function sizeOf(message: UIMessage): number {
  const characters = message.parts.reduce(
    (sum, part) =>
      sum +
      (part.type === "text" || part.type === "reasoning"
        ? part.text.length
        : JSON.stringify(part).length),
    0,
  );
  return Math.ceil(characters / CHARS_PER_TOKEN);
}

export type Fitted = { kept: UIMessage[]; dropped: UIMessage[] };

// Keeps the first message and as many recent ones as fit the budget, and
// hands back the rest. It walks back from the newest message, and the recent
// part starts at a person's message, so the cut falls between turns and a
// tool call never leaves its result, which sits in the same message. The
// newest turn stays even when it alone is over the budget.
export function fitContext(
  messages: readonly UIMessage[],
  budget: number = CONTEXT_BUDGET,
): Fitted {
  const total = messages.reduce((sum, message) => sum + sizeOf(message), 0);
  if (total <= budget || messages.length <= 2) {
    return { kept: [...messages], dropped: [] };
  }

  const [first, ...rest] = messages;
  let room = budget - sizeOf(first);
  let start = rest.length;
  // The newest turn, from its person's message, stays whatever its size.
  while (start > 0 && rest[start - 1].role !== "user") start -= 1;
  start = Math.max(0, start - 1);
  room -= rest.slice(start).reduce((sum, message) => sum + sizeOf(message), 0);
  // Then earlier turns, whole, while they fit.
  for (let index = start - 1; index >= 0; index -= 1) {
    const size = sizeOf(rest[index]);
    if (size > room) break;
    room -= size;
    if (rest[index].role === "user") start = index;
  }
  return { kept: [first, ...rest.slice(start)], dropped: rest.slice(0, start) };
}

// A tool result in the summarizer's transcript is cut to this many characters,
// so a fact a tool returned survives without the whole page.
const TOOL_RESULT_LENGTH = 500;

function clip(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

// The assistant's name, from the customer's configuration
// (content/customer.json).
const ASSISTANT = customer.assistant;

function lineOf(message: UIMessage): string {
  const who = message.role === "user" ? "The person" : ASSISTANT;
  const parts = message.parts.flatMap((part) => {
    if (part.type === "text") return [part.text];
    if (isToolUIPart(part)) {
      const input = JSON.stringify(part.input ?? null);
      const result =
        part.state === "output-available"
          ? clip(
              typeof part.output === "string"
                ? part.output
                : JSON.stringify(part.output),
              TOOL_RESULT_LENGTH,
            )
          : part.state === "output-error"
            ? `failed: ${part.errorText}`
            : "no result";
      return [`[${getToolName(part)} ${input} → ${result}]`];
    }
    return [];
  });
  return `${who}: ${parts.join("\n")}`;
}

// The dropped messages as a transcript for the summarizer, which is bounded
// too: past the budget, the newest part stays and the rest is said to be
// left out. When the newest message alone is over the budget, its start
// stays, cut to fit, so the summary always has something to read.
export function transcriptOf(
  messages: readonly UIMessage[],
  budget: number = CONTEXT_BUDGET,
): string {
  const lines = messages.map(lineOf);
  const limit = budget * CHARS_PER_TOKEN;
  let length = 0;
  let start = lines.length;
  while (start > 0 && length + lines[start - 1].length <= limit) {
    start -= 1;
    length += lines[start].length;
  }
  const kept =
    start === lines.length && lines.length > 0
      ? [clip(lines[start - 1], limit)]
      : lines.slice(start);
  const omitted = start === lines.length ? start - 1 : start;
  return omitted > 0
    ? ["(Earlier messages are left out.)", ...kept].join("\n\n")
    : kept.join("\n\n");
}

const SUMMARY_INSTRUCTIONS = `You summarize part of a conversation between a person and ${ASSISTANT}, a company's assistant, so ${ASSISTANT} can go on with the conversation without it. Write under 150 words of plain prose in the third person ("The person asked…").

Keep what the person asked for, told ${ASSISTANT} and decided; names, numbers and dates; facts that tools returned; and questions still open. Leave out greetings and anything ${ASSISTANT} only repeated.`;

// Asks the small model for a summary of the dropped messages, under 150
// words.
export async function summarize(
  model: LanguageModel,
  dropped: readonly UIMessage[],
  abortSignal?: AbortSignal,
): Promise<string> {
  const { text } = await generateText({
    model,
    instructions: SUMMARY_INSTRUCTIONS,
    prompt: transcriptOf(dropped),
    maxOutputTokens: 400,
    // Leaving the page stops the summary as well as the reply.
    abortSignal,
    // Nothing is stored at OpenAI, as with the chat itself.
    providerOptions: { openai: { store: false } },
  });
  return text.trim();
}

export type Compacted = { messages: UIMessage[]; summary?: string };

// Fits the history to the budget and summarizes what it cut. A history within
// the budget comes back as it is, with no model call.
export async function compact(
  model: LanguageModel,
  messages: readonly UIMessage[],
  budget: number = CONTEXT_BUDGET,
  abortSignal?: AbortSignal,
): Promise<Compacted> {
  const { kept, dropped } = fitContext(messages, budget);
  if (dropped.length === 0) return { messages: kept };
  return {
    messages: kept,
    summary: await summarize(model, dropped, abortSignal),
  };
}

// The note for the reply's instructions, which says the summary is a model's
// account rather than the messages themselves.
export function summaryNote(summary: string): string {
  return `Earlier in this conversation (a summary of messages no longer shown, written by an assistant, not the person's own words; their first message is still above): ${summary}`;
}
