import { describe, expect, test } from "vitest";
import { QueryRefused, withSandbox } from "@/lib/sandbox";
import type { Table } from "@/lib/sandbox";

const table: Table = {
  columns: [
    { name: "order", header: "Order", type: "VARCHAR" },
    { name: "day", header: "Day", type: "DATE" },
    { name: "revenue", header: "Revenue", type: "DOUBLE" },
    { name: "paid", header: "Paid", type: "BOOLEAN" },
  ],
  rows: Array.from({ length: 120 }, (_, index) => [
    `SO-${index + 1}`,
    `2026-12-${String((index % 31) + 1).padStart(2, "0")}`,
    index + 0.5,
    index % 2 === 0,
  ]),
};

describe("withSandbox", () => {
  test("runs a SELECT, quoting a reserved word, and stops reading at 50 rows", async () => {
    // What plain code finds over the same rows.
    const matching = table.rows.filter((row) =>
      String(row[0]).startsWith("SO-1"),
    );
    const revenue = matching.reduce((sum, row) => sum + Number(row[2]), 0);
    const last = matching
      .map((row) => String(row[1]))
      .sort()
      .at(-1);
    await withSandbox(table, async ({ run, reserved }) => {
      expect(reserved.has("order")).toBe(true);
      expect(
        await run(
          `select count(*) as orders, sum(revenue) as revenue, max(day) as last from sheet where "order" like 'SO-1%'`,
        ),
      ).toEqual({
        columns: ["orders", "revenue", "last"],
        rows: [[String(matching.length), revenue, last]],
        more: false,
      });
      const many = await run("select * from sheet");
      expect(many.rows).toHaveLength(50);
      expect(many.more).toBe(true);
    });
  });

  test("refuses a write, 2 statements and anything but a SELECT", async () => {
    await withSandbox(table, async ({ run }) => {
      await expect(run("delete from sheet")).rejects.toThrow(QueryRefused);
      await expect(run("drop table sheet")).rejects.toThrow(QueryRefused);
      await expect(run("select 1; select 2")).rejects.toThrow(
        "A query is exactly one statement, and this is 2.",
      );
      await expect(run("set memory_limit = '8GB'")).rejects.toThrow(
        QueryRefused,
      );
      // The sheet is as it was.
      expect((await run("select count(*) from sheet")).rows).toEqual([["120"]]);
    });
  });

  test("reads no file and loads no extension", async () => {
    await withSandbox(table, async ({ run }) => {
      await expect(
        run("select * from read_text('/etc/hosts')"),
      ).rejects.toThrow(/disabled|Permission/i);
      await expect(
        run("select * from read_csv('https://example.com/data.csv')"),
      ).rejects.toThrow();
    });
  });

  test("stops a query that runs too long", async () => {
    await withSandbox(
      table,
      async ({ run }) => {
        await expect(
          run("select count(*) from range(100000000000) a"),
        ).rejects.toThrow("The query ran past 0.5 seconds and was stopped.");
        // The sandbox answers the next query.
        expect((await run("select 1 as one")).rows).toEqual([[1]]);
      },
      { seconds: 0.5 },
    );
  });
});
