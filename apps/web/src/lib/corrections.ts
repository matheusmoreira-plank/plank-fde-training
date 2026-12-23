import { z } from "zod";
import { type DocumentKind, fieldLabel, schemas } from "@/lib/document-model";

// A reviewer's corrections to the fields WorkBot was unsure of. The inbox
// shows each doubtful field as an input that fits its schema, and the
// review reads the inputs back into values the schema takes, so a
// correction that doesn't fit is turned down at the form rather than
// failing the run.

export type ReviewField = {
  field: string;
  label: string;
  // text, number and choice are inputs; yes-no is a choice of true or false;
  // fixed is a list or a group of fields, shown but corrected on the request.
  input: "text" | "number" | "choice" | "yes-no" | "fixed";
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
  return "fixed";
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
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
        value: text(data[field]),
        options: inner instanceof z.ZodEnum ? inner.options.map(String) : [],
        optional,
      };
    });
}

// The form's name for a field's input.
export function correctionName(field: string): string {
  return `field.${field}`;
}

function valueOf(field: ReviewField, raw: string): unknown {
  const typed = raw.trim();
  if (typed === "") return field.optional ? null : typed;
  switch (field.input) {
    case "number":
      // People type amounts with thousands separators.
      return Number(typed.replace(/,/g, ""));
    case "yes-no":
      return typed === "true";
    default:
      return typed;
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
    if (field.input === "fixed" || raw === null || raw === field.value) {
      continue;
    }
    const value = valueOf(field, raw);
    if (typeof value === "number" && !Number.isFinite(value)) {
      return {
        ok: false,
        error: `${field.label} must be a number, such as 1,551.35.`,
      };
    }
    corrections[field.field] = value;
  }
  const parsed = schemas[type].safeParse({ ...data, ...corrections });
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
