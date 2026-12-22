"use client";

import { type ChangeEvent, useActionState, useRef, useState } from "react";
import { PendingButton } from "@/components/molecules/pending-button";

export type FileUploadState = { error?: string };

export type FileUploadProps = {
  // Reads the file, such as a recording or a document.
  action: (
    state: FileUploadState,
    formData: FormData,
  ) => Promise<FileUploadState>;
  // The form field the file goes under, and the files the picker offers.
  name: string;
  accept: string;
  // What the button says, and what it says while the action runs.
  label: string;
  busy: string;
  // The largest file the server takes, which is checked before sending.
  limitBytes: number;
};

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}

// A button that uploads a file: a hidden file input behind it, so choosing a
// file submits the form. requestSubmit sends it through the form's action,
// so the button's pending state, and a refresh or a redirect after it, work
// as for any form. A file over the limit is turned down here, before the
// upload.
export function FileUpload({
  action,
  name,
  accept,
  label,
  busy,
  limitBytes,
}: FileUploadProps) {
  const [state, formAction] = useActionState(action, {});
  const [tooBig, setTooBig] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > limitBytes) {
      setTooBig(
        `${file.name} is ${megabytes(file.size)}; WorkBot reads files up to ${megabytes(limitBytes)} here.`,
      );
      event.target.value = "";
      return;
    }
    setTooBig(null);
    event.target.form?.requestSubmit();
  };

  const problem = tooBig ?? state.error;
  return (
    <form action={formAction} className="flex flex-col items-end gap-2">
      <input
        ref={input}
        type="file"
        name={name}
        accept={accept}
        hidden
        onChange={chosen}
      />
      <PendingButton
        type="button"
        variant="outline"
        busy={busy}
        onClick={() => input.current?.click()}
      >
        {label}
      </PendingButton>
      {problem && (
        <p
          role="alert"
          className="max-w-xs text-right text-sm text-destructive"
        >
          {problem}
        </p>
      )}
    </form>
  );
}
