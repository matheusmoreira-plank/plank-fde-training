import {
  createUIMessageStreamResponse,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { after } from "next/server";
import {
  type ChatOptions,
  learn,
  prepare,
  run,
  textOf,
  withoutCustomParts,
} from "@/lib/assistant";
import { SYSTEM_PROMPT_NAME } from "@/lib/prompt-model";
import { type LivePrompt, promptOf } from "@/lib/prompts";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";
import { record } from "@/lib/resumable";
import { withTrace } from "@/lib/tracing";

export {
  type ChatOptions,
  chatTools,
  learn,
  promptMessage,
} from "@/lib/assistant";

// The web chat runs on the AI SDK, which carries a model's stream from the
// route handler to the browser for either provider. The terminal keeps the
// Provider loop from Days 6 and 7. The chat's models come from the routing
// table (src/lib/routing.ts): the answer is the chat task's, a history's
// summary the summarize task's, and its memories the extract task's. The
// turn itself is the assistant's (src/lib/assistant.ts), the same on every
// channel; the web streams it.

// The messages a visitor may send the chat (src/lib/rate-limit.ts): 20 in
// any 5 minutes, refilled evenly, so a burst of 20 and then one every 15
// seconds.
export const CHAT_RATE_LIMIT = { limit: 20, per: 5 * 60_000 };

// What the person sees when a turn fails, such as when every model of the
// chat's route is down.
export const CHAT_FAILURE =
  "WorkBot cannot reach its model right now. Try again in a minute.";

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

export type ChatResult =
  | { ok: true; response: Response }
  | { ok: false; status: 400 | 503; error: string };

// Answers a conversation from the browser with a UI message stream: the
// reply's text, and each tool call with its input and its output or error.
// The messages are checked first, against the tools too, so a bad one gets a
// 400 that names it rather than a stream that fails halfway. onSaved keeps
// the conversation with its reply once the reply is out, on the server, so
// another channel can continue it.
export async function streamChat(
  messages: unknown,
  options: ChatOptions & {
    save?(messages: UIMessage[]): Promise<unknown>;
    // The key a copy of the reply's stream is kept under, so a page that
    // reloads mid-reply can replay it (src/lib/resumable.ts).
    resumeKey?: string;
  } = {},
): Promise<ChatResult> {
  const prepared = await prepare(messages, options);
  if (!prepared.ok) return prepared;
  const { turn } = prepared;
  const { visitor } = options;
  const result = run(turn, options.abortSignal);

  return {
    ok: true,
    response: createUIMessageStreamResponse({
      // A copy of the stream, kept in parts while the reply is written;
      // after() keeps the function running until it ends, whatever the
      // page does.
      consumeSseStream: options.resumeKey
        ? ({ stream }) => {
            // The copy is read as the reply is written, from now; after()
            // only keeps the function alive until it ends.
            const recording = record(options.resumeKey ?? "", stream);
            after(() => recording);
          }
        : undefined,
      stream: toUIMessageStream({
        stream: withoutCustomParts(result.stream),
        tools: turn.tools,
        originalMessages: turn.conversation,
        // The reply's id is made here and carried to the browser in the
        // stream, so the browser's copy and the server's agree on it, and
        // the next turn's merge doesn't take it for a new message.
        generateMessageId: () => crypto.randomUUID(),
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
        // Once the reply is out, the conversation is kept, and the extract
        // task reads the exchange for lasting facts about the person.
        // after() runs both when the response is done, so they add nothing
        // to the reply's latency. A reply stopped or failed keeps nothing:
        // the browser keeps its own copy, and its retry runs the turn again.
        onEnd({ responseMessage, isAborted, outcome }) {
          // A reply stopped, or one that failed after some text, keeps
          // nothing and teaches nothing: the retry starts from the question.
          if (isAborted || outcome.status !== "completed") return;
          const { save } = options;
          if (save && textOf(responseMessage)) {
            after(() => save([...turn.conversation, responseMessage]));
          }
          if (!visitor || !turn.learner) return;
          const exchange = {
            user: textOf(turn.conversation.at(-1)),
            assistant: textOf(responseMessage),
          };
          if (!exchange.user || !exchange.assistant) return;
          const extractor = turn.learner;
          after(() =>
            withTrace({ tenant: turn.tenant, name: "chat/memory" }, () =>
              learn(
                extractor,
                visitor,
                exchange,
                turn.memories.map((entry) => entry.text),
              ),
            ),
          );
        },
      }),
    }),
  };
}
