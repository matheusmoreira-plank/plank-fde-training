import { z } from "zod";

// The contract of Twilio's webhooks: Twilio posts a signed form, and the
// answer is empty TwiML for a message, nothing for a status, or an error.
export const errorResponse = z.object({ error: z.string() });
export type ErrorResponse = z.infer<typeof errorResponse>;
