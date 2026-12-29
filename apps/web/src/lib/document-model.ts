import { z } from "zod";

// What WorkBot reads out of a document: one Zod schema per kind of document.
// The model fills a schema in through its provider's structured mode, which
// the AI SDK picks from the same schema: Anthropic's structured outputs, or
// OpenAI's strict JSON Schema. Strict mode needs every field required and no
// object open to other keys, so a field a document may not state is
// nullable, never optional. Each field's description is what the model reads
// to fill it, so it says what belongs there. Dates come back as YYYY-MM-DD
// strings: a schema can't parse "October 1, 2026", but the model can.

const date = (what: string) =>
  z
    .string()
    .nullable()
    .describe(`${what}, as YYYY-MM-DD; null when not stated`);

const amount = (what: string) =>
  z
    .number()
    .describe(
      `${what}, as a number: no currency symbol and no thousands separators`,
    );

export const Invoice = z.object({
  vendor: z
    .string()
    .describe("The company that issued the invoice and is to be paid"),
  vendorEmail: z
    .string()
    .nullable()
    .describe(
      "The vendor's email address as printed, or null when none is given",
    ),
  vendorPhone: z
    .string()
    .nullable()
    .describe(
      "The vendor's phone number as printed, or null when none is given",
    ),
  number: z
    .string()
    .describe("The invoice number as printed, such as INV-4471"),
  issued: date("The date the invoice was issued"),
  due: date("The date payment is due"),
  currency: z
    .string()
    .describe("The currency's ISO 4217 code, such as USD, EUR or GBP"),
  lines: z
    .array(
      z.object({
        description: z.string().describe("What the line charges for"),
        quantity: z
          .number()
          .nullable()
          .describe("How many, or null when the line gives no quantity"),
        unitPrice: amount("The price of one").nullable(),
        amount: amount("The line's total"),
      }),
    )
    .describe("Each line item, in the order printed"),
  subtotal: amount("The total before tax").nullable(),
  tax: amount("The tax charged").nullable(),
  total: amount("The amount due in all"),
  terms: z
    .string()
    .nullable()
    .describe(
      "The payment terms as written, such as Net 30; null when none are stated. Whether it is paid goes in paid.",
    ),
  paid: z
    .boolean()
    .describe(
      "true only when the document says the whole amount has been paid, such as a receipt marked paid in full. false for anything still owed, partly paid, or to be paid later.",
    ),
});
export type Invoice = z.infer<typeof Invoice>;

export const EMAIL_INTENTS = [
  "complaint",
  "request",
  "question",
  "information",
] as const;
export const URGENCIES = ["low", "medium", "high"] as const;

export const Email = z.object({
  from: z.string().describe("The sender, with their address as written"),
  to: z.array(z.string()).describe("Each recipient, as written"),
  subject: z.string().describe("The subject line, or an empty string"),
  intent: z
    .enum(EMAIL_INTENTS)
    .describe(
      "complaint: something went wrong and the sender is unhappy about it, even when they ask for a fix, a replacement or a refund. request: the sender asks for something to be done, such as leave or an approval, and nothing went wrong. question: the sender wants to know something. information: the sender tells the reader something and asks for nothing, such as an FYI.",
    ),
  actions: z
    .array(z.string())
    .describe(
      "Each thing the email asks the reader to do, in a few words; empty when it asks for nothing",
    ),
  urgency: z
    .enum(URGENCIES)
    .describe(
      "high: work or a customer is blocked now, or a deadline is within 2 days. medium: it needs an answer this week. low: no deadline, or for information only.",
    ),
});
export type Email = z.infer<typeof Email>;

export const Letter = z.object({
  from: z
    .string()
    .describe(
      "Who wrote the letter or filled in the form, with their organization when given",
    ),
  to: z
    .string()
    .nullable()
    .describe("Who it is addressed to, or null when not stated"),
  date: date("The date written on it"),
  subject: z
    .string()
    .nullable()
    .describe("Its subject or the form's title, or null when not stated"),
  summary: z.string().describe("What it says, in one or two sentences"),
  fields: z
    .array(
      z.object({
        name: z.string().describe("The field's label, or what the fact is"),
        value: z.string().describe("Its value, as written"),
      }),
    )
    .describe(
      "Each filled field of a form, or each name, date, amount or reference a letter states, with its value",
    ),
  requested: z
    .array(z.string())
    .describe(
      "Each thing the writer, or the person who filled the form in, asks for, in a few words, such as the item on an equipment request; not the form's own printed instructions. Empty when it asks for nothing.",
    ),
});
export type Letter = z.infer<typeof Letter>;

export const WORKPLACES = ["remote", "hybrid", "onsite"] as const;

export const JobPosting = z.object({
  title: z.string().describe("The job title as posted"),
  company: z.string().describe("The company that is hiring"),
  location: z
    .string()
    .nullable()
    .describe("Where the job is, as written, or null when not stated"),
  salary: z
    .object({
      min: z.number().nullable().describe("The lowest pay, as a number"),
      max: z.number().nullable().describe("The highest pay, as a number"),
      currency: z
        .string()
        .nullable()
        .describe("The currency's ISO 4217 code, such as USD"),
      period: z
        .enum(["hour", "year"])
        .nullable()
        .describe("Whether the pay is per hour or per year"),
    })
    .nullable()
    .describe("The pay range, or null when the posting gives none"),
  requirements: z
    .array(z.string())
    .describe("Each skill, qualification or experience the candidate needs"),
  responsibilities: z
    .array(z.string())
    .describe("Each thing the job involves doing"),
  workplace: z
    .enum(WORKPLACES)
    .nullable()
    .describe(
      "remote: from anywhere, or from home. hybrid: some days in an office and some at home. onsite: at a workplace every working day. null when the posting doesn't say.",
    ),
});
export type JobPosting = z.infer<typeof JobPosting>;

export const DOCUMENT_KINDS = ["invoice", "email", "letter", "job"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  invoice: "Invoice",
  email: "Email",
  letter: "Letter or form",
  job: "Job posting",
};

// A field's name in words: unitPrice becomes "Unit price".
export function fieldLabel(field: string): string {
  const words = field.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Each kind's schema, by its name.
export const schemas = {
  invoice: Invoice,
  email: Email,
  letter: Letter,
  job: JobPosting,
} as const satisfies Record<DocumentKind, z.ZodObject>;

// Fields a kind gained after records of it were stored, with the value such
// a record reads as: an invoice read before Day 28 has no vendor's email or
// phone. A stored record is checked against its schema through this, so
// one still under review can be approved.
const ADDED_FIELDS: Partial<Record<DocumentKind, Record<string, unknown>>> = {
  invoice: { vendorEmail: null, vendorPhone: null },
};

export function withAddedFields(
  type: DocumentKind,
  data: Record<string, unknown>,
): Record<string, unknown> {
  return { ...ADDED_FIELDS[type], ...data };
}

// A document's record, with its kind, so each kind's code sees its own type.
export type DocumentRecord =
  | { type: "invoice"; data: Invoice }
  | { type: "email"; data: Email }
  | { type: "letter"; data: Letter }
  | { type: "job"; data: JobPosting };

// A document as WorkBot keeps it on a request: the record, how sure the
// model was of each field, and the fields to check. The queries live in
// src/lib/document-store.ts.
export const storedDocument = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  type: z.enum(DOCUMENT_KINDS),
  name: z.string(),
  data: z.record(z.string(), z.unknown()),
  confidence: z.record(z.string(), z.number()),
  review: z.array(z.string()),
  createdAt: z.iso.datetime(),
});
export type StoredDocument = z.infer<typeof storedDocument>;
