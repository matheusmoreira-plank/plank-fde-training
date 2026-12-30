import { z } from "zod";

// The contract of /api/webhooks/slack: Slack's Events API, signed with the
// app's signing secret, which the Chat SDK checks and answers
// (src/lib/bot.ts), and an error when Slack isn't configured.
export const errorResponse = z.object({ error: z.string() });
