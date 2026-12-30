import {
  getToolName,
  isToolUIPart,
  type LanguageModel,
  type UIMessage,
} from "ai";
import { actingAs } from "@/lib/acting";
import { answer, chatTools, textOf } from "@/lib/assistant";
import type { Role } from "@/lib/auth-model";
import { chatPrompt } from "@/lib/chat";
import {
  type Channel,
  type Inbound,
  render,
  START_WORD,
  STOP_WORDS,
} from "@/lib/channel-model";
import {
  isCustomer,
  linkCommand,
  memoryKeyOf,
  recordInbound,
  redeem,
  roleOf,
  setOptedOut,
} from "@/lib/channels";
import { customer } from "@/lib/customer";
import { handOffTool } from "@/lib/handoff";
import { loadConversation, saveConversation } from "@/lib/history";
import { toolsFor } from "@/lib/tools";

// A message from a channel, taken to the same turn as the web's (Day 32):
// the sender is recorded, which opens WhatsApp's window; STOP and START set
// whether the address hears from WorkBot; "link <code>" links the sender to
// a person; and anything else is a turn in the sender's conversation.

export type Received =
  | { kind: "silent" }
  | { kind: "reply"; text: string }
  | { kind: "turn"; person: string; conversation: string; role: Role };

export const LINKED =
  "Linked: this chat now continues your conversation from the web. Ask away.";
export const NOT_LINKED =
  "That code didn't link: it may be mistyped, used already, or older than 10 minutes. Take a new one from the web chat.";
export const STARTED =
  "You'll hear from WorkBot again here. Send STOP to silence it.";

export async function receive(inbound: Inbound): Promise<Received> {
  const code = linkCommand(inbound.text);
  if (code) {
    const linked = await redeem(
      inbound.channel,
      inbound.address,
      code,
      inbound.receivedAt,
    );
    if (linked) return { kind: "reply", text: LINKED };
    await recordInbound(inbound.channel, inbound.address, inbound.receivedAt);
    return { kind: "reply", text: NOT_LINKED };
  }
  const sender = await recordInbound(
    inbound.channel,
    inbound.address,
    inbound.receivedAt,
  );
  const word = inbound.text.trim().toUpperCase();
  if (STOP_WORDS.includes(word)) {
    await setOptedOut(inbound.channel, inbound.address, true);
    return { kind: "silent" };
  }
  if (word === START_WORD) {
    await setOptedOut(inbound.channel, inbound.address, false);
    return { kind: "reply", text: STARTED };
  }
  if (sender.optedOut) return { kind: "silent" };
  return {
    kind: "turn",
    person: sender.person,
    conversation: sender.conversation,
    role: await roleOf(sender.person),
  };
}

// What WorkBot is told about a sender who isn't one of its users, on SMS
// and WhatsApp alone: the web's signed-out visitor might be staff, which
// the chat eval holds until someone decides otherwise.
export const CUSTOMER_NOTE = `The person writing is a customer of ${customer.company.name}, not one of its employees. Answer from the documents customers may read, never send them to an internal team or person, and call hand_off when they need a person.`;

const TICKET_WRITES = new Set(["file_ticket", "comment_on_ticket"]);

export type ChannelReply = {
  // The reply as the channel takes it.
  text: string;
  // The exchange, for the memories.
  exchange: { user: string; assistant: string };
  memoryKey: string;
  // The tools the reply called, which Slack shows on a card.
  tools: string[];
};

const toolsOf = (message: UIMessage) => [
  ...new Set(message.parts.filter(isToolUIPart).map(getToolName)),
];

// One turn for a channel's message: the conversation's server copy, the
// message added once, the turn run as the person's role with the hand-off
// tool, and the reply kept with its tool calls and results, so the next
// turn sees what was done. A message answered already, as on a retry after
// the save, gives its stored reply rather than a second one.
export async function channelTurn(
  inbound: { channel: Channel; address: string; text: string; id: string },
  turn: { person: string; conversation: string; role: Role },
  options: { model?: LanguageModel; sideModel?: LanguageModel } = {},
): Promise<ChannelReply> {
  const memoryKey = memoryKeyOf(turn.person);
  const stored = (await loadConversation(turn.conversation, turn.person)) ?? [];
  const at = stored.findIndex((message) => message.id === inbound.id);
  const answered = at >= 0 ? stored[at + 1] : undefined;
  if (answered?.role === "assistant") {
    return {
      text: render(inbound.channel, textOf(answered)),
      exchange: { user: inbound.text, assistant: textOf(answered) },
      memoryKey,
      tools: toolsOf(answered),
    };
  }
  const question: UIMessage = {
    id: inbound.id,
    role: "user",
    parts: [{ type: "text", text: inbound.text }],
    metadata: { channel: inbound.channel },
  };
  const messages = at >= 0 ? stored.slice(0, at + 1) : [...stored, question];
  const tools = chatTools([
    ...toolsFor(turn.role).filter((tool) => !TICKET_WRITES.has(tool.name)),
    handOffTool({
      channel: inbound.channel,
      conversation: turn.conversation,
      replyTo: inbound.address,
      transcript: () => messages,
    }),
  ]);
  const prompt = await chatPrompt(memoryKey);
  const userId = /^user:(.+)$/.exec(turn.person)?.[1];
  const result = await actingAs(
    turn.role,
    () =>
      answer(messages, {
        tools,
        visitor: memoryKey,
        system: prompt.text,
        channel: inbound.channel,
        note:
          inbound.channel !== "slack" && isCustomer(turn.person)
            ? CUSTOMER_NOTE
            : undefined,
        model: options.model,
        sideModel: options.sideModel,
      }),
    userId,
  );
  if (!result.ok) throw new Error(result.error);
  await saveConversation(turn.conversation, turn.person, [
    ...messages,
    result.message,
  ]);
  return {
    text: render(inbound.channel, result.text),
    exchange: { user: inbound.text, assistant: result.text },
    memoryKey,
    tools: toolsOf(result.message),
  };
}
