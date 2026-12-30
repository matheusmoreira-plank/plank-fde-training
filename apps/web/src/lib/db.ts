import { mkdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import postgres from "postgres";
import { config } from "@/lib/config";
import { schema } from "@/lib/schema";

// The one module that opens the database. A postgres:// DATABASE_URL connects
// with postgres.js. Without one, the same SQL runs on PGlite, Postgres
// compiled to WebAssembly: in .data/pg for local runs, or in memory when the
// URL is memory://, as in the tests. Opening it runs the schema.

export type Row = Record<string, unknown>;

type Database = {
  query(text: string, params: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
};

// Each route bundles its own copy of this module, so the connection lives on
// globalThis, as the in-memory list did. An embedded database can only be
// open in one process.
const store = globalThis as typeof globalThis & {
  __workbotDatabase?: Promise<Database>;
};

// Runs one statement, with $1 to $n for the params, and returns its rows.
export async function query<T extends Row = Row>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const database = await open();
  return (await database.query(text, params)) as T[];
}

// Writes that run on after their caller returned, outside any request, such
// as a stale cache entry's refresh in the terminal (src/lib/cache.ts).
const pending = new Set<Promise<unknown>>();

// Holds the database open for work, which closeDatabase waits for, so the
// work neither opens it again after the close nor is cut off by it.
export function holdOpenFor(work: Promise<unknown>): void {
  pending.add(work);
  work.then(
    () => pending.delete(work),
    () => pending.delete(work),
  );
}

// Closes the connection, so a terminal command can exit when it's done,
// once the work held open for has settled. The next query opens it again.
export async function closeDatabase(): Promise<void> {
  await Promise.allSettled([...pending]);
  const opening = store.__workbotDatabase;
  store.__workbotDatabase = undefined;
  if (opening) await (await opening).close();
}

// For the health check: true when the database answers select 1.
export async function isDatabaseReachable(): Promise<boolean> {
  try {
    await query("select 1");
    return true;
  } catch (error) {
    console.error("The database is unreachable.", error);
    return false;
  }
}

function open(): Promise<Database> {
  if (!store.__workbotDatabase) {
    const opening = connect(config.databaseUrl);
    store.__workbotDatabase = opening;
    // An unreachable server fails the open. Forget it, so the next query
    // tries again instead of failing for the life of the process.
    opening.catch(() => {
      if (store.__workbotDatabase === opening) {
        store.__workbotDatabase = undefined;
      }
    });
  }
  return store.__workbotDatabase;
}

async function connect(url: string | undefined): Promise<Database> {
  const database = await client(url);
  try {
    for (const statement of schema) await database.query(statement, []);
  } catch (error) {
    await database.close().catch(() => {});
    throw error;
  }
  return database;
}

async function client(url: string | undefined): Promise<Database> {
  if (url?.startsWith("postgres://") || url?.startsWith("postgresql://")) {
    const sql = postgres(url, {
      connect_timeout: 10,
      // Close idle connections before the server or a pooler drops them.
      idle_timeout: 20,
      onnotice: () => {},
    });
    return {
      // Without params, postgres.js would use the simple protocol, which
      // runs several statements. simple: false keeps every call to one.
      query: (text, params) =>
        sql.unsafe<Row[]>(text, params as postgres.ParameterOrJSON<never>[], {
          simple: false,
        }),
      close: () => sql.end(),
    };
  }
  if (url !== undefined && url !== "memory://") {
    throw new Error("DATABASE_URL must be a postgres:// URL or memory://.");
  }
  if (url === undefined && config.environment !== "development") {
    // An embedded database would live on one server instance, and each
    // instance would have its own.
    throw new Error("DATABASE_URL is not set. Deployments need Postgres.");
  }

  const dataDir = url ?? path.join(process.cwd(), ".data", "pg");
  // PGlite creates its own folder, but not the folders above it.
  if (dataDir !== "memory://") {
    await mkdir(path.dirname(dataDir), { recursive: true });
  }
  // pgvector, for the knowledge base's embeddings, as on a real Postgres.
  const pg = new PGlite(dataDir, { extensions: { vector } });
  return {
    query: async (text, params) => (await pg.query<Row>(text, params)).rows,
    close: () => pg.close(),
  };
}
