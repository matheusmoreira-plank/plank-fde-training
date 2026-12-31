import {
  type DuckDBAppender,
  DuckDBInstance,
  DuckDBTimestampValue,
  dateValue,
  StatementType,
} from "@duckdb/node-api";
import type { Column, ColumnType, QueryValue } from "@/lib/sheet-model";
import type { Cell } from "@/lib/sheets";

// Where a model's SQL runs (Day 31). The prompt is no boundary, so the
// sandbox decides what a bad query can do: each question gets an in-memory
// DuckDB of its own, holding only the sheet asked about, with no files, no
// network and no extensions, its configuration locked and its memory
// capped. A query must be exactly one SELECT, reads back at most 50 rows,
// and is interrupted after 5 seconds, on a connection of its own so the
// interruption stops that query alone.

export const MAX_ROWS = 50;
export const QUERY_SECONDS = 5;

const SETTINGS = {
  enable_external_access: "false",
  autoinstall_known_extensions: "false",
  autoload_known_extensions: "false",
  allow_community_extensions: "false",
  memory_limit: "512MB",
  threads: "2",
  lock_configuration: "true",
};

export type Table = { columns: readonly Column[]; rows: readonly Cell[][] };

export type Result = {
  columns: string[];
  rows: QueryValue[][];
  // More rows than MAX_ROWS.
  more: boolean;
};

// A query the sandbox wouldn't run, or stopped, with the reason the model
// reads.
export class QueryRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryRefused";
  }
}

export type Sandbox = {
  run(sql: string): Promise<Result>;
  // DuckDB's reserved words, which a column's name must be quoted as.
  reserved: ReadonlySet<string>;
};

export const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;

const DAY = 86_400_000;

function append(appender: DuckDBAppender, type: ColumnType, value: Cell) {
  if (value === null) return appender.appendNull();
  switch (type) {
    case "DOUBLE":
      return appender.appendDouble(Number(value));
    case "BOOLEAN":
      return appender.appendBoolean(Boolean(value));
    case "DATE":
      return appender.appendDate(
        dateValue(Math.round(Date.parse(String(value)) / DAY)),
      );
    case "TIMESTAMP":
      return appender.appendTimestamp(
        new DuckDBTimestampValue(
          BigInt(Date.parse(String(value))) * BigInt(1000),
        ),
      );
    case "VARCHAR":
      return appender.appendVarchar(String(value));
  }
}

const json = (value: unknown): QueryValue =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean"
    ? value
    : JSON.stringify(value);

// One sheet, as the table sheet.
export async function withSandbox<T>(
  table: Table,
  fn: (sandbox: Sandbox) => Promise<T>,
  options: { seconds?: number; maxRows?: number } = {},
): Promise<T> {
  return withTables([{ name: "sheet", table }], fn, options);
}

// Any tables, each under its name (Day 39: the analytics' dataset), in the
// same locked sandbox: no files, no network, one SELECT at a time. A model
// reads at most MAX_ROWS; the operator's report reads more (maxRows).
export async function withTables<T>(
  tables: readonly { name: string; table: Table }[],
  fn: (sandbox: Sandbox) => Promise<T>,
  {
    seconds = QUERY_SECONDS,
    maxRows = MAX_ROWS,
  }: { seconds?: number; maxRows?: number } = {},
): Promise<T> {
  const instance = await DuckDBInstance.create(":memory:", SETTINGS);
  try {
    // Each table, loaded through the appender, DuckDB's bulk insert.
    const loader = await instance.connect();
    let reserved: Set<string>;
    try {
      for (const { name, table } of tables) {
        await loader.run(
          `create table ${quoted(name)} (${table.columns
            .map((column) => `${quoted(column.name)} ${column.type}`)
            .join(", ")})`,
        );
        const appender = await loader.createAppender(name);
        for (const row of table.rows) {
          table.columns.forEach((column, index) =>
            append(appender, column.type, row[index] ?? null),
          );
          appender.endRow();
        }
        appender.closeSync();
      }
      const keywords = await loader.runAndReadAll(
        `select keyword_name from duckdb_keywords()
         where keyword_category = 'reserved'`,
      );
      reserved = new Set(
        keywords.getRowsJson().map(([word]) => String(word).toLowerCase()),
      );
    } finally {
      loader.closeSync();
    }

    const run = async (sql: string): Promise<Result> => {
      const connection = await instance.connect();
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        connection.interrupt();
      }, seconds * 1000);
      try {
        const statements = await connection.extractStatements(sql);
        if (statements.count !== 1) {
          throw new QueryRefused(
            `A query is exactly one statement, and this is ${statements.count}.`,
          );
        }
        const prepared = await statements.prepare(0);
        if (prepared.statementType !== StatementType.SELECT) {
          throw new QueryRefused(
            "Only a SELECT runs here: the data can be read, never changed.",
          );
        }
        const reader = await prepared.streamAndReadUntil(maxRows + 1);
        const rows = reader
          .getRowsJson()
          .map((row) => row.map((value) => json(value)));
        return {
          columns: reader.columnNames(),
          rows: rows.slice(0, maxRows),
          more: rows.length > maxRows,
        };
      } catch (error) {
        if (late) {
          throw new QueryRefused(
            `The query ran past ${seconds} seconds and was stopped.`,
          );
        }
        throw error;
      } finally {
        clearTimeout(timer);
        connection.closeSync();
      }
    };
    return await fn({ run, reserved });
  } finally {
    instance.closeSync();
  }
}
