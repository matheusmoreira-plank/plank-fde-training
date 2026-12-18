import { describe, expect, test } from "vitest";
import { query } from "@/lib/db";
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
    for (const statement of schema) await query(statement);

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
      ].map((column_name) => ({ column_name })),
    );
  });

  test("the database refuses a team the model doesn't have", async () => {
    await expect(
      query(
        "insert into requests (title, team, priority) values ('Refund', 'legal', 'low')",
      ),
    ).rejects.toThrow("check constraint");
  });
});
