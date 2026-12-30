import { z } from "zod";
import { authorized } from "@/lib/auth";
import { config } from "@/lib/config";
import { documentName } from "@/lib/documents";
import {
  documentTypeOf,
  FILE_TYPES,
  PAGE_ADDRESS,
  PASTED_TEXT,
} from "@/lib/files";
import { documentState as stateOf } from "@/lib/inbox-state";
import { queueDocuments } from "@/inngest/queue";
import type { ReceivedFile } from "@/lib/inbox";
import { documentBody, errorResponse } from "./types";

function error(status: number, message: string, errors = {}) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
  });
}

// The document as the inbox keeps it, or the response that turns it down:
// a file by its bytes, never its name or declared type; pasted text; or a
// public page's address, which the workflow reads.
async function read(request: Request): Promise<ReceivedFile | Response> {
  // A multipart body is a file; anything else is JSON. Media types are
  // case-insensitive.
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
    // A file that opens as a zip but isn't one is no format.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = documentName(file.name);
    const typed = documentTypeOf(bytes, name);
    if ("error" in typed) {
      return error(400, "Invalid document", {
        document: [`${typed.error} Send one of ${FILE_TYPES.join(", ")}.`],
      });
    }
    return { name, mediaType: typed.type, bytes };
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
    ? {
        name: "Pasted text",
        mediaType: PASTED_TEXT,
        bytes: new TextEncoder().encode(text),
      }
    : {
        name: documentName(url ?? ""),
        mediaType: PAGE_ADDRESS,
        bytes: new TextEncoder().encode(url ?? ""),
      };
}

// Keeps the document in the inbox under the sender's id and hands it to
// the document workflow, which reads it, asks a reviewer when one is
// needed, and files it. It answers at once, 202, with the address that
// reports the document's state.
export async function POST(request: Request) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  const document = await read(request);
  if (document instanceof Response) return document;

  const { kept, failure, unsure } = await queueDocuments([document], caller.id);
  const [item] = kept;
  if (!item) {
    return error(
      503,
      unsure
        ? `WorkBot couldn't tell whether it kept the document (${failure}): check /admin/inbox before sending it again.`
        : `WorkBot couldn't keep the document: ${failure ?? "nothing was kept"}`,
    );
  }
  const state = stateOf(item);
  return Response.json(state, {
    status: 202,
    headers: { location: state.href },
  });
}
