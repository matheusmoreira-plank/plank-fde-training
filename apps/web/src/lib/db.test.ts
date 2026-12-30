import { describe, expect, test, vi } from "vitest";
import { isDatabaseReachable, ownerQuery, query } from "@/lib/db";
import { schema } from "@/lib/schema";

// The tests run on an in-memory PGlite database (vitest.config.mts), which
// runs the same SQL as Postgres.

describe("query", () => {
  test("runs the schema first, so the requests table exists", async () => {
    expect(await query("select count(*)::int as count from requests")).toEqual([
      { count: 0 },
    ]);
  });

  test("sends params as $1 to $n, apart from the SQL", async () => {
    const text = "'); drop table requests; --";

    expect(await query("select $1::text as text", [text])).toEqual([{ text }]);
    expect(await query("select count(*)::int as count from requests")).toEqual([
      { count: 0 },
    ]);
  });

  test("runs one statement per call", async () => {
    await expect(query("select 1; select 2")).rejects.toThrow();
  });
});

describe("schema", () => {
  test("every statement can run again on a database that already has it", async () => {
    for (const statement of schema) await ownerQuery(statement);

    expect(
      await query(
        "select column_name from information_schema.columns where table_name = 'requests' order by ordinal_position",
      ),
    ).toEqual(
      [
        "id",
        "seq",
        "title",
        "details",
        "team",
        "priority",
        "status",
        "created_at",
        "updated_at",
        // The customer whose rows these are (separation, Day 30).
        "customer",
      ].map((column_name) => ({ column_name })),
    );
  });

  test("a request filed before updated_at takes its filing time as its version", async () => {
    await ownerQuery(`alter table requests drop column updated_at`);
    const [filed] = await query(
      `insert into requests (title, team, priority, created_at)
       values ('Badge reader', 'it', 'low', now() - interval '2 days')
       returning id`,
    );

    for (const statement of schema.filter((text) =>
      /^(alter table requests\b|do \$\$[\s\S]*'requests')[\s\S]*updated_at/.test(
        text,
      ),
    )) {
      await ownerQuery(statement);
    }

    const [row] = await query(
      `select updated_at = created_at as backfilled from requests
       where id = $1`,
      [filed?.id],
    );
    await query(`delete from requests where id = $1`, [filed?.id]);
    expect(row?.backfilled).toBe(true);
  });

  test("a start replaces a trigger's function only when its body changed, and no trigger", async () => {
    // A catalog row's xmin moves with each write to it.
    const versions = () =>
      query(
        `select proname as name, xmin::text as version from pg_proc
         where proname in ('tickets_keyed', 'requests_versioned',
           'tickets_tombstoned', 'drop_ticket')
         union all
         select tgname, xmin::text from pg_trigger
         where tgname in ('tickets_keyed', 'requests_versioned',
           'tickets_tombstoned')
         order by 1, 2`,
      );
    const before = await versions();
    expect(before).toHaveLength(7);

    for (const statement of schema) await ownerQuery(statement);

    expect(await versions()).toEqual(before);

    // A function whose body changed, as an earlier version's, is replaced.
    const body = async () =>
      (
        await query(
          `select prosrc from pg_proc where proname = 'requests_versioned'`,
        )
      )[0]?.prosrc;
    const current = await body();
    await ownerQuery(`create or replace function requests_versioned()
      returns trigger language plpgsql as $$ begin return new; end $$`);
    for (const statement of schema) await ownerQuery(statement);
    expect(await body()).toBe(current);
  });

  test("indexes the requests and documents by the order they were filed", async () => {
    expect(
      await query(
        `select tablename from pg_indexes
         where tablename in ('requests', 'documents')
           and indexdef like '%(seq)'
         order by tablename`,
      ),
    ).toEqual([{ tablename: "documents" }, { tablename: "requests" }]);
  });

  test("indexes a reconciliation's log rows by its chain", async () => {
    expect(
      await query(
        `select indexdef from pg_indexes where indexname = 'ticket_log_chain'`,
      ),
    ).toEqual([
      {
        indexdef: expect.stringContaining(
          "(source, chain, kind) WHERE (chain IS NOT NULL)",
        ),
      },
    ]);
  });

  test("indexes the tickets still without their record by source", async () => {
    expect(
      await query(
        `select indexdef from pg_indexes
         where tablename = 'tickets' and indexdef like '%WHERE (raw =%'`,
      ),
    ).toEqual([
      {
        indexdef: expect.stringContaining("(source) WHERE (raw = '{}'::jsonb)"),
      },
    ]);
  });

  test("the database leaves a request's team to the configuration", async () => {
    // A customer's teams come from content/customer.json, which the request
    // model checks, so the database takes a team the first customer didn't
    // have.
    await expect(
      query(
        "insert into requests (title, team, priority) values ('Refund', 'legal', 'low') returning team",
      ),
    ).resolves.toEqual([{ team: "legal" }]);
    await expect(
      query(
        "select 1 from pg_constraint where conname = 'requests_team_check'",
      ),
    ).resolves.toEqual([]);
  });

  test("the database still refuses a priority the model doesn't have", async () => {
    await expect(
      query(
        "insert into requests (title, team, priority) values ('Refund', 'finance', 'someday')",
      ),
    ).rejects.toThrow("check constraint");
  });
});

describe("isDatabaseReachable", () => {
  test("is true when the database answers", async () => {
    expect(await isDatabaseReachable()).toBe(true);
  });

  test("is false when the server refuses, and the next query tries again", async () => {
    const store = globalThis as { __workbotDatabase?: unknown };
    const inMemory = store.__workbotDatabase;
    // Nothing listens on port 1, so the connection is refused at once.
    vi.stubEnv("DATABASE_URL", "postgres://127.0.0.1:1/workbot");
    vi.resetModules();
    store.__workbotDatabase = undefined;
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const fresh = await import("@/lib/db");

      expect(await fresh.isDatabaseReachable()).toBe(false);
      expect(store.__workbotDatabase).toBeUndefined();
    } finally {
      store.__workbotDatabase = inMemory;
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });
});
