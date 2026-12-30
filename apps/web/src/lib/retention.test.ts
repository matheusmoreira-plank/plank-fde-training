import { describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { applyRetention } from "@/lib/retention";
import { defaults, resolve } from "@/lib/settings";
import { recordTrace } from "@/lib/tracing";

const usage = { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 };

async function seed() {
  await query("delete from traces");
  await query("delete from cache_reads");
  await query("delete from ticket_log");
  await query("delete from inbox");
  await query("delete from sessions");
  await query("delete from sheets");
  await query(
    `insert into sheets (name, bytes, row_count, columns, totals, created_at)
     values ('old.xlsx', '\\x01'::bytea, 1, '[]', '[]', now() - interval '40 days'),
       ('new.xlsx', '\\x01'::bytea, 1, '[]', '[]', now())`,
  );
  for (const name of ["old", "new"]) {
    await recordTrace({
      tenant: "t",
      name,
      model: "claude-haiku-5-5",
      usage,
      ms: 1,
    });
  }
  await query(
    `update traces set time = now() - interval '100 days' where name = 'old'`,
  );
  await query(
    `insert into cache_reads (tenant, source, outcome, age_seconds, read_at)
     values ('t', 'page', 'hit', 1, now() - interval '40 days'),
       ('t', 'page', 'hit', 1, now())`,
  );
  await query(
    `insert into ticket_log (source, key, path, kind, lag_seconds, logged_at)
     values ('github:a/b', '1', 'pull', 'change', 5, now() - interval '40 days')`,
  );
  await query(
    `insert into inbox (name, media_type, bytes, status, updated_at)
     values ('old.pdf', 'application/pdf', '\\x0102'::bytea, 'stored', now() - interval '40 days'),
       ('waiting.pdf', 'application/pdf', '\\x0102'::bytea, 'awaiting_review', now() - interval '40 days'),
       ('new.pdf', 'application/pdf', '\\x0102'::bytea, 'stored', now())`,
  );
}

describe("applyRetention", () => {
  test("deletes what outlived its window, keeps the rest, and a second run deletes nothing", async () => {
    await seed();

    expect(await applyRetention()).toEqual({
      traces: 1,
      measurements: 2,
      documentBytes: 1,
      sheets: 1,
      streamParts: 0,
      sessions: 0,
    });
    expect(
      (await query(`select name from sheets`)).map((row) => row.name),
    ).toEqual(["new.xlsx"]);
    expect(
      (await query(`select name from traces`)).map((row) => row.name),
    ).toEqual(["new"]);
    expect(
      await query(
        `select name, length(bytes) as size from inbox order by name`,
      ),
    ).toEqual([
      { name: "new.pdf", size: 2 },
      { name: "old.pdf", size: 0 },
      // A document still waiting for its reviewer keeps its bytes.
      { name: "waiting.pdf", size: 2 },
    ]);
    expect(await applyRetention()).toEqual({
      traces: 0,
      measurements: 0,
      documentBytes: 0,
      sheets: 0,
      streamParts: 0,
      sessions: 0,
    });
  });

  test("the windows are configuration a customer may shorten, not lengthen", () => {
    expect(
      resolve(defaults, { retention: { traces: 30 } }, {}).retention,
    ).toEqual({
      traces: 30,
      measurements: 30,
      documentBytes: 30,
      sheets: 30,
    });
    expect(() => resolve(defaults, { retention: { traces: 365 } }, {})).toThrow(
      /may shorten the traces retention window, 90 days, but not lengthen/,
    );
  });
});
