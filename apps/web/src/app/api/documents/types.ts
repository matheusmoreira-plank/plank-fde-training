import { z } from "zod";
import { storedDocument } from "@/lib/document-model";
import { workRequest } from "@/lib/request-model";
import { checkUrl } from "@/lib/web";

// The contract of /api/documents: a document to file, as JSON text or a
// public page's address, or a file under "document" as form data, which the
// route checks itself. The response is the request it filed and the
// document's record.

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

export const documentResponse = z.object({
  request: workRequest,
  document: storedDocument,
});
export type DocumentResponse = z.infer<typeof documentResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
