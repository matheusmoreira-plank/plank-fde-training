import { describe, expect, test } from "vitest";
import { ownerQuery, query, withCustomer } from "@/lib/db";
import { schema, separation } from "@/lib/schema";

// The app queries as workbot_app, as the deployment's customer
// (fieldstone-supply in the tests, vitest.config.mts), and Postgres keeps
// each customer's rows apart (separation in src/lib/schema.ts).

const note = (title: string) =>
  query(`insert into notes (title, body) values ($1, 'b') returning id`, [
    title,
  ]);
const titles = async () =>
  (await query(`select title from notes order by title`)).map(
    (row) => row.title,
  );

describe("the customers' separation", () => {
  test("2 customers on one database each read only their own rows", async () => {
    await query("delete from notes");
    await withCustomer("harbor-dental", () => query("delete from notes"));
    await note("Fieldstone's");
    await withCustomer("harbor-dental", () => note("Harbor's"));

    expect(await titles()).toEqual(["Fieldstone's"]);
    expect(await withCustomer("harbor-dental", titles)).toEqual(["Harbor's"]);
    // Neither can change the other's.
    await withCustomer("harbor-dental", () => query("delete from notes"));
    expect(await titles()).toEqual(["Fieldstone's"]);
  });

  test("refuses a write as another customer", async () => {
    await expect(
      query(
        `insert into notes (title, body, customer) values ('x', 'b', 'harbor-dental')`,
      ),
    ).rejects.toThrow(/row-level security/);
  });

  test("a query with no customer reads and writes nothing", async () => {
    await note("Visible");

    expect(await withCustomer("", titles)).toEqual([]);
    await expect(withCustomer("", () => note("Nobody's"))).rejects.toThrow(
      /row-level security/,
    );
  });

  test("the app's role owns no table and bypasses nothing", async () => {
    const [role] = await ownerQuery(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'workbot_app'`,
    );
    const owned = await ownerQuery(
      `select tablename from pg_tables
       where schemaname = 'public' and tableowner = 'workbot_app'`,
    );
    const [{ user }] = await query(`select current_user as user`);

    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
    expect(owned).toEqual([]);
    expect(user).toBe("workbot_app");
  });

  test("every table has its policy enabled and a customer column", async () => {
    const tables = await ownerQuery(
      `select c.relname as table, c.relrowsecurity as enabled,
         exists (select 1 from pg_policies p
                 where p.tablename = c.relname and p.policyname = 'customer_rows')
           as policy,
         exists (select 1 from information_schema.columns k
                 where k.table_name = c.relname and k.column_name = 'customer')
           as customer
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );

    expect(tables.length).toBeGreaterThan(20);
    expect(
      tables.filter(
        (table) => !(table.enabled && table.policy && table.customer),
      ),
    ).toEqual([]);
  });

  test("the schema and the separation apply twice to the same database", async () => {
    for (const statement of [...schema, ...separation("fieldstone-supply")]) {
      await ownerQuery(statement);
    }

    expect(await titles()).toContain("Fieldstone's");
  });

  test("refuses a customer id that could break out of its quotes", () => {
    expect(() => separation("x'; drop table notes; --")).toThrow(
      /isn't a customer's id/,
    );
  });
});
