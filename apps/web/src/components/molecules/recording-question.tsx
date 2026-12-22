"use client";

import { useActionState } from "react";
import { Input } from "@/components/atoms/input";
import { PendingButton } from "@/components/molecules/pending-button";

export type RecordingQuestionState = {
  question?: string;
  answer?: string;
  error?: string;
};

export type RecordingQuestionProps = {
  // Answers a question from the recording's frame notes.
  action: (
    state: RecordingQuestionState,
    formData: FormData,
  ) => Promise<RecordingQuestionState>;
};

// A question about a recording, answered in place from its frame notes.
export function RecordingQuestion({ action }: RecordingQuestionProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          name="question"
          aria-label="Ask about this recording"
          placeholder="Ask about it, such as what the screen said"
          maxLength={500}
          required
        />
        <PendingButton type="submit" variant="outline" busy="Asking…">
          Ask
        </PendingButton>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.answer && (
        <div className="rounded-lg bg-muted px-3 py-2 text-sm">
          <p className="font-medium">{state.question}</p>
          <p>{state.answer}</p>
        </div>
      )}
    </form>
  );
}
