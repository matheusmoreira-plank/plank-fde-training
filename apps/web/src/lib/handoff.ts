import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import { CHANNEL_LABELS, type Channel, channelOf } from "@/lib/channel-model";
import { customer, teamLabel } from "@/lib/customer";
import { createRequest } from "@/lib/requests";
import { type Tool, tool } from "@/lib/tool";

// A hand-off to a person (Day 32), offered on every channel: it files a
// request for the team that looks after customers with the reason, the
// conversation from its start and where to reply, so nobody asks the
// customer to start again. Nothing alerts the team when one arrives, and no
// one can reply from WorkBot to the channel it came from: the request says
// where to.

const MAX_TITLE = 120;
const MAX_DETAILS = 2_000;

export type HandOffContext = {
  channel: Channel;
  conversation: string;
  // Where a person replies, such as a phone number on WhatsApp.
  replyTo?: string;
  // The conversation so far, read when the tool runs.
  transcript(): readonly UIMessage[];
};

// The conversation as lines a person reads: who wrote, on which channel,
// and each tool the assistant called.
export function transcriptOf(messages: readonly UIMessage[]): string {
  return messages
    .flatMap((message) => {
      const via = CHANNEL_LABELS[channelOf(message)];
      const who = message.role === "user" ? "Customer" : "WorkBot";
      return message.parts.flatMap((part) => {
        if (part.type === "text" && part.text.trim()) {
          return [`${who} (${via}): ${part.text.trim()}`];
        }
        if (isToolUIPart(part)) return [`WorkBot called ${getToolName(part)}.`];
        return [];
      });
    })
    .join("\n");
}

function clip(text: string, length: number): string {
  return text.length > length
    ? `${text.slice(0, length - 1).trimEnd()}…`
    : text;
}

export function handOffTool(context: HandOffContext): Tool {
  const team = customer.handles.customers;
  return tool({
    name: "hand_off",
    access: "public",
    description: `Hand the conversation to a person on ${teamLabel(customer, team)}, who look after customers. Call it when the person asks for a human, or needs what you can't give, such as a refund, a replacement or a fix to their order. It files a request with your reason and the whole conversation, and says where a person will reply. Call it once per need, then tell the person it was filed.`,
    input: z.object({
      reason: z
        .string()
        .min(1)
        .describe(
          "Why a person is needed: what happened and what the customer wants, in full",
        ),
    }),
    async run({ reason }) {
      const where =
        context.channel === "web"
          ? `in the web chat, conversation ${context.conversation}`
          : `on ${CHANNEL_LABELS[context.channel]}${context.replyTo ? ` to ${context.replyTo}` : ""}`;
      // Where to reply and the conversation's id come first, so no reason
      // can push them out; the reason follows whole, as far as the details
      // hold, and the transcript fills what is left.
      const head = `Reply ${where}.\nConversation ${context.conversation}.\n\nReason: ${reason.trim()}\n\nThe conversation, from its start:\n`;
      const details = clip(
        `${head}${transcriptOf(context.transcript())}`,
        MAX_DETAILS,
      );
      const filed = await createRequest({
        title: clip(
          `Hand-off from ${CHANNEL_LABELS[context.channel]}: ${reason.replace(/\s+/g, " ").trim()}`,
          MAX_TITLE,
        ),
        details,
        team,
        priority: "high",
      });
      if (!filed.ok) {
        throw new Error(
          `The hand-off couldn't be filed: ${Object.keys(filed.errors).join(", ")} didn't pass.`,
        );
      }
      return `Filed request ${filed.request.id} for ${teamLabel(customer, team)}: a person will reply ${where}.`;
    },
  });
}
