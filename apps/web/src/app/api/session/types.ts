import { z } from "zod";

// The contract of /api/session.
export const sessionResponse = z.object({
  user: z
    .object({ name: z.string(), role: z.enum(["viewer", "agent", "admin"]) })
    .nullable(),
});
export type SessionResponse = z.infer<typeof sessionResponse>;
