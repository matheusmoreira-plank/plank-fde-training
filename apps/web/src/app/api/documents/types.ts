import { z } from "zod";
import { INBOX_STATUSES } from "@/lib/inbox-model";
import { DOCUMENT_KINDS } from "@/lib/document-model";
import { checkUrl } from "@/lib/web";

// The contract of /api/documents: a document to file, as JSON text or a
// public page's address, or a file under "document" as form data, which the
// route checks itself. Reading it takes 2 model calls and their retries,
// which is a job's work, not a request's (docs/execution.md): the route
// keeps it in the inbox and answers 202 with the address that reports it,
// GET /api/documents/<id>, until it is filed, waits for a reviewer, or
// fails.

function isPublicAddress(url: string): boolean {
  try {
    checkUrl(url);
    return true;
  } catch {
    return false;
  }
}

export const documentBody = z
  .object({
    text: z
      .string()
      .trim()
      .min(10, "Send at least 10 characters.")
      .max(100_000)
      .optional(),
    url: z
      .string()
      .refine(isPublicAddress, "Send a public http or https address.")
      .optional(),
  })
  .strict()
  .refine((body) => (body.text === undefined) !== (body.url === undefined), {
    message: "Send text or a url, one of the 2.",
    path: ["body"],
  });
export type DocumentBody = z.infer<typeof documentBody>;

// A document's state, as the address to follow reports it.
export const documentState = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(INBOX_STATUSES),
  type: z.enum(DOCUMENT_KINDS).nullable(),
  requestId: z.uuid().nullable(),
  error: z.string().nullable(),
  href: z.string(),
});
export type DocumentState = z.infer<typeof documentState>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
