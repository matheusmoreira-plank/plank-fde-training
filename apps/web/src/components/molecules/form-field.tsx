import type { ReactNode } from "react";
import { Label } from "@/components/atoms/label";

export type FormFieldProps = {
  id: string;
  label: string;
  errors?: string[];
  children: ReactNode;
};

// A label, one control and the control's errors. The control itself sets
// aria-invalid and aria-describedby={`${id}-error`} so screen readers read
// the error with it.
export function FormField({ id, label, errors, children }: FormFieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {errors?.length ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {errors.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
