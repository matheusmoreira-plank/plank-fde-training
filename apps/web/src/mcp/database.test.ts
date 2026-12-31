import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { createRequest } from "@/lib/requests";
import { databaseServer } from "@/mcp/database";

// The server runs in process over the in-memory database, and the SDK's
// Client calls it the way Claude Code would.

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await databaseServer(query).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

type TextResult = {
  content: { type: string; text: string }[];
  isError?: boolean;
};

async function call(name: string, args: Record<string, unknown> = {}) {
  const client = await connect();
  const result = (await client.callTool({
    name,
    arguments: args,
  })) as TextResult;
  return { isError: result.isError ?? false, text: result.content[0].text };
}

async function callJson(name: string, args: Record<string, unknown> = {}) {
  const { isError, text } = await call(name, args);
  expect(isError).toBe(false);
  return JSON.parse(text);
}

beforeEach(async () => {
  await query("delete from requests");
  await createRequest({ title: "Refund", team: "finance", priority: "high" });
  await createRequest({ title: "VPN access", team: "it" });
  await createRequest({ title: "Laptop", team: "it" });
});

test("offers the 3 tools, all read-only, and the tables resource", async () => {
  const client = await connect();

  const { tools } = await client.listTools();
  const { resources } = await client.listResources();

  expect(tools.map((tool) => tool.name).toSorted()).toEqual([
    "describe-table",
    "query",
    "schema",
  ]);
  expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
  expect(resources.map((resource) => resource.uri)).toEqual(["db://tables"]);
});

describe("query", () => {
  test("runs the SQL and returns the rows", async () => {
    const result = await callJson("query", {
      sql: "select team, count(*)::int as count from requests group by team order by team",
    });

    expect(result).toEqual({
      rows: [
        { team: "finance", count: 1 },
        { team: "it", count: 2 },
      ],
      truncated: false,
    });
  });

  test("returns at most 100 rows and says there were more", async () => {
    const result = await callJson("query", {
      sql: "select n from generate_series(1, 150) as n",
    });

    expect(result.rows).toHaveLength(100);
    expect(result.rows.at(-1)).toEqual({ n: 100 });
    expect(result.truncated).toBe(true);
  });

  test("asks the database for 101 rows at most, so it can stop reading", async () => {
    const asked: (number | undefined)[] = [];
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await databaseServer(async (_text, _params, maxRows) => {
      asked.push(maxRows);
      return [];
    }).connect(serverSide);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(clientSide);

    await client.callTool({
      name: "query",
      arguments: { sql: "select * from requests" },
    });

    expect(asked).toEqual([101]);
  });

  test("returns a database error as a result the model can read", async () => {
    const result = await call("query", { sql: "select * from no_such_table" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("no_such_table");
  });
});

test("schema returns the columns and constraints of each table", async () => {
  const { tables } = await callJson("schema");

  expect(tables.map((table: { name: string }) => table.name)).toEqual([
    "cache_entries",
    "cache_reads",
    "channels",
    "chat_state",
    "chunks",
    "citations",
    "contacts",
    "conversations",
    "credentials",
    "dead_letters",
    "documents",
    "event_attempts",
    "event_offsets",
    "events",
    "filings",
    "inbox",
    "keys",
    "link_codes",
    "locations",
    "memories",
    "notes",
    "notifications",
    "outbound",
    "prompts",
    "reconcile_seen",
    "reconciliations",
    "recordings",
    "reports",
    "requests",
    "sessions",
    "sheets",
    "stream_parts",
    "suppressions",
    "syncs",
    "ticket_log",
    "ticket_tombstones",
    "tickets",
    "traces",
    "users",
    "vendors",
  ]);
  const named = (name: string) =>
    tables.find((table: { name: string }) => table.name === name);
  const requests = named("requests");
  expect(requests.columns[0]).toMatchObject({
    name: "id",
    type: "uuid",
    nullable: false,
    default: "gen_random_uuid()",
  });
  // An identity column has no column_default, so the server spells it out.
  expect(requests.columns[1]).toMatchObject({
    name: "seq",
    default: "generated always as identity",
  });
  expect(requests.constraints).toContainEqual({
    name: "requests_pkey",
    type: "primary key",
    definition: "PRIMARY KEY (id)",
  });
  // The priority's and the status's: the team's comes from the customer's
  // configuration, not the database.
  expect(
    requests.constraints.filter(
      (constraint: { type: string }) => constraint.type === "check",
    ),
  ).toHaveLength(2);
  // A report's foreign key shows how it relates to its request.
  expect(named("reports").constraints).toContainEqual({
    name: "reports_request_id_fkey",
    type: "foreign key",
    definition:
      "FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE",
  });
});

describe("describe-table", () => {
  test("returns the columns, the row count and up to 5 sample rows", async () => {
    for (let i = 0; i < 4; i++) {
      await createRequest({ title: `Extra ${i}`, team: "people" });
    }

    const result = await callJson("describe-table", { table: "requests" });

    expect(result.table).toBe("requests");
    expect(
      result.columns.map((column: { name: string }) => column.name),
    ).toEqual([
      "id",
      "seq",
      "title",
      "details",
      "team",
      "priority",
      "status",
      "created_at",
      "updated_at",
      "customer",
    ]);
    expect(result.rowCount).toBe(7);
    expect(result.sampleRows).toHaveLength(5);
    expect(result.sampleRows[0]).toHaveProperty("title");
  });

  test("refuses a name that isn't a table before it reaches the SQL", async () => {
    const result = await call("describe-table", {
      table: 'requests"; delete from requests; --',
    });

    expect(result.isError).toBe(true);
    expect(result.text).toContain(
      "Tables: cache_entries, cache_reads, channels, chat_state, chunks, citations, contacts, conversations, credentials, dead_letters, documents, event_attempts, event_offsets, events, filings, inbox, keys, link_codes, locations, memories, notes, notifications, outbound, prompts, reconcile_seen, reconciliations, recordings, reports, requests, sessions, sheets, stream_parts, suppressions, syncs, ticket_log, ticket_tombstones, tickets, traces, users, vendors.",
    );
    expect(await query("select count(*)::int as count from requests")).toEqual([
      { count: 3 },
    ]);
  });
});

test("the tables resource lists each table with its columns", async () => {
  const client = await connect();

  const { contents } = await client.readResource({ uri: "db://tables" });

  const [content] = contents;
  expect(content.mimeType).toBe("application/json");
  const { tables } = JSON.parse("text" in content ? content.text : "");
  expect(tables).toEqual([
    {
      name: "cache_entries",
      columns: [
        "tenant text",
        "digest text",
        "key text",
        "value jsonb",
        "fetched_at timestamp with time zone",
        "stale_until timestamp with time zone",
        "refreshing_until timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "cache_reads",
      columns: [
        "id bigint",
        "tenant text",
        "source text",
        "outcome text",
        "age_seconds integer",
        "read_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "channels",
      columns: [
        "channel text",
        "address text",
        "person text",
        "conversation uuid",
        "last_inbound_at timestamp with time zone",
        "opted_out boolean",
        "linked_at timestamp with time zone",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "chat_state",
      columns: [
        "key text",
        "value jsonb",
        "expires_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "chunks",
      columns: [
        "id bigint",
        "path text",
        "section text",
        "title text",
        "heading text",
        "position integer",
        "body text",
        "hash text",
        "search tsvector",
        "embedding USER-DEFINED",
        "model text",
        "customer text",
      ],
    },
    {
      name: "citations",
      columns: [
        "id uuid",
        "run text",
        "assistant text",
        "model text",
        "slug text",
        "form text",
        "question text",
        "ours boolean",
        "sources jsonb",
        "opening text",
        "error text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "contacts",
      columns: [
        "id text",
        "source text",
        "key text",
        "name text",
        "email text",
        "phone text",
        "company text",
        "raw jsonb",
        "applied jsonb",
        "updated_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "conversations",
      columns: [
        "id uuid",
        "person text",
        "messages jsonb",
        "created_at timestamp with time zone",
        "updated_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "credentials",
      columns: [
        "id uuid",
        "user_id uuid",
        "provider text",
        "sealed text",
        "fingerprint text",
        "created_at timestamp with time zone",
        "revoked_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "dead_letters",
      columns: [
        "id uuid",
        "source text",
        "owner text",
        "event jsonb",
        "error text",
        "created_at timestamp with time zone",
        "sent_back_at timestamp with time zone",
        "sent_back_by text",
        "customer text",
      ],
    },
    {
      name: "documents",
      columns: [
        "id uuid",
        "seq bigint",
        "request_id uuid",
        "type text",
        "name text",
        "data jsonb",
        "confidence jsonb",
        "review jsonb",
        "created_at timestamp with time zone",
        "path text",
        "customer text",
      ],
    },
    {
      name: "event_attempts",
      columns: [
        "consumer text",
        "event_id bigint",
        "attempts integer",
        "error text",
        "customer text",
      ],
    },
    {
      name: "event_offsets",
      columns: [
        "customer text",
        "consumer text",
        "xid xid8",
        "id bigint",
        "updated_at timestamp with time zone",
      ],
    },
    {
      name: "events",
      columns: [
        "id bigint",
        "topic text",
        "version integer",
        "key text",
        "payload jsonb",
        "xid xid8",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "filings",
      columns: [
        "kind text",
        "key text",
        "number integer",
        "link text",
        "created_at timestamp with time zone",
        "claimed_at timestamp with time zone",
        "target integer",
        "source text",
        "customer text",
      ],
    },
    {
      name: "inbox",
      columns: [
        "id uuid",
        "seq bigint",
        "name text",
        "media_type text",
        "bytes bytea",
        "uploader text",
        "status text",
        "type text",
        "data jsonb",
        "confidence jsonb",
        "review jsonb",
        "request_id uuid",
        "error text",
        "waiting_since timestamp with time zone",
        "decision text",
        "corrections jsonb",
        "run_id text",
        "document_id uuid",
        "created_at timestamp with time zone",
        "updated_at timestamp with time zone",
        "review_sent_at timestamp with time zone",
        "held jsonb",
        "review_round integer",
        "applied jsonb",
        "uploaded_by text",
        "customer text",
      ],
    },
    {
      name: "keys",
      columns: [
        "id uuid",
        "user_id uuid",
        "hash text",
        "last4 text",
        "created_at timestamp with time zone",
        "used_at timestamp with time zone",
        "revoked_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "link_codes",
      columns: [
        "hash text",
        "person text",
        "conversation uuid",
        "expires_at timestamp with time zone",
        "used_at timestamp with time zone",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "locations",
      columns: [
        "id uuid",
        "seq bigint",
        "name text",
        "city text",
        "address text",
        "kind text",
        "desks double precision",
        "open boolean",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "memories",
      columns: [
        "id uuid",
        "seq bigint",
        "visitor text",
        "kind text",
        "text text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "notes",
      columns: [
        "id bigint",
        "title text",
        "body text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "notifications",
      columns: [
        "id uuid",
        "seq bigint",
        "key text",
        "recipient text",
        "message text",
        "link text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "outbound",
      columns: [
        "id uuid",
        "key text",
        "channel text",
        "address text",
        "body text",
        "status text",
        "provider_id text",
        "template text",
        "error text",
        "attempts integer",
        "sending_until timestamp with time zone",
        "created_at timestamp with time zone",
        "updated_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "prompts",
      columns: [
        "id uuid",
        "name text",
        "version integer",
        "text text",
        "note text",
        "share integer",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "reconcile_seen",
      columns: ["source text", "chain text", "key text", "customer text"],
    },
    {
      name: "reconciliations",
      columns: [
        "id bigint",
        "source text",
        "listed integer",
        "missed integer",
        "gone integer",
        "complete boolean",
        "reconciled_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "recordings",
      columns: [
        "id uuid",
        "seq bigint",
        "request_id uuid",
        "name text",
        "seconds double precision",
        "scenes jsonb",
        "summary text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "reports",
      columns: [
        "id uuid",
        "seq bigint",
        "request_id uuid",
        "report text",
        "findings jsonb",
        "dollars double precision",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "requests",
      columns: [
        "id uuid",
        "seq bigint",
        "title text",
        "details text",
        "team text",
        "priority text",
        "status text",
        "created_at timestamp with time zone",
        "updated_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "sessions",
      columns: [
        "id uuid",
        "key_id uuid",
        "hash text",
        "expires_at timestamp with time zone",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "sheets",
      columns: [
        "id uuid",
        "seq bigint",
        "name text",
        "bytes bytea",
        "row_count integer",
        "columns jsonb",
        "totals jsonb",
        "uploader text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "stream_parts",
      columns: [
        "stream uuid",
        "conversation text",
        "seq integer",
        "chunk text",
        "done boolean",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "suppressions",
      columns: [
        "id uuid",
        "address text",
        "reason text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "syncs",
      columns: [
        "source text",
        "pulled_at timestamp with time zone",
        "pulled integer",
        "resume_after text",
        "resume_since timestamp with time zone",
        "read_from timestamp with time zone",
        "chain_began timestamp with time zone",
        "lease text",
        "lease_until timestamp with time zone",
        "full_after text",
        "full_began timestamp with time zone",
        "reconcile_state text",
        "reconcile_after text",
        "reconcile_began timestamp with time zone",
        "reconcile_chain text",
        "reconcile_backfill boolean",
        "customer text",
      ],
    },
    {
      name: "ticket_log",
      columns: [
        "id bigint",
        "source text",
        "key text",
        "path text",
        "kind text",
        "lag_seconds integer",
        "logged_at timestamp with time zone",
        "chain text",
        "customer text",
      ],
    },
    {
      name: "ticket_tombstones",
      columns: [
        "id text",
        "dropped_at timestamp with time zone",
        "source text",
        "key text",
        "body text",
        "updated_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "tickets",
      columns: [
        "id text",
        "source text",
        "number integer",
        "title text",
        "body text",
        "state text",
        "assignee text",
        "labels jsonb",
        "link text",
        "updated_at timestamp with time zone",
        "synced_at timestamp with time zone",
        "key text",
        "team text",
        "raw jsonb",
        "applied jsonb",
        "assignees jsonb",
        "author text",
        "customer text",
      ],
    },
    {
      name: "traces",
      columns: [
        "id uuid",
        "seq bigint",
        "time timestamp with time zone",
        "tenant text",
        "name text",
        "prompt text",
        "model text",
        "input integer",
        "output integer",
        "cached integer",
        "dollars double precision",
        "ms integer",
        "ok boolean",
        "error text",
        "customer text",
      ],
    },
    {
      name: "users",
      columns: [
        "id uuid",
        "name text",
        "kind text",
        "role text",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
    {
      name: "vendors",
      columns: [
        "id uuid",
        "seq bigint",
        "name text",
        "email text",
        "phone text",
        "category text",
        "preferred boolean",
        "created_at timestamp with time zone",
        "customer text",
      ],
    },
  ]);
});
