"use client";

import { type ChangeEvent, useActionState, useRef, useState } from "react";
import { PendingButton } from "@/components/molecules/pending-button";

export type RecordingUploadState = { error?: string };

export type RecordingUploadProps = {
  // Reads the recording and saves it on the request.
  action: (
    state: RecordingUploadState,
    formData: FormData,
  ) => Promise<RecordingUploadState>;
  // The largest file the server takes, which is checked before sending.
  limitBytes: number;
};

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}

// Attach a recording: a hidden file input behind the button, so choosing a
// file submits the form. requestSubmit sends it through the form's action,
// so the button's pending state and the page's refresh work as for any
// form. A file over the limit is turned down here, before the upload.
export function RecordingUpload({ action, limitBytes }: RecordingUploadProps) {
  const [state, formAction] = useActionState(action, {});
  const [tooBig, setTooBig] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > limitBytes) {
      setTooBig(
        `${file.name} is ${megabytes(file.size)}; WorkBot reads recordings up to ${megabytes(limitBytes)} here.`,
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
        name="recording"
        accept="video/*"
        hidden
        onChange={chosen}
      />
      <PendingButton
        type="button"
        variant="outline"
        busy="Reading the recording…"
        onClick={() => input.current?.click()}
      >
        Attach a recording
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
