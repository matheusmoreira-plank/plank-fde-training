import { AISDKError, NoObjectGeneratedError } from "ai";
import { z } from "zod";
import { track } from "@/lib/analytics";
import { ModelSetupError, modelFor } from "@/lib/routing";
import { config } from "@/lib/config";
import { holdForReview } from "@/inngest/queue";
import {
  DocumentFilingError,
  documentName,
  ingest,
  InvoiceHeld,
} from "@/lib/documents";
import { NotAWordDocument } from "@/lib/docx";
import { DocumentTooLong, type Source } from "@/lib/extract";
import { documentTypeOf, FILE_TYPES } from "@/lib/files";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import {
  documentBody,
  documentResponse,
  errorResponse,
  heldResponse,
} from "./types";
import { authorized } from "@/lib/auth";

// Classifying and reading a document are 2 model calls, with a PDF or an
// image in each.
export const maxDuration = 120;

function error(status: number, message: string, errors = {}) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
  });
}

// The document as a source and a name, or the response that turns it down.
async function read(
  request: Request,
): Promise<{ source: Source; name: string } | Response> {
  // A multipart body is a file; anything else is JSON.
  // Media types are case-insensitive.
  if (
    request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("multipart/form-data")
  ) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return error(400, "The form data couldn't be read");
    }
    const file = form.get("document");
    if (!(file instanceof File) || file.size === 0) {
      return error(400, "Invalid document", {
        document: ["Send a file under document."],
      });
    }
    if (file.size > config.uploadLimitBytes) {
      return error(400, "Invalid document", {
        document: [
          `Send a file up to ${config.uploadLimitBytes / 1_000_000} MB.`,
        ],
      });
    }
    // The type comes from the bytes, never the file's name or the type it
    // declares, and a file that opens as a zip but isn't one is no format.
    const data = new Uint8Array(await file.arrayBuffer());
    const name = documentName(file.name);
    const typed = documentTypeOf(data, name);
    if ("error" in typed) {
      return error(400, "Invalid document", {
        document: [`${typed.error} Send one of ${FILE_TYPES.join(", ")}.`],
      });
    }
    return { source: { kind: "file", data, mediaType: typed.type }, name };
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Body is not JSON");
  }
  const parsed = documentBody.safeParse(body);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    return error(400, "Invalid document", {
      ...fieldErrors,
      ...(formErrors.length > 0 && { body: formErrors }),
    });
  }
  const { text, url } = parsed.data;
  return text !== undefined
    ? { source: { kind: "text", text }, name: "Pasted text" }
    : {
        source: { kind: "url", url: url ?? "" },
        name: documentName(url ?? ""),
      };
}

// An invoice the rules flag waits for a reviewer in the inbox, whose run
// files it once approved (holdForReview).
async function held(
  document: { source: Source; name: string },
  cause: InvoiceHeld,
): Promise<Response> {
  const hold = await holdForReview(
    document.source,
    document.name,
    undefined,
    cause,
  );
  if ("item" in hold) {
    return Response.json(
      heldResponse.parse({
        held: { id: hold.item.id, name: hold.item.name, reason: cause.message },
      }),
      { status: 202 },
    );
  }
  if ("notAFile" in hold) {
    return error(
      409,
      `${cause.message} Upload the invoice as a file to /admin/inbox, where it waits for the reviewer.`,
    );
  }
  return error(
    503,
    hold.unsure
      ? `${cause.message} WorkBot couldn't tell whether it kept it for the reviewer (${hold.failure}): check /admin/inbox before sending it again.`
      : `${cause.message} WorkBot couldn't keep it for the reviewer: ${hold.failure}`,
  );
}

export async function POST(request: Request) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  const document = await read(request);
  if (document instanceof Response) return document;

  let result: Awaited<ReturnType<typeof ingest>>;
  try {
    result = await withTrace({ tenant: TENANTS.api, name: "documents" }, () =>
      ingest(document.source, document.name, modelFor("extract")),
    );
  } catch (cause) {
    if (cause instanceof InvoiceHeld) return held(document, cause);
    if (cause instanceof ModelSetupError) return error(503, cause.message);
    // A Word file whose text part doesn't read, or is too long to read
    // whole, is the sender's to fix.
    if (cause instanceof NotAWordDocument || cause instanceof DocumentTooLong) {
      return error(400, "Invalid document", { document: [cause.message] });
    }
    // The model's record wasn't readable, or didn't make a valid request:
    // the model's fault, not the sender's.
    if (NoObjectGeneratedError.isInstance(cause)) {
      return error(502, "The document came back unreadable");
    }
    if (cause instanceof DocumentFilingError) return error(502, cause.message);
    // A page that couldn't be read, such as one that answered 404 or sits
    // on a private network, is the sender's to fix.
    if (
      document.source.kind === "url" &&
      cause instanceof Error &&
      !AISDKError.isInstance(cause)
    ) {
      return error(400, "The page couldn't be read", {
        url: [cause.message],
      });
    }
    throw cause;
  }

  await track("request_submitted", {
    requestId: result.request.id,
    team: result.request.team,
    priority: result.request.priority,
    channel: "document",
  });
  return Response.json(documentResponse.parse(result), { status: 201 });
}
