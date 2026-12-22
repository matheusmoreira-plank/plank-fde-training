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

export const FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export type FileType = (typeof FILE_TYPES)[number];

export function isFileType(type: string): type is FileType {
  return (FILE_TYPES as readonly string[]).includes(type);
}

// A document: text, a public web page, or a PDF or an image, which the model
// reads itself, so the engine needs no OCR or PDF parser.
export type Source =
  | { kind: "text"; text: string }
  | { kind: "url"; url: string }
  | { kind: "file"; data: Uint8Array; mediaType: FileType };

// The most of a text or a page's text the model reads. A file goes whole,
// and is billed by its tokens.
export const MAX_TEXT = 20_000;
export const REVIEW_THRESHOLD = 0.7;
export const MAX_ATTEMPTS = 3;

function cap(text: string): string {
  return text.length > MAX_TEXT
    ? `${text.slice(0, MAX_TEXT)}\n[The document goes on; WorkBot read the first ${MAX_TEXT.toLocaleString("en-US")} characters.]`
    : text;
}

// The source as message parts. A page is read through fetchPage, which
// reaches public addresses only, checks each redirect and caps the body.
export async function content(
  source: Source,
  options: { fetch?: Fetch } = {},
): Promise<Exclude<UserContent, string>> {
  switch (source.kind) {
    case "text":
      return [{ type: "text", text: cap(source.text) }];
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
      return [{ type: "file", data: source.data, mediaType: source.mediaType }];
  }
}

const FILE_EXTENSIONS: Record<string, FileType> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

// A file on disk as a source: a PDF or an image whole, an HTML page as its
// text, and anything else as text.
export async function fromPath(path: string): Promise<Source> {
  const extension = extname(path).toLowerCase();
  const mediaType = FILE_EXTENSIONS[extension];
  if (mediaType) {
    return {
      kind: "file",
      data: new Uint8Array(await readFile(path)),
      mediaType,
    };
  }
  const text = await readFile(path, "utf8");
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
