import type { LanguageModel } from "ai";
import { z } from "zod";
import { customer, teamLabel } from "@/lib/customer";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type DocumentRecord,
  schemas,
  type StoredDocument,
} from "@/lib/document-model";
import { fileDocument } from "@/lib/document-store";
import { extract, route, type Source } from "@/lib/extract";
import type { Priority, Team, WorkRequest } from "@/lib/request-model";
import { applyRules, type Flag } from "@/lib/rules";
import type { RuleChange } from "@/lib/ticket-model";
import type { Fetch } from "@/lib/web";

// Documents that arrive at WorkBot, read in 2 passes and filed as requests.
// A cheap first pass names the kind of document, and the kind decides the
// schema for the full pass (src/lib/extract.ts): the routing workflow, which
// classifies an input and hands it to a task made for its kind. The record
// then becomes a request for the team that owns it, and stays on the request
// with the fields a person should check.

const Kind = z.object({
  kind: z
    .enum(DOCUMENT_KINDS)
    .describe(
      "invoice: a bill, an invoice or a receipt for goods or services, with amounts. email: an email message, with a sender, recipients and a subject. letter: a letter, or a form someone filled in, such as an application or a registration. job: a job posting or vacancy. contract: an agreement between parties, such as a services, subscription or supply agreement, with its terms.",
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

export type DocumentRequest = {
  title: string;
  details: string;
  team: Team;
  priority: Priority;
};

// The longest a request's title and details may be.
const MAX_TITLE = 120;
const MAX_DETAILS = 2_000;

function fit(text: string, length: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length
    ? `${line.slice(0, length - 1).trimEnd()}…`
    : line;
}

// Details keep their lines, cut at the limit.
function cut(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function money(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function lines(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join("\n");
}

const PRIORITY_BY_URGENCY = {
  low: "low",
  medium: "normal",
  high: "high",
} as const;

// What a document asks of the company, as a request, filed to the team the
// customer's configuration names for its kind, and an email's by what it
// asks (filing in content/customer.json). An email's urgency is its
// priority.
export function toRequest(document: DocumentRecord): DocumentRequest {
  switch (document.type) {
    case "invoice": {
      const { vendor, number, currency, total, due, terms, paid } =
        document.data;
      // A receipt is paid already, so there is nothing to pay. The model says
      // so in paid, rather than WorkBot reading it from the terms' wording,
      // where "to be paid in 30 days" is no payment.
      return {
        title: fit(
          `${paid ? "Record" : "Pay"} ${vendor} ${paid ? "receipt" : "invoice"} ${number}, ${money(total, currency)}`,
          MAX_TITLE,
        ),
        details: lines(
          `${paid ? "Receipt" : "Invoice"} ${number} from ${vendor}, for ${money(total, currency)}.`,
          due && `Due ${due}.`,
          terms && `Terms: ${terms}.`,
        ),
        team: customer.filing.invoice,
        priority: "normal",
      };
    }
    case "email": {
      const { from, subject, intent, actions, urgency } = document.data;
      return {
        title: fit(subject || `Email from ${from}`, MAX_TITLE),
        details: lines(
          `An email from ${from}, read as ${intent === "information" ? "information" : `a ${intent}`}.`,
          actions.length > 0 && `It asks to: ${actions.join("; ")}.`,
        ),
        team: customer.filing.email[intent],
        priority: PRIORITY_BY_URGENCY[urgency],
      };
    }
    case "letter": {
      const { from, subject, summary, requested } = document.data;
      return {
        title: fit(
          subject ? `${subject}, from ${from}` : `Letter from ${from}`,
          MAX_TITLE,
        ),
        details: lines(
          summary,
          requested.length > 0 && `It asks for: ${requested.join("; ")}.`,
        ),
        team: customer.filing.letter,
        priority: "normal",
      };
    }
    case "job": {
      const { title, company, location } = document.data;
      return {
        title: fit(`Job posting: ${title} at ${company}`, MAX_TITLE),
        details: lines(
          `${title} at ${company}${location ? `, ${location}` : ""}.`,
        ),
        team: customer.filing.job,
        priority: "normal",
      };
    }
    case "contract": {
      const { title, parties, effective, end, governingLaw, changes } =
        document.data;
      const names = parties.map((party) => party.name).join(" and ");
      return {
        title: fit(
          `Review ${title}${names ? `, ${names}` : ""}${changes.length > 0 ? `, ${changes.length} tracked ${changes.length === 1 ? "change" : "changes"}` : ""}`,
          MAX_TITLE,
        ),
        details: lines(
          `${title}${names ? ` between ${names}` : ""}.`,
          (effective || end) &&
            `In effect ${effective ? `from ${effective}` : ""}${end ? ` to ${end}` : ""}.`,
          governingLaw && `Governed by the law of ${governingLaw}.`,
          changes.length > 0 &&
            `Tracked changes: ${changes
              .map(
                (change) =>
                  `${change.kind === "insertion" ? "inserted" : "deleted"} "${change.text}"`,
              )
              .join("; ")}.`,
        ),
        team: customer.filing.contract,
        priority: "normal",
      };
    }
  }
}

// A document's name, from its file's name or its address: one short line.
export function documentName(raw: string): string {
  return (
    raw
      .replace(/[\\/\u0000-\u001f\u007f]+/g, " ")
      .trim()
      .slice(0, 200) || "Document"
  );
}

// The request a document becomes, with where it was read from.
export function documentRequest(
  document: DocumentRecord,
  name: string,
): DocumentRequest {
  const fields = toRequest(document);
  return {
    ...fields,
    details: cut(`${fields.details}\n\nRead from ${name}.`, MAX_DETAILS),
  };
}

// The fields of a document to check, as its reader asked, and the ones the
// invoice rules flag for a person (src/lib/rules.ts), such as the total
// of an invoice over $5,000, with each flag's team and reason. Only an
// invoice has rules.
export function reviewOf(
  type: DocumentKind,
  data: object,
  review: readonly string[],
): { review: string[]; flags: Flag[]; changes: RuleChange[] } {
  // A contract's tracked changes are a reviewer's to accept.
  if (type === "contract") {
    const tracked = (data as { changes?: unknown[] }).changes ?? [];
    return {
      review:
        tracked.length > 0 && !review.includes("changes")
          ? [...review, "changes"]
          : [...review],
      flags: [],
      changes: [],
    };
  }
  if (type !== "invoice") {
    return { review: [...review], flags: [], changes: [] };
  }
  const { record, flags, changes } = applyRules("invoice", {
    ...data,
    review: [...review],
  });
  return { review: z.array(z.string()).parse(record.review), flags, changes };
}

export class DocumentFilingError extends Error {}

// An invoice the rules flag for a person, which isn't filed until a
// reviewer has seen it: the inbox's run does that (/admin/inbox).
// A document's reading: its kind, its record, how sure the reader was of
// each field, and the fields to check.
export type Reading = {
  type: DocumentKind;
  data: object;
  confidence: Record<string, number>;
  review: readonly string[];
};

export class InvoiceHeld extends Error {
  constructor(
    readonly flags: readonly Flag[],
    // The reading that raised them, which the reviewer checks.
    readonly reading: Reading,
    // The rules' changes that raised them, as the audit's start.
    readonly changes: readonly RuleChange[] = [],
  ) {
    super(
      `${flags
        .map(
          (flag) =>
            `Its ${flag.field} is flagged for ${teamLabel(customer, flag.for)}: ${flag.reason}.`,
        )
        .join(" ")} A reviewer checks it before it is filed.`,
    );
    this.name = "InvoiceHeld";
  }
}

// Reads a document and files it: routes it to the model as its text or as
// the file (route in src/lib/extract.ts), names its kind, reads its record
// with that kind's schema, files the request and keeps the record on it
// with its path. An invoice the rules flag for a person is filed by no one
// here: it throws InvoiceHeld, for the caller to hand to the inbox.
export async function ingest(
  original: Source,
  name: string,
  model: LanguageModel,
  options: { fetch?: Fetch } = {},
): Promise<{ request: WorkRequest; document: StoredDocument }> {
  const { path, source } = await route(original);
  const type = await classify(source, model, options);
  const extraction = await extract(source, schemas[type], model, options);
  const { review, flags, changes } = reviewOf(
    type,
    extraction.data,
    extraction.review,
  );
  if (flags.length > 0) {
    throw new InvoiceHeld(
      flags,
      {
        type,
        data: extraction.data,
        confidence: extraction.confidence,
        review: extraction.review,
      },
      changes,
    );
  }
  const filed = await fileDocument(
    documentRequest({ type, data: extraction.data } as DocumentRecord, name),
    {
      type,
      name,
      path,
      data: extraction.data,
      confidence: extraction.confidence,
      // A contract's changes join its fields to check.
      review: type === "contract" ? review : extraction.review,
    },
  );
  if (!filed.ok) {
    throw new DocumentFilingError(
      `The document couldn't be filed: ${Object.keys(filed.errors).join(", ")} didn't pass.`,
    );
  }
  return { request: filed.request, document: filed.document };
}
