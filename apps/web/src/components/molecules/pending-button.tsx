"use client";

import { LoaderCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/atoms/button";

export type PendingButtonProps = ComponentProps<typeof Button> & {
  // What the button says while its form's action runs.
  busy: ReactNode;
};

// A button for a form whose action takes a while, such as Investigate or a
// recording's upload. While the action runs, it is disabled, with a spinner
// and its busy label, which it reads from the form around it through
// useFormStatus.
export function PendingButton({
  busy,
  children,
  disabled,
  ...props
}: PendingButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button {...props} disabled={pending || disabled}>
      {pending ? (
        <>
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          {busy}
        </>
      ) : (
        children
      )}
    </Button>
  );
}
