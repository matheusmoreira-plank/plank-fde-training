"use client";

import { useActionState } from "react";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { Textarea } from "@/components/atoms/textarea";
import { PendingButton } from "@/components/molecules/pending-button";
import type { PromptFormState } from "@/components/organisms/prompt-split";
import { MAX_NOTE, MAX_PROMPT } from "@/lib/prompt-model";

export type PromptVersionFormProps = {
  action: (
    state: PromptFormState,
    formData: FormData,
  ) => Promise<PromptFormState>;
  // The latest version's text, to start the next one from.
  latest: string;
};

// Adds a version of the prompt, which starts with no traffic: run the evals
// on it, then give it a share in the split above.
export function PromptVersionForm({ action, latest }: PromptVersionFormProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="prompt-text">Prompt</Label>
        <Textarea
          // A turned-down version comes back as it was typed.
          key={state.values?.text ?? "latest"}
          id="prompt-text"
          name="text"
          required
          maxLength={MAX_PROMPT}
          rows={12}
          defaultValue={state.values?.text ?? latest}
          className="font-mono text-xs"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="prompt-note">What changed</Label>
        <Input
          key={state.values?.note ?? "note"}
          id="prompt-note"
          name="note"
          required
          maxLength={MAX_NOTE}
          placeholder="Ends each answer with a source line"
          defaultValue={state.values?.note}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <PendingButton type="submit" size="sm" variant="outline" busy="Adding…">
          Add the version
        </PendingButton>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        {state.done && (
          <p role="status" className="text-sm text-muted-foreground">
            {state.done}
          </p>
        )}
      </div>
    </form>
  );
}
