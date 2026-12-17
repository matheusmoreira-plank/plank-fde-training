import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import postgres from "postgres";
import { databaseServer } from "../src/mcp/database";

// Serves the database MCP server (src/mcp/database.ts) on stdio. Claude Code
// starts it from .mcp.json, and node --env-file-if-exists loads DATABASE_URL
// from apps/web/.env.local. It runs as its own program, outside Next.js, so it
// reads the environment itself instead of through src/lib/config.ts.

const url = process.env.DATABASE_URL;
if (!url?.startsWith("postgres://") && !url?.startsWith("postgresql://")) {
  // The embedded PGlite database can only be open in one process: the app's.
  console.error(
    "The database MCP server needs DATABASE_URL set to a postgres:// URL.",
  );
  process.exit(1);
}

const sql = postgres(url, {
  max: 1,
  connect_timeout: 10,
  // Postgres itself refuses writes on this connection, and stops a query
  // after 10 seconds, whatever SQL the model sends.
  connection: {
    application_name: "workbot-mcp-database",
    default_transaction_read_only: true,
    statement_timeout: 10_000,
  },
  onnotice: () => {},
});

// Each call also runs in its own read-only transaction, so a SET that turns
// the session default off can't let a later call write. simple: false keeps
// each call to one statement.
function query(text: string, params: unknown[] = []) {
  return sql.begin("read only", (tx) =>
    tx.unsafe(text, params as postgres.ParameterOrJSON<never>[], {
      simple: false,
    }),
  );
}

databaseServer(query)
  .connect(new StdioServerTransport())
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });

// Claude Code closes stdin when it stops the server.
process.stdin.on("close", () => {
  void sql.end({ timeout: 1 });
});
