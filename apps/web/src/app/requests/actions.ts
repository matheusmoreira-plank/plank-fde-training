"use server";

import { requireUser } from "@/lib/auth";

import { redirect } from "next/navigation";
import type {
  RequestFormState,
  RequestFormValues,
} from "@/components/organisms/request-form";
import { track } from "@/lib/analytics";
import { modelFor } from "@/lib/routing";
import { config } from "@/lib/config";
import { holdForReview } from "@/inngest/queue";
import { documentName, ingest, InvoiceHeld } from "@/lib/documents";
import type { Source } from "@/lib/extract";
import { documentTypeOf } from "@/lib/files";
import { createRequest } from "@/lib/requests";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { visitorId } from "@/lib/visitor";

export async function submitRequest(
  _state: RequestFormState,
  formData: FormData,
): Promise<RequestFormState> {
  await requireUser("agent");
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

// Files a PDF, an image or a Word document as a request: WorkBot names its
// kind, reads its record, files the request for the team that owns it, and
// opens it. The file's size is checked before a byte is read, and its type
// from its bytes.
export async function submitDocument(
  _state: DocumentFormState,
  formData: FormData,
): Promise<DocumentFormState> {
  await requireUser("agent");
  const file = formData.get("document");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a PDF, an image or a Word file to file." };
  }
  if (file.size > config.uploadLimitBytes) {
    return {
      error: `${documentName(file.name)} is over ${config.uploadLimitBytes / 1_000_000} MB, the most WorkBot reads here.`,
    };
  }

  let filed: Awaited<ReturnType<typeof ingest>>;
  const name = documentName(file.name);
  // The file as read, for an invoice held for review; a read that fails is
  // the upload's error.
  let source: Source | undefined;
  try {
    // The type is read from the bytes, never the file's name or the type
    // the browser declares.
    const data = new Uint8Array(await file.arrayBuffer());
    const typed = documentTypeOf(data, name);
    if ("error" in typed) return { error: typed.error };
    const read: Source = { kind: "file", data, mediaType: typed.type };
    source = read;
    filed = await withTrace(
      { tenant: TENANTS.admin, name: "requests/file-document" },
      () => ingest(read, name, modelFor("extract")),
    );
  } catch (cause) {
    // An invoice the rules flag waits for a reviewer in the inbox, which
    // the uploader is taken to.
    if (cause instanceof InvoiceHeld && source) {
      const hold = await holdForReview(source, name, await visitorId(), cause);
      if ("item" in hold) redirect("/admin/inbox");
      return {
        error:
          "unsure" in hold && hold.unsure
            ? `${cause.message} WorkBot couldn't tell whether it kept ${name} for the reviewer (${hold.failure}): check /admin/inbox before uploading it again.`
            : `${cause.message} WorkBot couldn't keep ${name} for the reviewer: ${"failure" in hold ? hold.failure : "it isn't a file"}`,
      };
    }
    return {
      error: `WorkBot couldn't read ${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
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
