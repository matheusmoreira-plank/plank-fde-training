import { z } from "zod";
import {
  type DocumentKind,
  fieldLabel,
  schemas,
  withAddedFields,
} from "@/lib/document-model";

// A reviewer's corrections to the fields WorkBot was unsure of. The inbox
// shows each doubtful field as an input that fits its schema, and the
// review reads the inputs back into values the schema takes, so a
// correction that doesn't fit is turned down at the form rather than
// failing the run.

export type ReviewField = {
  field: string;
  label: string;
  // text, number and choice are inputs; yes-no is a choice of true or false;
  // json is a list or a group of fields, such as an invoice's lines, written
  // out as JSON to correct.
  input: "text" | "number" | "choice" | "yes-no" | "json";
  value: string;
  options: readonly string[];
  // Whether the field may be left empty, for "not stated".
  optional: boolean;
};

function unwrap(schema: z.ZodType): { inner: z.ZodType; optional: boolean } {
  return schema instanceof z.ZodNullable
    ? { inner: schema.unwrap() as z.ZodType, optional: true }
    : { inner: schema, optional: false };
}

function inputFor(schema: z.ZodType): ReviewField["input"] {
  if (schema instanceof z.ZodNumber) return "number";
  if (schema instanceof z.ZodBoolean) return "yes-no";
  if (schema instanceof z.ZodEnum) return "choice";
  if (schema instanceof z.ZodString) return "text";
  return "json";
}

// A stored value with its keys in the schema's order, nested ones too:
// Postgres keeps a jsonb object's keys in its own order.
function ordered(value: unknown, schema: z.ZodType | undefined): unknown {
  const inner = schema && unwrap(schema).inner;
  if (Array.isArray(value)) {
    const element =
      inner instanceof z.ZodArray ? (inner.element as z.ZodType) : undefined;
    return value.map((item) => ordered(item, element));
  }
  if (value === null || typeof value !== "object") return value;
  const shape: Record<string, z.ZodType> =
    inner instanceof z.ZodObject ? inner.shape : {};
  const record = value as Record<string, unknown>;
  const keys = [
    ...Object.keys(shape).filter((key) => key in record),
    ...Object.keys(record).filter((key) => !(key in shape)),
  ];
  return Object.fromEntries(
    keys.map((key) => [key, ordered(record[key], shape[key])]),
  );
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object"
    ? JSON.stringify(value, null, 2)
    : String(value);
}

// The doubtful fields of a record, in its schema's order, as inputs.
export function reviewFields(
  type: DocumentKind,
  data: Record<string, unknown>,
  review: readonly string[],
): ReviewField[] {
  const shape: Record<string, z.ZodType> = schemas[type].shape;
  return Object.keys(shape)
    .filter((field) => review.includes(field))
    .map((field) => {
      const { inner, optional } = unwrap(shape[field]);
      const input = inputFor(inner);
      return {
        field,
        label: fieldLabel(field),
        input,
        value: text(ordered(data[field], shape[field])),
        options: inner instanceof z.ZodEnum ? inner.options.map(String) : [],
        optional,
      };
    });
}

// The form's name for a field's input.
export function correctionName(field: string): string {
  return `field.${field}`;
}

// A value as JSON with every object's keys sorted, to compare two values.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)),
        )
      : inner,
  );
}

// A field's input as its schema's value, or why it can't be one.
function valueOf(
  field: ReviewField,
  raw: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const typed = raw.trim();
  if (typed === "") return { ok: true, value: field.optional ? null : typed };
  switch (field.input) {
    case "number": {
      // People type amounts with thousands separators.
      const value = Number(typed.replace(/,/g, ""));
      return Number.isFinite(value)
        ? { ok: true, value }
        : {
            ok: false,
            error: `${field.label} must be a number, such as 1,551.35.`,
          };
    }
    case "yes-no":
      return typed === "true" || typed === "false"
        ? { ok: true, value: typed === "true" }
        : { ok: false, error: `${field.label} must be yes or no.` };
    case "json":
      try {
        return { ok: true, value: JSON.parse(typed) };
      } catch {
        return {
          ok: false,
          error: `${field.label} must be JSON, written as WorkBot showed it.`,
        };
      }
    default:
      // A browser sends a text box's line breaks as CRLF.
      return { ok: true, value: typed.replace(/\r\n/g, "\n") };
  }
}

export type ReadCorrections =
  | { ok: true; corrections: Record<string, unknown> }
  | { ok: false; error: string };

// The corrections a reviewer typed: each doubtful field whose input changed,
// as the value its schema takes, checked with the rest of the record.
export function readCorrections(
  type: DocumentKind,
  data: Record<string, unknown>,
  review: readonly string[],
  get: (name: string) => string | null,
): ReadCorrections {
  const corrections: Record<string, unknown> = {};
  for (const field of reviewFields(type, data, review)) {
    const raw = get(correctionName(field.field));
    if (raw === null) continue;
    const read = valueOf(field, raw);
    if (!read.ok) return read;
    // A browser sends a text box's lines with CRLF, and the stored record's
    // keys come in Postgres's order, so a field counts as changed by its
    // value, not its text or its keys' order.
    if (canonical(read.value) === canonical(data[field.field] ?? null)) {
      continue;
    }
    corrections[field.field] = read.value;
  }
  const parsed = schemas[type].safeParse({
    ...withAddedFields(type, data),
    ...corrections,
  });
  if (!parsed.success) {
    const fields = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0]))),
    ];
    return {
      ok: false,
      error: `Check ${fields.map(fieldLabel).join(", ")}: ${parsed.error.issues[0].message}.`,
    };
  }
  return { ok: true, corrections };
}
