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

// Reads the first worksheet. The header is the first of the top rows whose
// cells are all distinct text, which passes over a title merged across the
// top; blank rows are dropped; and a last row labeled Total leaves the data,
// each of its figures checked against its column's sum.
export async function readSheet(bytes: Uint8Array): Promise<Sheet> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    throw new SheetError("The file isn't a workbook WorkBot can read.");
  }
  const worksheet = book.worksheets[0];
  if (!worksheet) throw new SheetError("The workbook has no worksheet.");
  const width = worksheet.columnCount;
  const grid: Value[][] = [];
  worksheet.eachRow({ includeEmpty: true }, (row, number) => {
    grid[number - 1] = Array.from({ length: width }, (_, index) =>
      valueOf(row.getCell(index + 1).value),
    );
  });
  const rows = Array.from(grid, (row) => row ?? []);

  const headerAt = rows.slice(0, HEADER_ROWS).findIndex((row) => {
    const named = row.filter((value) => value !== null);
    return (
      named.length >= Math.min(2, width) &&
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
      .flat()
      .find((value) => typeof value === "string") ?? null;
  const taken = new Set<string>();
  const positions = rows[headerAt].flatMap((value, index) =>
    value === null ? [] : [{ index, header: String(value) }],
  );
  const named = positions.map((position) => ({
    ...position,
    name: sqlName(position.header, taken),
  }));

  let data = rows
    .slice(headerAt + 1)
    .map((row) => named.map(({ index }) => row[index] ?? null))
    .filter((row) => row.some((value) => value !== null));
  const last = data.at(-1);
  const totalsRow = last?.some(
    (value) => typeof value === "string" && TOTAL.test(value.trim()),
  )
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
