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
  // The most the server takes in one upload, which is checked before
  // sending: one file's size, or a batch's together.
  limitBytes: number;
  // Lets the picker take several files at once, up to maxFiles.
  multiple?: boolean;
  maxFiles?: number;
};

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}

// Why the chosen files can't go, or null when they can.
export function uploadProblem(
  files: readonly { name: string; size: number }[],
  { limitBytes, maxFiles }: { limitBytes: number; maxFiles?: number },
): string | null {
  if (maxFiles !== undefined && files.length > maxFiles) {
    return `Choose up to ${maxFiles} files at once; these are ${files.length}.`;
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total <= limitBytes) return null;
  return files.length === 1
    ? `${files[0].name} is ${megabytes(total)}; WorkBot reads files up to ${megabytes(limitBytes)} here.`
    : `These ${files.length} files are ${megabytes(total)} together; WorkBot reads up to ${megabytes(limitBytes)} at once here.`;
}

// A button that uploads a file, or several: a hidden file input behind it,
// so choosing files submits the form. requestSubmit sends it through the
// form's action, so the button's pending state, and a refresh or a redirect
// after it, work as for any form. Files over the limit are turned down here,
// before the upload.
export function FileUpload({
  action,
  name,
  accept,
  label,
  busy,
  limitBytes,
  multiple = false,
  maxFiles,
}: FileUploadProps) {
  const [state, formAction] = useActionState(action, {});
  const [tooBig, setTooBig] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    if (files.length === 0) return;
    const problem = uploadProblem(files, { limitBytes, maxFiles });
    if (problem) {
      setTooBig(problem);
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
        multiple={multiple}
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
