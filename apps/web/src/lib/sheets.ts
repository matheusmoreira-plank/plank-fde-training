import ExcelJS from "exceljs";
import { io } from "next/cache";
import { query } from "@/lib/db";
import {
  type Column,
  type ColumnType,
  type StoredSheet,
  storedSheet,
  type Total,
} from "@/lib/sheet-model";

// Spreadsheets (Day 31). A 50,000-row export is about 3 MB of text, far too
// much for a prompt, so a sheet never enters one: WorkBot reads the file
// into typed columns, keeps it in the sheets table, and each question loads
// it into a sandboxed DuckDB the model queries (src/lib/sheet-questions.ts).
// Only the first worksheet is read; a workbook's others, older .xls files
// and CSV are not.

export type Cell = string | number | boolean | null;

export type Sheet = {
  // The worksheet's name, and the text above its header, such as a title.
  worksheet: string;
  title: string | null;
  columns: Column[];
  // Each row's values in the columns' order: a DATE as YYYY-MM-DD and a
  // TIMESTAMP in ISO 8601.
  rows: Cell[][];
  totals: Total[];
};

export class SheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SheetError";
  }
}

type Value = string | number | boolean | Date | null;

// A cell's value as the program that saved the file left it: a formula as
// its result, which a reader doesn't recalculate, so a file written by a
// script may carry none; rich text as its text, a link as its text, and an
// error as nothing. A merged cell reads as the cell it was merged from.
function valueOf(value: ExcelJS.CellValue | undefined): Value {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if ("result" in value) {
    return valueOf(value.result as ExcelJS.CellValue | undefined);
  }
  if ("formula" in value || "sharedFormula" in value) return null;
  if ("richText" in value) {
    return valueOf(value.richText.map((run) => run.text).join(""));
  }
  if ("text" in value) return valueOf(value.text as ExcelJS.CellValue);
  return null;
}

// The rows searched for a header, from the top.
const HEADER_ROWS = 10;
const TOTAL = /^(grand\s+)?totals?:?$/i;

// unit price becomes unit_price; a name that would start with a digit, or
// one taken already, is made distinct.
function sqlName(header: string, taken: Set<string>): string {
  const base =
    header
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "column";
  const start = /^\d/.test(base) ? `c_${base}` : base;
  let name = start;
  for (let suffix = 2; taken.has(name); suffix++) name = `${start}_${suffix}`;
  taken.add(name);
  return name;
}

const midnight = (date: Date) =>
  date.getUTCHours() === 0 &&
  date.getUTCMinutes() === 0 &&
  date.getUTCSeconds() === 0 &&
  date.getUTCMilliseconds() === 0;

// The one type every value of a column parses as, or VARCHAR.
function typeOf(values: readonly Value[]): ColumnType {
  const present = values.filter((value) => value !== null);
  if (present.length === 0) return "VARCHAR";
  if (present.every((value) => typeof value === "number")) return "DOUBLE";
  if (present.every((value) => typeof value === "boolean")) return "BOOLEAN";
  if (present.every((value) => value instanceof Date)) {
    return present.every((value) => midnight(value as Date))
      ? "DATE"
      : "TIMESTAMP";
  }
  return "VARCHAR";
}

function cellOf(value: Value, type: ColumnType): Cell {
  if (value === null) return null;
  if (value instanceof Date) {
    return type === "DATE"
      ? value.toISOString().slice(0, 10)
      : value.toISOString();
  }
  return type === "VARCHAR" ? String(value) : value;
}

// A figure and a sum agree to within half a cent.
const reconciles = (stated: number, sum: number) =>
  Math.abs(stated - sum) < 0.005;

const round = (value: number) => Math.round(value * 1e6) / 1e6;

// The most a sheet may hold, so a workbook can't make the reader build
// more than a question's sandbox would load.
export const MAX_SHEET_ROWS = 200_000;
export const MAX_SHEET_COLUMNS = 200;

// A cell's value. A formula's cached result is read from the cell itself,
// as ExcelJS leaves a result of 0 or false out of its value; a merged cell
// reads as the cell it was merged from.
function cellValue(cell: ExcelJS.Cell): Value {
  const source = cell.master ?? cell;
  return source.type === ExcelJS.ValueType.Formula
    ? valueOf(source.result as ExcelJS.CellValue | undefined)
    : valueOf(source.value);
}

// Reads the first worksheet's populated cells only, so a stray value far
// from the data costs nothing. The header is the first of the top rows
// whose cells are all distinct text, which passes over a title merged
// across the top; blank rows are dropped; and a last row whose first cell
// is labeled Total, with only figures beside it, leaves the data, each
// figure checked against its column's sum.
export async function readSheet(bytes: Uint8Array): Promise<Sheet> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    throw new SheetError("The file isn't a workbook WorkBot can read.");
  }
  const worksheet = book.worksheets[0];
  if (!worksheet) throw new SheetError("The workbook has no worksheet.");
  // Each populated row's cells, by column number.
  const rows: Map<number, Value>[] = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const cells = new Map<number, Value>();
    row.eachCell({ includeEmpty: false }, (cell, column) => {
      const value = cellValue(cell);
      if (value !== null) cells.set(column, value);
    });
    if (cells.size > 0) rows.push(cells);
  });
  if (rows.length > MAX_SHEET_ROWS + HEADER_ROWS) {
    throw new SheetError(
      `The sheet has over ${MAX_SHEET_ROWS.toLocaleString("en-US")} rows, the most WorkBot reads.`,
    );
  }
  const widest = Math.max(0, ...rows.map((row) => row.size));

  const headerAt = rows.slice(0, HEADER_ROWS).findIndex((row) => {
    const named = [...row.values()];
    return (
      named.length >= Math.min(2, widest) &&
      named.every((value) => typeof value === "string") &&
      new Set(named).size === named.length
    );
  });
  if (headerAt < 0) {
    throw new SheetError(
      `None of the top ${HEADER_ROWS} rows reads as a header, a row of distinct column names.`,
    );
  }
  const title =
    rows
      .slice(0, headerAt)
      .flatMap((row) => [...row.values()])
      .find((value) => typeof value === "string") ?? null;
  const taken = new Set<string>();
  const positions = [...rows[headerAt]]
    .sort(([a], [b]) => a - b)
    .map(([index, header]) => ({ index, header: String(header) }));
  if (positions.length > MAX_SHEET_COLUMNS) {
    throw new SheetError(
      `The sheet has over ${MAX_SHEET_COLUMNS} columns, the most WorkBot reads.`,
    );
  }
  const named = positions.map((position) => ({
    ...position,
    name: sqlName(position.header, taken),
  }));

  let data = rows
    .slice(headerAt + 1)
    .map((row) => named.map(({ index }) => row.get(index) ?? null))
    .filter((row) => row.some((value) => value !== null));
  // A totals row: its first value is the label, and every other is a
  // figure, so an order with a customer named Total stays an order.
  const last = data.at(-1);
  const [label, ...figures] = (last ?? []).filter((value) => value !== null);
  const totalsRow =
    typeof label === "string" &&
    TOTAL.test(label.trim()) &&
    figures.length > 0 &&
    figures.every((value) => typeof value === "number")
      ? last
      : undefined;
  if (totalsRow) data = data.slice(0, -1);
  if (data.length === 0) throw new SheetError("The sheet has no rows.");

  const columns: Column[] = named.map(({ name, header }, index) => ({
    name,
    header,
    type: typeOf(data.map((row) => row[index])),
  }));
  const totals: Total[] = totalsRow
    ? columns.flatMap((column, index) => {
        const stated = totalsRow[index];
        if (column.type !== "DOUBLE" || typeof stated !== "number") return [];
        const sum = round(
          data.reduce(
            (total, row) => total + ((row[index] as number | null) ?? 0),
            0,
          ),
        );
        return [
          {
            column: column.name,
            stated,
            sum,
            reconciled: reconciles(stated, sum),
          },
        ];
      })
    : [];
  return {
    worksheet: worksheet.name,
    title: title === null ? null : String(title),
    columns,
    rows: data.map((row) =>
      row.map((value, index) => cellOf(value, columns[index].type)),
    ),
    totals,
  };
}

const COLUMNS = `id, name, row_count as "rowCount", columns, totals, uploader,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// Keeps a sheet's file with what reading it found, for the retention
// window (content/defaults.json). The jsonb goes in as text, cast.
export async function saveSheet(input: {
  name: string;
  bytes: Uint8Array;
  sheet: Sheet;
  uploader?: string;
}): Promise<StoredSheet> {
  const [row] = await query(
    `insert into sheets (name, bytes, row_count, columns, totals, uploader)
     values ($1, $2, $3, $4::text::jsonb, $5::text::jsonb, $6)
     returning ${COLUMNS}`,
    [
      input.name,
      input.bytes,
      input.sheet.rows.length,
      JSON.stringify(input.sheet.columns),
      JSON.stringify(input.sheet.totals),
      input.uploader ?? null,
    ],
  );
  return storedSheet.parse(row);
}

export async function listSheets(): Promise<StoredSheet[]> {
  await io();
  const rows = await query(
    `select ${COLUMNS} from sheets order by created_at desc, seq desc limit 100`,
  );
  return rows.map((row) => storedSheet.parse(row));
}

const isId = (id: string) => storedSheet.shape.id.safeParse(id).success;

export async function getSheet(id: string): Promise<StoredSheet | undefined> {
  await io();
  if (!isId(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from sheets where id = $1`, [
    id,
  ]);
  return row ? storedSheet.parse(row) : undefined;
}

// A sheet's file, which each question reads again into its own sandbox.
export async function sheetBytes(id: string): Promise<Uint8Array | undefined> {
  if (!isId(id)) return undefined;
  const [row] = await query(`select bytes from sheets where id = $1`, [id]);
  return row?.bytes instanceof Uint8Array ? row.bytes : undefined;
}
