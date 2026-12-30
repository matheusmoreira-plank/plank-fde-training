import type { UIMessage } from "ai";
import { z } from "zod";

// The channels WorkBot's assistant answers on (Day 32), and what each one
// allows. Every channel's adapter hands the same turn one shape of message,
// { channel, address, text, thread }, and renders what comes back for its
// channel. Components import the shapes from here.

export const CHANNELS = ["web", "sms", "whatsapp", "slack"] as const;
export type Channel = (typeof CHANNELS)[number];
// The channels a message arrives on from outside the web chat.
export const OUTSIDE_CHANNELS = ["sms", "whatsapp", "slack"] as const;
export type OutsideChannel = (typeof OUTSIDE_CHANNELS)[number];

export const CHANNEL_LABELS: Record<Channel, string> = {
  web: "the web chat",
  sms: "SMS",
  whatsapp: "WhatsApp",
  slack: "Slack",
};

// One message from any channel.
export type Inbound = {
  channel: OutsideChannel;
  // Who sent it on that channel: a phone number, or a Slack user's id.
  address: string;
  text: string;
  // The provider's id for it, which a redelivery repeats.
  id: string;
  // A Slack thread, which is a conversation of its own.
  thread?: string;
  // When it arrived, in ISO 8601; now when not given.
  receivedAt?: string;
};

// How the model writes on each channel, as one line in its context.
export const CHANNEL_NOTES: Record<Channel, string | undefined> = {
  web: undefined,
  sms: "You are answering by SMS. Write plain text with no Markdown, no tables and no headings, in at most 3 short paragraphs.",
  whatsapp:
    "You are answering on WhatsApp. Write short plain text; for bold, wrap a word in single asterisks. No tables, headings or links in Markdown.",
  slack:
    "You are answering in a Slack thread. Be brief; for bold, wrap a word in single asterisks. No tables or headings.",
};

// The longest reply each channel takes: Twilio's limit for a message, and
// WhatsApp's and Slack's for a text.
export const CHANNEL_LIMITS: Record<Channel, number> = {
  web: Number.POSITIVE_INFINITY,
  sms: 1_600,
  whatsapp: 4_096,
  slack: 3_000,
};

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

// A reply as its channel takes it: SMS gets plain text, WhatsApp and Slack
// a single asterisk for bold, and each its length limit. The model is told
// the same, and this holds whatever it wrote.
export function render(channel: Channel, text: string): string {
  if (channel === "web") return text;
  let out = text
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
  out =
    channel === "sms"
      ? out
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/__([^_]+)__/g, "$1")
          .replace(/(^|\s)\*([^*\s][^*]*)\*(?=\s|[.,!?;:]|$)/g, "$1$2")
      : out.replace(/\*\*([^*]+)\*\*/g, "*$1*").replace(/__([^_]+)__/g, "*$1*");
  return clip(out.replace(/\n{3,}/g, "\n\n").trim(), CHANNEL_LIMITS[channel]);
}

const metadata = z.object({ channel: z.enum(CHANNELS) });

// The channel a stored message came by; a message from the browser has
// none, so it came by the web.
export function channelOf(message: Pick<UIMessage, "metadata">): Channel {
  const parsed = metadata.safeParse(message.metadata);
  return parsed.success ? parsed.data.channel : "web";
}

// The 5 words that silence an address, and the one that lets it write again.
export const STOP_WORDS = ["STOP", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"];
export const START_WORD = "START";

// A sender on a channel, as /admin/channels lists it.
export const sender = z.object({
  channel: z.enum(OUTSIDE_CHANNELS),
  address: z.string(),
  person: z.string(),
  conversation: z.uuid(),
  lastInboundAt: z.iso.datetime().nullable(),
  optedOut: z.boolean(),
  linkedAt: z.iso.datetime().nullable(),
  // Whether WhatsApp's 24-hour window, from its last message, is open.
  windowOpen: z.boolean(),
});
export type Sender = z.infer<typeof sender>;

export const OUTBOUND_STATUSES = [
  "queued",
  "accepted",
  "sent",
  "delivered",
  "undelivered",
  "failed",
] as const;

export const outboundMessage = z.object({
  id: z.uuid(),
  key: z.string(),
  channel: z.enum(OUTSIDE_CHANNELS),
  address: z.string(),
  body: z.string(),
  status: z.enum(OUTBOUND_STATUSES),
  providerId: z.string().nullable(),
  template: z.string().nullable(),
  error: z.string().nullable(),
  attempts: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type OutboundMessage = z.infer<typeof outboundMessage>;

// WhatsApp's customer service window: a business may write freely for 24
// hours after the customer's last message, and only an approved template
// after that.
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

// The conversation a turn starts from: the server's copy, which holds the
// turns taken on other channels, then each message the browser sent that
// the copy lacks, in the browser's order, such as the new question, or a
// turn whose save hasn't landed yet. Taking the server's copy is safe, as
// the web chat retries only after a failed turn, and a failed turn saves
// nothing.
export function mergeConversation(
  stored: readonly UIMessage[] | undefined,
  browser: readonly UIMessage[],
): UIMessage[] {
  if (!stored || stored.length === 0) return [...browser];
  const known = new Set(stored.map((message) => message.id));
  return [...stored, ...browser.filter((message) => !known.has(message.id))];
}
