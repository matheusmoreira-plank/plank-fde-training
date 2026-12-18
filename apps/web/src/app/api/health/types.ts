import { z } from "zod";

// The contract of /api/health: 200 with status "ok" when the database
// answers, and 503 with status "error" when it can't be reached.

export const healthResponse = z.object({
  status: z.enum(["ok", "error"]),
  commit: z.string(),
  database: z.enum(["ok", "unreachable"]),
});
export type HealthResponse = z.infer<typeof healthResponse>;
