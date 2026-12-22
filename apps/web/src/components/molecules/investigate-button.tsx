"use client";

import { LoaderCircle } from "lucide-react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/atoms/button";

// The Research section's submit button. A run takes up to a few minutes, so
// while the form's action runs, the button is disabled and says so. It reads
// that from the form around it, through useFormStatus.
export function InvestigateButton({ again = false }: { again?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" disabled={pending}>
      {pending ? (
        <>
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          Investigating…
        </>
      ) : again ? (
        "Investigate again"
      ) : (
        "Investigate"
      )}
    </Button>
  );
}
