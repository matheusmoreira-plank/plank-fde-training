"use client";

import { useActionState } from "react";
import { Button } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";
import { Label } from "@/components/atoms/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/atoms/native-select";
import type { ActionButtonState } from "@/components/molecules/action-button";

// Adds a person or a service, and shows its first key once.
export function AddUserForm({
  action,
}: {
  action: (
    state: ActionButtonState,
    formData: FormData,
  ) => Promise<ActionButtonState>;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form
      action={submit}
      className="grid gap-3 rounded-xl border p-4 sm:grid-cols-4"
    >
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" required maxLength={120} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role">Role</Label>
        <NativeSelect id="role" name="role" defaultValue="viewer">
          <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
          <NativeSelectOption value="agent">Agent</NativeSelectOption>
          <NativeSelectOption value="admin">Admin</NativeSelectOption>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="kind">Kind</Label>
        <NativeSelect id="kind" name="kind" defaultValue="person">
          <NativeSelectOption value="person">Person</NativeSelectOption>
          <NativeSelectOption value="service">Service</NativeSelectOption>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-2 sm:col-span-4">
        <Button type="submit" disabled={pending} className="self-start">
          Add, with a key
        </Button>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        {state.done && (
          <p className="font-mono text-sm break-all">{state.done}</p>
        )}
      </div>
    </form>
  );
}
