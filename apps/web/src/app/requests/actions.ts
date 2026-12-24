"use server";

import { redirect } from "next/navigation";
import type {
  RequestFormState,
  RequestFormValues,
} from "@/components/organisms/request-form";
import { track } from "@/lib/analytics";
import { chatModel } from "@/lib/chat";
import { config } from "@/lib/config";
import { documentName, ingest } from "@/lib/documents";
import { isFileType } from "@/lib/extract";
import { createRequest } from "@/lib/requests";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";

export async function submitRequest(
  _state: RequestFormState,
  formData: FormData,
): Promise<RequestFormState> {
  const values: RequestFormValues = {
    title: String(formData.get("title") ?? ""),
    details: String(formData.get("details") ?? ""),
    team: String(formData.get("team") ?? ""),
    priority: String(formData.get("priority") ?? ""),
  };

  const result = await createRequest(values);
  if (!result.ok) {
    // The names of the fields that failed, never what was typed in them.
    // The team and priority go along when they passed, as on every later
    // step, so failures can be broken down by team.
    await track("request_submit_failed", {
      fields: Object.keys(result.errors).sort().join(","),
      ...(!result.errors.team && { team: values.team }),
      ...(!result.errors.priority && { priority: values.priority }),
    });
    return { errors: result.errors, values };
  }

  const { request } = result;
  await track("request_submitted", {
    requestId: request.id,
    team: request.team,
    priority: request.priority,
  });

  // redirect throws, so nothing after it runs.
  redirect("/requests");
}

// What the document upload shows: nothing, or why the document wasn't filed.
export type DocumentFormState = { error?: string };

// Files a PDF or an image as a request: WorkBot names its kind, reads its
// record, files the request for the team that owns it, and opens it. The
// file's type is checked before a byte is read.
export async function submitDocument(
  _state: DocumentFormState,
  formData: FormData,
): Promise<DocumentFormState> {
  const file = formData.get("document");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a PDF or an image to file." };
  }
  if (!isFileType(file.type)) {
    return {
      error: `${documentName(file.name)} isn't a PDF or a PNG, JPEG or WebP image.`,
    };
  }
  if (file.size > config.uploadLimitBytes) {
    return {
      error: `${documentName(file.name)} is over ${config.uploadLimitBytes / 1_000_000} MB, the most WorkBot reads here.`,
    };
  }

  let filed: Awaited<ReturnType<typeof ingest>>;
  try {
    const source = {
      kind: "file" as const,
      data: new Uint8Array(await file.arrayBuffer()),
      mediaType: file.type,
    };
    filed = await withTrace(
      { tenant: TENANTS.admin, name: "requests/file-document" },
      () =>
        ingest(source, documentName(file.name), chatModel({ size: "small" })),
    );
  } catch (cause) {
    return {
      error: `WorkBot couldn't read ${documentName(file.name)}: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }

  const { request } = filed;
  await track("request_submitted", {
    requestId: request.id,
    team: request.team,
    priority: request.priority,
    channel: "document",
  });
  // redirect throws, so nothing after it runs.
  redirect(`/requests/${request.id}`);
}
