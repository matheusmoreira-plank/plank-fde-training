import { z } from "zod";
import { workRequest } from "@/lib/request-model";

// The contract of /api/intake: a message, such as an email's text, which
// intake triages into a request. The response is the request it created.

export const intakeBody = z.object({
  message: z.string().trim().min(10).max(10_000),
});
export type IntakeBody = z.infer<typeof intakeBody>;

export const intakeResponse = z.object({ request: workRequest });
export type IntakeResponse = z.infer<typeof intakeResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
