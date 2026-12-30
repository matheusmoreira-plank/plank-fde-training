import { createSlackAdapter } from "@chat-adapter/slack";
import {
  Card,
  CardText,
  Chat,
  Field,
  Fields,
  type Message,
  type Thread,
} from "chat";
import { createHash } from "node:crypto";
import { channelTurn, LINKED, NOT_LINKED } from "@/lib/channel-turn";
import { linkCommand, recordInbound, redeem, roleOf } from "@/lib/channels";
import { chatState } from "@/lib/chat-state";
import { learn } from "@/lib/assistant";
import { config } from "@/lib/config";
import { listMemories } from "@/lib/memory";
import { modelFor } from "@/lib/routing";
import { withTrace } from "@/lib/tracing";

// WorkBot in Slack (Day 32), through the Vercel Chat SDK, which checks
// Slack's signatures, answers its URL check, keeps to its 3-second deadline
// by running the handler after the response, and drops redeliveries. A
// mention starts a thread the bot follows, and each message in it continues
// the conversation: the thread is the conversation, and the author's linked
// account sets the role (src/lib/channels.ts), so an employee who sent
// "link <code>" from Slack gets their own role's tools. A reply that used
// tools goes as a card that names them. The same Chat could later serve
// Teams, Google Chat or Discord with an adapter each.

let bot: Chat | undefined;

// A thread's conversation id, the same for every message in it.
export function threadConversation(threadId: string): string {
  const hex = createHash("sha256").update(`slack:${threadId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// Answers one message in a followed thread.
export async function answerInThread(
  thread: Pick<Thread, "id" | "post">,
  message: Pick<Message, "id" | "text" | "author">,
): Promise<void> {
  const address = message.author.userId;
  const code = linkCommand(message.text);
  if (code) {
    const linked = await redeem("slack", address, code);
    await thread.post(linked ? LINKED : NOT_LINKED);
    return;
  }
  const sender = await recordInbound("slack", address);
  const person = `slack:thread:${thread.id}`;
  const reply = await withTrace(
    {
      tenant: sender.person.replace(/^(user|visitor):/, ""),
      name: "channel/slack",
    },
    () =>
      roleOf(sender.person).then((role) =>
        channelTurn(
          { channel: "slack", address, text: message.text, id: message.id },
          { person, conversation: threadConversation(thread.id), role },
        ),
      ),
  );
  if (reply.tools.length === 0) {
    await thread.post(reply.text);
  } else {
    await thread.post(
      Card({
        title: "WorkBot",
        children: [
          CardText(reply.text),
          Fields(
            reply.tools.map((name) =>
              Field({ label: "Tool used", value: name }),
            ),
          ),
        ],
      }),
    );
  }
  // The thread's memories, as the web and the workflow keep theirs.
  await withTrace(
    { tenant: reply.memoryKey, name: "chat/memory" },
    async () => {
      const known = await listMemories(reply.memoryKey);
      await learn(
        modelFor("extract"),
        reply.memoryKey,
        reply.exchange,
        known.map((entry) => entry.text),
      );
    },
  );
}

// The bot, or none until Slack is configured.
export function slackBot(): Chat | undefined {
  const { botToken, signingSecret } = config.slack;
  if (!botToken || !signingSecret) return undefined;
  if (bot) return bot;
  bot = new Chat({
    userName: "workbot",
    adapters: { slack: createSlackAdapter({ botToken, signingSecret }) },
    state: chatState(),
    // A message that arrives while the thread's turn runs waits its turn,
    // rather than being dropped.
    concurrency: "queue",
    logger: "warn",
  });
  bot.onNewMention(async (thread, message) => {
    await thread.subscribe();
    await answerInThread(thread, message);
  });
  bot.onSubscribedMessage((thread, message) => answerInThread(thread, message));
  return bot;
}
