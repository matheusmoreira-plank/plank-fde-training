import type { LanguageModel } from "ai";
import { z } from "zod";
import { DOCUMENT_KINDS, type DocumentKind } from "@/lib/document-model";
import { extract, type Source } from "@/lib/extract";
import type { Fetch } from "@/lib/web";

// Documents that arrive at WorkBot, read in 2 passes: a cheap first pass
// names the kind of document, and the kind decides the schema for the full
// pass (src/lib/extract.ts).

const Kind = z.object({
  kind: z
    .enum(DOCUMENT_KINDS)
    .describe(
      "invoice: a bill, an invoice or a receipt for goods or services, with amounts. email: an email message, with a sender, recipients and a subject. letter: a letter, or a form someone filled in, such as an application or a registration. job: a job posting or vacancy.",
    ),
});

export async function classify(
  source: Source,
  model: LanguageModel,
  options: { fetch?: Fetch } = {},
): Promise<DocumentKind> {
  const { data } = await extract(source, Kind, model, options);
  return data.kind;
}
