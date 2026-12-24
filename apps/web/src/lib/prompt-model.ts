import { z } from "zod";

// A prompt's versions (src/lib/prompts.ts), which the prompts page and its
// components import without the database.

// WorkBot's chat prompt, seeded from src/lib/system-prompt.ts.
export const SYSTEM_PROMPT_NAME = "workbot/system";

// The longest prompt and note a version takes, as the table allows.
export const MAX_PROMPT = 20_000;
export const MAX_NOTE = 500;

export const promptVersion = z.object({
  name: z.string(),
  version: z.number().int().min(1),
  text: z.string(),
  note: z.string(),
  // The percentage of tenants that get this version, 0 to 100.
  share: z.number().int().min(0).max(100),
  createdAt: z.iso.datetime(),
});
export type PromptVersion = z.infer<typeof promptVersion>;

// The form field that holds a version's share on the prompts page.
export function shareField(version: number): string {
  return `share.${version}`;
}

// How a version is named in the traces and on the page, as workbot/system@2.
export function promptLabel(name: string, version: number): string {
  return `${name}@${version}`;
}
