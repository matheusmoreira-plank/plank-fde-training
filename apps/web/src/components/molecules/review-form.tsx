"use client";

import { useActionState } from "react";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/atoms/native-select";
import { Textarea } from "@/components/atoms/textarea";
import { PendingButton } from "@/components/molecules/pending-button";
import { correctionName, type ReviewField } from "@/lib/corrections";

// After a review that didn't pass, the error and what was typed: React
// resets a form once its action ends, so the inputs refill from these.
export type ReviewFormState = {
  error?: string;
  values?: Record<string, string>;
};

export type ReviewFormProps = {
  action: (
    state: ReviewFormState,
    formData: FormData,
  ) => Promise<ReviewFormState>;
  // The document's id in the inbox, and its round of review, which the
  // answer names, so one from an earlier round counts for nothing.
  id: string;
  round: number;
  // The fields WorkBot was unsure of, with what it read.
  fields: readonly ReviewField[];
};

function FieldInput({
  id,
  field,
  typed,
}: {
  id: string;
  field: ReviewField;
  typed: string | undefined;
}) {
  const name = correctionName(field.field);
  const inputId = `${id}-${field.field}`;
  const value = typed ?? field.value;
  // A list or a group of fields as JSON, and text with line breaks, which a
  // one-line input would drop.
  if (field.input === "json" || value.includes("\n")) {
    return (
      <Textarea
        id={inputId}
        name={name}
        defaultValue={value}
        rows={Math.min(12, value.split("\n").length)}
        spellCheck={field.input !== "json"}
        className={field.input === "json" ? "font-mono text-xs" : undefined}
      />
    );
  }
  if (field.input === "choice" || field.input === "yes-no") {
    const options =
      field.input === "yes-no"
        ? [
            { value: "true", label: "Yes" },
            { value: "false", label: "No" },
          ]
        : field.options.map((option) => ({ value: option, label: option }));
    return (
      <NativeSelect id={inputId} name={name} defaultValue={value}>
        {field.optional && (
          <NativeSelectOption value="">Not stated</NativeSelectOption>
        )}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  }
  return (
    <Input
      id={inputId}
      name={name}
      defaultValue={value}
      inputMode={field.input === "number" ? "decimal" : undefined}
      placeholder={field.optional ? "Not stated" : undefined}
    />
  );
}

// A reviewer's answer to a document that waits: each doubtful field as WorkBot
// read it, to correct, then Approve, which files it with the corrections, or
// Reject, which files nothing.
export function ReviewForm({ action, id, round, fields }: ReviewFormProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="round" value={round} />
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <div
            key={field.field}
            className={`flex flex-col gap-1.5 ${field.input === "json" ? "sm:col-span-2" : ""}`}
          >
            <Label htmlFor={`${id}-${field.field}`}>{field.label}</Label>
            {/* Keyed by what was typed: React puts a mounted select back on
                the option it mounted with when the form resets, so a select
                whose returned value changed mounts again with it. */}
            <FieldInput
              key={
                state.values?.[correctionName(field.field)] === undefined
                  ? "read"
                  : `typed:${state.values[correctionName(field.field)]}`
              }
              id={id}
              field={field}
              typed={state.values?.[correctionName(field.field)]}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <PendingButton
          type="submit"
          name="decision"
          value="approve"
          size="sm"
          busy="Sending…"
        >
          Approve
        </PendingButton>
        <PendingButton
          type="submit"
          name="decision"
          value="reject"
          size="sm"
          variant="outline"
          busy="Sending…"
        >
          Reject
        </PendingButton>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </form>
  );
}
