"use client";

import { useActionState } from "react";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import { PendingButton } from "@/components/molecules/pending-button";
import { QueryResult } from "@/components/molecules/query-result";
import { type AskedQuery, MAX_QUESTION } from "@/lib/sheet-model";

export type SheetQuestionState = {
  question?: string;
  answer?: string;
  queries?: AskedQuery[];
  error?: string;
};

// A question about a sheet, and its answer with each query's SQL and rows
// under it, refused ones too.
export function SheetQuestion({
  action,
}: {
  action: (
    state: SheetQuestionState,
    formData: FormData,
  ) => Promise<SheetQuestionState>;
}) {
  const [state, formAction] = useActionState(action, {});
  return (
    <section className="flex flex-col gap-4" aria-labelledby="ask">
      <form action={formAction} className="flex flex-col gap-2">
        <Label id="ask" htmlFor="question">
          Ask a question about the sheet
        </Label>
        <div className="flex gap-2">
          <Input
            id="question"
            name="question"
            defaultValue={state.question}
            maxLength={MAX_QUESTION}
            placeholder="Which sales rep brought in the most revenue in December?"
            required
          />
          <PendingButton busy="Querying…">Ask</PendingButton>
        </div>
      </form>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.answer !== undefined && (
        <div className="flex flex-col gap-4">
          <p className="whitespace-pre-wrap">{state.answer}</p>
          {state.queries && state.queries.length > 0 && (
            <div className="flex flex-col gap-4">
              <h3 className="text-sm font-medium text-muted-foreground">
                The{" "}
                {state.queries.length === 1
                  ? "query"
                  : `${state.queries.length} queries`}{" "}
                behind it
              </h3>
              {state.queries.map((query, index) => (
                <QueryResult key={index} query={query} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
