"use client";

import { useActionState } from "react";
import { Button } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/atoms/native-select";
import { Textarea } from "@/components/atoms/textarea";
import { FormField } from "@/components/molecules/form-field";

export type RequestFormValues = {
  title: string;
  details: string;
  team: string;
  priority: string;
};

export type RequestFormState = {
  errors: Partial<Record<keyof RequestFormValues, string[]>>;
  values: RequestFormValues;
};

export type Option = { value: string; label: string };

export type RequestFormProps = {
  action: (
    state: RequestFormState,
    formData: FormData,
  ) => Promise<RequestFormState>;
  teams: Option[];
  priorities: Option[];
};

const initialState: RequestFormState = {
  errors: {},
  values: { title: "", details: "", team: "", priority: "normal" },
};

// Native selects, not shadcn's Radix Select, so the form submits without
// JavaScript. The pending state is an enhancement on top.
export function RequestForm({ action, teams, priorities }: RequestFormProps) {
  const [{ errors, values }, formAction, pending] = useActionState(
    action,
    initialState,
  );

  const invalid = (field: keyof RequestFormValues) =>
    errors[field]?.length
      ? { "aria-invalid": true, "aria-describedby": `${field}-error` }
      : {};

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <FormField id="title" label="Title" errors={errors.title}>
        <Input
          id="title"
          name="title"
          defaultValue={values.title}
          maxLength={120}
          required
          {...invalid("title")}
        />
      </FormField>

      <FormField id="details" label="Details" errors={errors.details}>
        <Textarea
          id="details"
          name="details"
          defaultValue={values.details}
          maxLength={2000}
          rows={5}
          {...invalid("details")}
        />
      </FormField>

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField id="team" label="Team" errors={errors.team}>
          <NativeSelect
            // React resets the form after the action, and a select resets to
            // the option selected when it mounted. Keying it on the value
            // remounts it with the value the action returned.
            key={`team-${values.team}`}
            id="team"
            name="team"
            defaultValue={values.team}
            required
            className="w-full"
            {...invalid("team")}
          >
            <NativeSelectOption value="" disabled>
              Choose a team
            </NativeSelectOption>
            {teams.map((team) => (
              <NativeSelectOption key={team.value} value={team.value}>
                {team.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>

        <FormField id="priority" label="Priority" errors={errors.priority}>
          <NativeSelect
            key={`priority-${values.priority}`}
            id="priority"
            name="priority"
            defaultValue={values.priority}
            className="w-full"
            {...invalid("priority")}
          >
            {priorities.map((priority) => (
              <NativeSelectOption key={priority.value} value={priority.value}>
                {priority.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
      </div>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Filing…" : "File request"}
        </Button>
      </div>
    </form>
  );
}
