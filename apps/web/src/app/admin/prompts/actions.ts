"use server";

import { requireUser } from "@/lib/auth";

import { refresh } from "next/cache";
import { z } from "zod";
import type { PromptFormState } from "@/components/organisms/prompt-split";
import {
  MAX_NOTE,
  MAX_PROMPT,
  promptLabel,
  SYSTEM_PROMPT_NAME,
  shareField,
} from "@/lib/prompt-model";
import { addVersion, setShares, versions } from "@/lib/prompts";

// Saves the system prompt's split: a share per version, whole percentages
// that add up to 100. What was typed comes back when it is turned down.
export async function saveSplit(
  _state: PromptFormState,
  formData: FormData,
): Promise<PromptFormState> {
  await requireUser("admin");
  const all = await versions(SYSTEM_PROMPT_NAME);
  const values = Object.fromEntries(
    all.map(({ version }) => [
      shareField(version),
      String(formData.get(shareField(version)) ?? "").trim(),
    ]),
  );
  const shares: Record<number, number> = {};
  for (const { version } of all) {
    const typed = values[shareField(version)];
    const share = typed === "" ? 0 : Number(typed);
    if (!/^\d*$/.test(typed) || !Number.isInteger(share)) {
      return {
        error: `Version ${version}'s share is a whole number from 0 to 100.`,
        values,
      };
    }
    shares[version] = share;
  }
  const saved = await setShares(SYSTEM_PROMPT_NAME, shares);
  if (!saved.ok) return { error: saved.error, values };
  refresh();
  const live = Object.entries(shares)
    .filter(([, share]) => share > 0)
    .map(
      ([version, share]) =>
        `${promptLabel(SYSTEM_PROMPT_NAME, Number(version))} at ${share}%`,
    );
  return { done: `Saved: ${live.join(", ")}.` };
}

const versionInput = z.object({
  text: z.string().trim().min(1, "Write the prompt.").max(MAX_PROMPT),
  note: z
    .string()
    .trim()
    .min(1, "Say what changed, so the split and the traces can be read.")
    .max(MAX_NOTE),
});

// Adds a version of the system prompt, with no traffic yet.
export async function addPromptVersion(
  _state: PromptFormState,
  formData: FormData,
): Promise<PromptFormState> {
  await requireUser("admin");
  const values = {
    text: String(formData.get("text") ?? ""),
    note: String(formData.get("note") ?? ""),
  };
  const parsed = versionInput.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message, values };
  }
  const added = await addVersion(
    SYSTEM_PROMPT_NAME,
    parsed.data.text,
    parsed.data.note,
  );
  refresh();
  return {
    done: `Added ${promptLabel(added.name, added.version)}, with no traffic yet.`,
  };
}
