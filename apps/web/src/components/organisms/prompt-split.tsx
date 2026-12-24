"use client";

import { useActionState } from "react";
import { Badge } from "@/components/atoms/badge";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { FiledAt } from "@/components/molecules/filed-at";
import { PendingButton } from "@/components/molecules/pending-button";
import {
  type PromptVersion,
  promptLabel,
  shareField,
} from "@/lib/prompt-model";

// After a save: why it was turned down, with what was typed, since React
// resets the form once its action ends, or what was saved.
export type PromptFormState = {
  error?: string;
  done?: string;
  values?: Record<string, string>;
};

export type PromptSplitProps = {
  action: (
    state: PromptFormState,
    formData: FormData,
  ) => Promise<PromptFormState>;
  versions: readonly PromptVersion[];
};

// A prompt's versions, the first first, each with its note, date and text,
// and the share of traffic it gets, which the form saves as a split that
// adds up to 100. Giving the old version 100 rolls back.
export function PromptSplit({ action, versions }: PromptSplitProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y rounded-xl border">
        {versions.map((version) => {
          const field = shareField(version.version);
          const typed = state.values?.[field];
          return (
            <li key={version.version} className="flex flex-col gap-2 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="flex items-center gap-2 font-medium">
                    <span className="font-mono text-sm">
                      {promptLabel(version.name, version.version)}
                    </span>
                    {version.share > 0 && (
                      <Badge variant="secondary">Live</Badge>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {version.note || "No note."} ·{" "}
                    <FiledAt createdAt={version.createdAt} /> UTC
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Label htmlFor={field} className="text-sm">
                    Share
                  </Label>
                  {/* Keyed by what was typed, so a turned-down split shows
                      it again after the form resets. */}
                  <Input
                    key={typed ?? "saved"}
                    id={field}
                    name={field}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={typed ?? version.share}
                    className="w-20 text-right tabular-nums"
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </div>
              <details>
                <summary className="cursor-pointer text-sm text-muted-foreground">
                  The prompt
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">
                  {version.text}
                </pre>
              </details>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <PendingButton type="submit" size="sm" busy="Saving…">
          Save the split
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
