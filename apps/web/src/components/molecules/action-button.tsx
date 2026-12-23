"use client";

import { type ComponentProps, useActionState } from "react";
import { AutoRefresh } from "@/components/molecules/auto-refresh";
import { PendingButton } from "@/components/molecules/pending-button";

// What an action said: why it failed, or what it started and when.
export type ActionButtonState = { error?: string; done?: string; at?: number };

export type ActionButtonProps = {
  action: (state: ActionButtonState) => Promise<ActionButtonState>;
  label: string;
  busy: string;
  variant?: ComponentProps<typeof PendingButton>["variant"];
};

// A button that runs a Server Action and says how it went. When the action
// starts work in the background, such as a workflow, the page follows it for
// a few seconds, so its results show without a reload.
export function ActionButton({
  action,
  label,
  busy,
  variant = "outline",
}: ActionButtonProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col items-end gap-2">
      <PendingButton type="submit" size="sm" variant={variant} busy={busy}>
        {label}
      </PendingButton>
      {state.error && (
        <p
          role="alert"
          className="max-w-xs text-right text-sm text-destructive"
        >
          {state.error}
        </p>
      )}
      {state.done && (
        <p
          role="status"
          className="max-w-xs text-right text-sm text-muted-foreground"
        >
          {state.done}
        </p>
      )}
      <AutoRefresh active={false} kick={state.at} />
    </form>
  );
}
