import { z } from "zod";

// A spreadsheet as WorkBot keeps it (Day 31): its columns with the one type
// every value parsed as, and its totals row checked against its rows. The
// reading lives in src/lib/sheets.ts and the questions in
// src/lib/sheet-questions.ts; components import the shapes from here.

export const COLUMN_TYPES = [
  "DOUBLE",
  "DATE",
  "TIMESTAMP",
  "BOOLEAN",
  "VARCHAR",
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export const column = z.object({
  // The name for SQL, such as unit_price, and the header as written.
  name: z.string(),
  header: z.string(),
  type: z.enum(COLUMN_TYPES),
});
export type Column = z.infer<typeof column>;

// A totals row's figure against the sum of its column's rows.
export const total = z.object({
  column: z.string(),
  stated: z.number(),
  sum: z.number(),
  reconciled: z.boolean(),
});
export type Total = z.infer<typeof total>;

export const storedSheet = z.object({
  id: z.uuid(),
  name: z.string(),
  rowCount: z.number().int(),
  columns: z.array(column),
  totals: z.array(total),
  uploader: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type StoredSheet = z.infer<typeof storedSheet>;

// A value a query returned, as JSON.
export type QueryValue = string | number | boolean | null;

// One query the model ran on a sheet, with its rows, or why it was refused
// or failed.
export const askedQuery = z.object({
  sql: z.string(),
  columns: z.array(z.string()),
  rows: z.array(
    z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  ),
  // More rows than the 50 read back.
  more: z.boolean(),
  error: z.string().nullable(),
});
export type AskedQuery = z.infer<typeof askedQuery>;

export const MAX_QUESTION = 500;
