import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import {
  generateText,
  type LanguageModel,
  type ModelMessage,
  NoObjectGeneratedError,
  Output,
  type UserContent,
} from "ai";
import { z } from "zod";
import type { Path } from "@/lib/document-model";
import { docxText } from "@/lib/docx";
import { DOCX, type FileType, formatOf, XLSX } from "@/lib/files";
import { pdfPages, scanned } from "@/lib/pdf";
import type { Usage } from "@/lib/providers";
import { extractText, type Fetch, fetchPage, pageText } from "@/lib/web";

// The extraction engine: a document in, a record that fits a Zod schema out.
// The model fills the schema in through its provider's structured mode, and
// the AI SDK validates the result with Zod. A schema can't promise the
// content fits, though, such as a number written as text, so a record that
// fails goes back to the model with its own output and the reason, and the
// next attempt is a correction rather than a fresh guess. The model also says
// how sure it is of each field, and the fields under the threshold are
// marked for a person to check. Its confidence is a self-report, useful for
// triage, not a probability.

export { FILE_TYPES, type FileType, isFileType } from "@/lib/files";

// A document: text, a public web page, or a file: a PDF or an image, which
// the model can read itself, or a Word document, read as its text.
export type Source =
  // whole: a routed document's own text, which goes whole up to
  // MAX_DOCUMENT rather than cut at MAX_TEXT.
  | { kind: "text"; text: string; whole?: boolean }
  | { kind: "url"; url: string }
  | { kind: "file"; data: Uint8Array; mediaType: FileType };

// The most of a text or a page's text the model reads. A file goes whole,
// and is billed by its tokens.
export const MAX_TEXT = 20_000;
// The most of a document's own text, a PDF's text layer or a Word file's,
// the model reads: about 40,000 tokens. A longer PDF goes as the file, and
// a longer Word file is turned down, as cutting it could drop its changes.
export const MAX_DOCUMENT = 150_000;
export const REVIEW_THRESHOLD = 0.7;
export const MAX_ATTEMPTS = 3;

function cap(text: string, most = MAX_TEXT): string {
  return text.length > most
    ? `${text.slice(0, most)}\n[The document goes on; WorkBot read the first ${most.toLocaleString("en-US")} characters.]`
    : text;
}

export class DocumentTooLong extends Error {
  constructor(length: number) {
    super(
      `The document's text is ${length.toLocaleString("en-US")} characters, and WorkBot reads up to ${MAX_DOCUMENT.toLocaleString("en-US")} without cutting it. Split it, and send each part.`,
    );
    this.name = "DocumentTooLong";
  }
}

// A Word file's text, whole, or DocumentTooLong.
function wordText(data: Uint8Array): string {
  const text = docxText(data);
  if (text.length > MAX_DOCUMENT) throw new DocumentTooLong(text.length);
  return text;
}

// The source as message parts. A page is read through fetchPage, which
// reaches public addresses only, checks each redirect and caps the body.
export async function content(
  source: Source,
  options: { fetch?: Fetch } = {},
): Promise<Exclude<UserContent, string>> {
  switch (source.kind) {
    case "text":
      return [
        {
          type: "text",
          text: cap(source.text, source.whole ? MAX_DOCUMENT : MAX_TEXT),
        },
      ];
    case "url": {
      const page = await fetchPage(source.url, { fetch: options.fetch });
      const { title, text } = pageText(page, MAX_TEXT);
      return [
        {
          type: "text",
          text: `${title ? `${title}\n` : ""}${page.url}\n\n${text}`,
        },
      ];
    }
    case "file":
      // No model reads Word, so a document that wasn't routed goes as its
      // text too.
      return source.mediaType === DOCX
        ? [{ type: "text", text: wordText(source.data) }]
        : [{ type: "file", data: source.data, mediaType: source.mediaType }];
  }
}

// The path a document takes, and the source to send down it. A PDF with a
// text layer goes as its pages' text, labeled Page 1, Page 2; a scan, an
// image, or a PDF whose text can't be read goes as the file; a Word
// document as its text, with its tracked changes marked. file forces the
// file, to compare the paths on one PDF. The pages are averaged, so a typed
// cover on top of scanned pages sends the whole file as text and loses the
// scans: splitting a document by page or region is not built.
export async function route(
  source: Source,
  { file = false }: { file?: boolean } = {},
): Promise<{ path: Path; source: Source }> {
  if (source.kind !== "file") return { path: "text", source };
  if (source.mediaType === DOCX) {
    return {
      path: "text",
      source: { kind: "text", text: wordText(source.data), whole: true },
    };
  }
  if (source.mediaType !== "application/pdf" || file) {
    return { path: "file", source };
  }
  let pages: string[];
  try {
    pages = await pdfPages(source.data);
  } catch {
    return { path: "file", source };
  }
  if (scanned(pages)) return { path: "file", source };
  const text = pages
    .map((page, index) => `Page ${index + 1}\n${page.trim()}`)
    .join("\n\n");
  // A text too long to send whole goes as the file, which goes whole.
  if (text.length > MAX_DOCUMENT) return { path: "file", source };
  return { path: "text", source: { kind: "text", text, whole: true } };
}

// A file on disk as a source, by its bytes: a PDF, an image or a Word
// document whole; a workbook turned down, as a sheet goes to
// /admin/sheets; an HTML page as its text; and anything else as text.
export async function fromPath(path: string): Promise<Source> {
  const extension = extname(path).toLowerCase();
  const data = new Uint8Array(await readFile(path));
  const format = formatOf(data);
  if (format === XLSX) {
    throw new Error(
      `${path} is a spreadsheet: upload it on /admin/sheets, where WorkBot answers questions about it in SQL.`,
    );
  }
  if (format) return { kind: "file", data, mediaType: format };
  const text = new TextDecoder().decode(data);
  if (extension === ".html" || extension === ".htm") {
    const page = extractText(text, MAX_TEXT);
    return {
      kind: "text",
      text: page.title ? `${page.title}\n\n${page.text}` : page.text,
    };
  }
  return { kind: "text", text };
}

export type Extraction<T> = {
  data: T;
  // How sure the model is of each top-level field, from 0 to 1.
  confidence: Record<string, number>;
  // The fields under the threshold, for a person to check.
  review: string[];
  attempts: number;
  usage: Usage;
};

const INSTRUCTIONS = `You read a document and fill in a record from it. Fill each field from what the document states, as the field's description says. Where the document doesn't state a value, use null, or an empty list, and never invent one.

For each top-level field of data, give your confidence from 0 to 1 that it is right: 1 when the document states it plainly, lower when you read it from context, had to guess at a layout, or the text was hard to make out.`;

// Why an output failed: the innermost cause, which is Zod's issues for a
// record that doesn't fit and the parser's message for broken JSON.
function reason(error: NoObjectGeneratedError): string {
  let cause: unknown = error.cause;
  while (cause instanceof Error && cause.cause instanceof Error) {
    cause = cause.cause;
  }
  if (cause instanceof z.ZodError) return z.prettifyError(cause);
  return cause instanceof Error ? cause.message : error.message;
}

export async function extract<Schema extends z.ZodObject>(
  source: Source,
  schema: Schema,
  model: LanguageModel,
  {
    attempts = MAX_ATTEMPTS,
    threshold = REVIEW_THRESHOLD,
    fetch,
  }: { attempts?: number; threshold?: number; fetch?: Fetch } = {},
): Promise<Extraction<z.infer<Schema>>> {
  // The confidence comes as a list of { field, score }, since OpenAI's
  // strict mode can't express an object with open keys.
  const wrapped = z.object({
    data: schema,
    confidence: z
      .array(
        z.object({
          field: z.string().describe("A top-level field of data"),
          score: z.number().describe("From 0 to 1"),
        }),
      )
      .describe("Your confidence in each top-level field of data"),
  });
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: "The document:" },
        ...(await content(source, { fetch })),
      ],
    },
  ];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const bill = (used: { inputTokens?: number; outputTokens?: number }) => {
    usage.inputTokens += used.inputTokens ?? 0;
    usage.outputTokens += used.outputTokens ?? 0;
  };

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await generateText({
        model,
        instructions: INSTRUCTIONS,
        messages,
        output: Output.object({ schema: wrapped }),
        maxOutputTokens: 8_000,
        // Nothing is stored at OpenAI, as with the chat.
        providerOptions: { openai: { store: false } },
      });
      bill(result.usage);
      // Zod can't infer the wrapper's output through the generic schema, so
      // its shape is named here; Output.object has validated it.
      const output = result.output as {
        data: z.infer<Schema>;
        confidence: { field: string; score: number }[];
      };
      const scores = new Map(
        output.confidence.map(({ field, score }) => [
          field,
          Math.min(1, Math.max(0, score)),
        ]),
      );
      // A field the model gave no score is one to check.
      const confidence = Object.fromEntries(
        Object.keys(schema.shape).map((field) => [
          field,
          scores.get(field) ?? 0,
        ]),
      );
      return {
        data: output.data,
        confidence,
        review: Object.keys(confidence).filter(
          (field) => confidence[field] < threshold,
        ),
        attempts: attempt,
        usage,
      };
    } catch (error) {
      if (!NoObjectGeneratedError.isInstance(error)) throw error;
      if (error.usage) bill(error.usage);
      if (attempt >= attempts) throw error;
      // The model's own output, then why it didn't fit.
      messages.push(
        { role: "assistant", content: error.text || "(no output)" },
        {
          role: "user",
          content: `That did not match the schema: ${reason(error)}. Return the corrected record only.`,
        },
      );
    }
  }
}
