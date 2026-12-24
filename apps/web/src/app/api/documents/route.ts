import { AISDKError, NoObjectGeneratedError } from "ai";
import { z } from "zod";
import { track } from "@/lib/analytics";
import { ChatSetupError, chatModel } from "@/lib/chat";
import { config } from "@/lib/config";
import { DocumentFilingError, documentName, ingest } from "@/lib/documents";
import { FILE_TYPES, isFileType, type Source } from "@/lib/extract";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { documentBody, documentResponse, errorResponse } from "./types";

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
    // The type is checked before a byte is read.
    if (!isFileType(file.type)) {
      return error(400, "Invalid document", {
        document: [
          `Send one of ${FILE_TYPES.join(", ")}, not ${file.type || "a file with no type"}.`,
        ],
      });
    }
    if (file.size > config.uploadLimitBytes) {
      return error(400, "Invalid document", {
        document: [
          `Send a file up to ${config.uploadLimitBytes / 1_000_000} MB.`,
        ],
      });
    }
    return {
      source: {
        kind: "file",
        data: new Uint8Array(await file.arrayBuffer()),
        mediaType: file.type,
      },
      name: documentName(file.name),
    };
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

export async function POST(request: Request) {
  const document = await read(request);
  if (document instanceof Response) return document;

  let result: Awaited<ReturnType<typeof ingest>>;
  try {
    result = await withTrace({ tenant: TENANTS.api, name: "documents" }, () =>
      ingest(document.source, document.name, chatModel({ size: "small" })),
    );
  } catch (cause) {
    if (cause instanceof ChatSetupError) return error(503, cause.message);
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
