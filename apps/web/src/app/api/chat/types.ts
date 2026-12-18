import { z } from "zod";

// The contract of /api/chat. The body is what useChat sends: the
// conversation's id and its UI messages, newest last. This schema checks the
// envelope; streamChat in src/lib/chat.ts checks the messages themselves,
// since it knows the shapes of their parts. A valid body is answered with a
// UI message stream.

// A conversation's length, in messages, before the route refuses it.
export const MAX_MESSAGES = 200;

export const chatBody = z.object({
  id: z.string().min(1),
  messages: z.array(z.unknown()).min(1).max(MAX_MESSAGES),
});
export type ChatBody = z.infer<typeof chatBody>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
