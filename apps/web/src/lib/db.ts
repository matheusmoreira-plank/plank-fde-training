import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import postgres from "postgres";
import { config } from "@/lib/config";
import { schema, separation } from "@/lib/schema";

// The one module that opens the database. A postgres:// DATABASE_URL connects
// with postgres.js. Without one, the same SQL runs on PGlite, Postgres
// compiled to WebAssembly: in .data/pg for local runs, or in memory when the
// URL is memory://, as in the tests. Opening it runs the schema.

export type Row = Record<string, unknown>;

type Database = {
  // As the owner, which the schema needs and row-level security doesn't bind.
  owner(text: string, params: unknown[]): Promise<Row[]>;
  // The schema's statements, in one transaction under an advisory lock, as
  // every process applies the schema on its first query and create table
  // if not exists isn't safe against itself: 3 processes started at once
  // on an empty database would otherwise fail 2 of 3. Without it, each
  // statement runs alone, as on the embedded database's one connection.
  schema?(statements: readonly string[]): Promise<void>;
  // An embedded database's one connection, which steps down to the app's
  // role once the schema is applied.
  stepDown?(customer: string): Promise<void>;
  query(text: string, params: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
};

// The app's role and its customer: for one transaction (AS_APP), or for
// the embedded database's one connection (AS_APP_SESSION). An empty
// customer is none, which the policies match no row for.
const AS_APP = `select set_config('role', 'workbot_app', true),
  set_config('app.customer', $1, true)`;
const AS_APP_SESSION = `select set_config('role', 'workbot_app', false),
  set_config('app.customer', $1, false)`;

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

// Runs one statement as the owner, which row-level security doesn't bind,
// for a test that changes the schema as a start would.
export async function ownerQuery(
  text: string,
  params: unknown[] = [],
): Promise<Row[]> {
  return (await open()).owner(text, params);
}

// The customer a query runs as: the deployment's, or one a test names
// (withCustomer).
const customers = new AsyncLocalStorage<string>();

// Runs fn's queries as another customer, as a test of 2 on one database
// does, and an empty name as none, which reads and writes nothing.
export function withCustomer<T>(customer: string, fn: () => T): T {
  return customers.run(customer, fn);
}

async function connect(url: string | undefined): Promise<Database> {
  const database = await client(url);
  try {
    // The owner applies the schema, then the separation: every table keeps
    // its customer's rows apart (src/lib/schema.ts).
    const statements = [...schema, ...separation(config.customer)];
    if (database.schema) await database.schema(statements);
    else {
      for (const statement of statements) await database.owner(statement, []);
    }
    await database.stepDown?.(config.customer);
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
    // Without params, postgres.js would use the simple protocol, which
    // runs several statements. simple: false keeps every call to one.
    const run = (
      on: postgres.Sql | postgres.TransactionSql,
      text: string,
      params: unknown[],
    ) =>
      on.unsafe<Row[]>(text, params as postgres.ParameterOrJSON<never>[], {
        simple: false,
      });
    return {
      owner: (text, params) => run(sql, text, params),
      schema: async (statements) => {
        await sql.begin(async (tx) => {
          await tx.unsafe(
            `select pg_advisory_xact_lock(hashtext('workbot schema'))`,
          );
          for (const statement of statements) await run(tx, statement, []);
        });
      },
      // Each query in a transaction of its own, as the app's role and its
      // customer, set for that transaction alone, so a pooled connection
      // keeps nothing for the next.
      query: (text, params) =>
        sql.begin(async (tx) => {
          await tx.unsafe(AS_APP, [customers.getStore() ?? config.customer]);
          return run(tx, text, params);
        }) as Promise<Row[]>,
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
    // The owner, for the schema, and after the step down for a test that
    // changes the schema, for one transaction (SET LOCAL ROLE NONE).
    owner: async (text, params) =>
      pg.transaction(async (tx) => {
        await tx.query("set local role none");
        return (await tx.query<Row>(text, params)).rows;
      }),
    stepDown: async (customer) => {
      await pg.query(AS_APP_SESSION, [customer]);
    },
    // One connection, already the app's role as the deployment's customer;
    // a test's other customer is set for its query's transaction alone.
    query: async (text, params) => {
      const other = customers.getStore();
      if (other === undefined) {
        return (await pg.query<Row>(text, params)).rows;
      }
      return pg.transaction(async (tx) => {
        await tx.query(AS_APP, [other]);
        return (await tx.query<Row>(text, params)).rows;
      });
    },
    close: () => pg.close(),
  };
}
