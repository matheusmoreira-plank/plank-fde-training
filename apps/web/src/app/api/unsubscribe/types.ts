import { z } from "zod";

// The contract of /api/unsubscribe (Day 38): every outreach message links
// here with a signed token naming its address (src/lib/outreach.ts). A GET,
// such as a person's click or a mail scanner's look, only shows a button;
// the POST unsubscribes, as a mail client's one-click unsubscribe sends it
// with List-Unsubscribe=One-Click (RFC 8058), or the button's form does.

export const unsubscribeQuery = z.object({ token: z.string().min(1) });

export const unsubscribeResponse = z.object({ unsubscribed: z.literal(true) });
export type UnsubscribeResponse = z.infer<typeof unsubscribeResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
