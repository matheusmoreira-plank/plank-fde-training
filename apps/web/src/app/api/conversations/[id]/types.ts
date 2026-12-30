import { z } from "zod";

// The contract of /api/conversations/[id]: the caller's server copy of a
// conversation, with each message marked with the channel it came by, and
// POST .../link: a one-time code that carries it to another channel.
export const conversationResponse = z.object({
  messages: z.array(z.looseObject({ id: z.string(), role: z.string() })),
});
export type ConversationResponse = z.infer<typeof conversationResponse>;

export const linkResponse = z.object({
  code: z.string().length(8),
  expiresAt: z.iso.datetime(),
  // Links that open WhatsApp or the SMS app with the message typed in,
  // when WorkBot has a number on each.
  whatsapp: z.string().nullable(),
  sms: z.string().nullable(),
});
export type LinkResponse = z.infer<typeof linkResponse>;

export const errorResponse = z.object({ error: z.string() });
