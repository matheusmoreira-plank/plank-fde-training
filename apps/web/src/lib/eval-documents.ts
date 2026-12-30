import { readFile } from "node:fs/promises";
import path from "node:path";
import { type LanguageModel, NoObjectGeneratedError } from "ai";
import type { Page } from "playwright-core";
import { z } from "zod";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  schemas,
} from "@/lib/document-model";
import { classify } from "@/lib/documents";
import { CASE_SOURCES, type CaseSource } from "@/lib/eval";
import { extract, fromPath, route, type Source } from "@/lib/extract";
import { same } from "@/lib/same";

// The extraction eval's documents (content/eval/documents): 18 labeled
// sources, each with its kind and the fields expected.json gives it, which
// pnpm extract:eval and pnpm routes both score. Each document is classified,
// then extracted with its expected kind's schema, and scored field by field
// with same (src/lib/same.ts).

export const DOCUMENTS = path.join(
  process.cwd(),
  "content",
  "eval",
  "documents",
);

const expectedFile = z.record(
  z.string(),
  z.object({
    kind: z.enum(DOCUMENT_KINDS),
    source: z.enum(CASE_SOURCES),
    // In the smoke subset, which runs on every pull request.
    smoke: z.boolean().default(false),
    fields: z.record(z.string(), z.unknown()),
  }),
);

export type LabeledDocument = {
  file: string;
  kind: DocumentKind;
  source: CaseSource;
  smoke: boolean;
  fields: Record<string, unknown>;
};

export async function labeledDocuments(
  folder = DOCUMENTS,
): Promise<LabeledDocument[]> {
  const expected = expectedFile.parse(
    JSON.parse(await readFile(path.join(folder, "expected.json"), "utf8")),
  );
  return Object.entries(expected).map(([file, want]) => ({ file, ...want }));
}

export type Rendered = {
  source: Source;
  readAs: "PDF" | "image" | "page text" | "text";
};

// The sources are HTML and text, so the repository holds no binary files,
// and Chrome renders them at run time, on the page the getter gives: an
// invoice as a PDF and a letter or form as an image. Job postings and emails
// are read as text, without asking for the page, so every kind of input is
// measured and a run of text alone needs no Chrome.
export async function render(
  document: LabeledDocument,
  pageOf: () => Promise<Page>,
  folder = DOCUMENTS,
): Promise<Rendered> {
  const file = path.join(folder, document.file);
  if (document.kind === "invoice") {
    const page = await pageOf();
    await page.setContent(await readFile(file, "utf8"));
    return {
      source: {
        kind: "file",
        data: new Uint8Array(await page.pdf({ format: "A4" })),
        mediaType: "application/pdf",
      },
      readAs: "PDF",
    };
  }
  if (document.kind === "letter") {
    const page = await pageOf();
    await page.setContent(await readFile(file, "utf8"));
    return {
      source: {
        kind: "file",
        data: new Uint8Array(await page.screenshot({ fullPage: true })),
        mediaType: "image/png",
      },
      readAs: "image",
    };
  }
  return {
    source: await fromPath(file),
    readAs: document.file.endsWith(".html") ? "page text" : "text",
  };
}

export type DocumentResult = {
  classified: DocumentKind;
  // The expected fields, and the ones that came out wrong with what came out.
  scored: number;
  wrong: { field: string; got: unknown }[];
};

// Routes the document as production does (route in src/lib/extract.ts), so
// a text PDF is scored on its text, classifies it, then extracts it with its
// expected kind's schema, so its fields are scored even when the kind came
// out wrong.
export async function scoreDocument(
  document: LabeledDocument,
  original: Source,
  model: LanguageModel,
): Promise<DocumentResult> {
  const { source } = await route(original);
  const classified = await classify(source, model);
  let record: Record<string, unknown>;
  try {
    const { data } = await extract(source, schemas[document.kind], model);
    record = data as Record<string, unknown>;
  } catch (error) {
    // A wrong kind scores 0 whatever its fields, so a record that never fit
    // the schema after it leaves every field wrong rather than losing the
    // kind. Any other failure, such as a provider's, measured nothing.
    if (
      classified === document.kind ||
      !NoObjectGeneratedError.isInstance(error)
    ) {
      throw error;
    }
    record = {};
  }
  return {
    classified,
    scored: Object.keys(document.fields).length,
    wrong: Object.entries(document.fields)
      .filter(([field, value]) => !same(value, record[field]))
      .map(([field]) => ({ field, got: record[field] })),
  };
}

// A document's score, from 0 to 1: the share of its fields that came out
// right, or 0 when its kind came out wrong, since the pipeline then extracts
// it with the wrong kind's schema.
export function extractionScore(
  document: LabeledDocument,
  result: DocumentResult,
): number {
  if (result.classified !== document.kind) return 0;
  return result.scored === 0
    ? 1
    : (result.scored - result.wrong.length) / result.scored;
}
