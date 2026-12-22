import { z } from "zod";
import { workRequest } from "@/lib/request-model";
import { MAX_LINE } from "@/lib/voice";

// The contract of /api/voice: the call so far, which ends with the caller's
// turn, and WorkBot's next line. On the call's last turn, the response has
// the request it filed.

export const voiceTurnSchema = z.object({
  role: z.enum(["caller", "workbot"]),
  text: z.string().trim().min(1).max(2_000),
});

export const voiceBody = z.object({
  turns: z
    .array(voiceTurnSchema)
    .min(1)
    .max(20)
    .refine((turns) => turns.at(-1)?.role === "caller", {
      message: "The call ends with the caller's turn.",
    }),
});
export type VoiceBody = z.infer<typeof voiceBody>;

export const voiceResponse = z.object({
  say: z.string().min(1).max(MAX_LINE),
  done: z.boolean(),
  request: workRequest.nullable(),
});
export type VoiceResponse = z.infer<typeof voiceResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
