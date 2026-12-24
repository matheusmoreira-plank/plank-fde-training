import { beforeEach, describe, expect, test } from "vitest";
import { checkAlerts } from "@/lib/alerts";
import { query } from "@/lib/db";
import { recordTrace } from "@/lib/tracing";

// checkAlerts on traces written with recordTrace. Haiku 5.5's output costs
// $0.50 per million tokens, so 1,000,000 output tokens are $0.50.

async function seed(count: number, { failed = 0, dollarsEach = 0 } = {}) {
  for (let index = 0; index < count; index++) {
    await recordTrace({
      tenant: "visitor-1",
      name: "chat",
      model: "claude-haiku-5-5",
      usage: { inputTokens: 0, outputTokens: dollarsEach * 2_000_000 },
      ms: 800,
      error: index < failed ? new Error("Overloaded") : undefined,
    });
  }
}

beforeEach(async () => {
  await query("delete from traces");
});

describe("checkAlerts", () => {
  test("ignores traces after the time it is given", async () => {
    await seed(11, { failed: 11, dollarsEach: 0.5 });
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);

    expect(await checkAlerts(5, twoHoursAgo)).toEqual([]);
  });

  test("keys the alerts by the UTC hour and day of the time it is given", async () => {
    await seed(11, { failed: 11, dollarsEach: 0.5 });
    const now = new Date(Date.now() + 60_000);
    const iso = now.toISOString();

    const alerts = await checkAlerts(5, now);

    expect(alerts.map(({ kind, key }) => ({ kind, key }))).toEqual([
      { kind: "failures", key: `watch:failures:${iso.slice(0, 13)}` },
      { kind: "spend", key: `watch:spend:${iso.slice(0, 10)}` },
    ]);
  });

  test("names a fixed time's keys in UTC", async () => {
    await query(
      `insert into traces (tenant, name, model, input, output, cached,
         dollars, ms, ok, error, time)
       select 'v', 'chat', 'claude-haiku-5-5', 0, 0, 0, 0.5, 1, false,
         'Overloaded', '2026-03-04T23:30:00Z'::timestamptz
       from generate_series(1, 11)`,
    );

    const alerts = await checkAlerts(5, new Date("2026-03-04T23:59:00Z"));

    expect(alerts.map(({ key }) => key)).toEqual([
      "watch:failures:2026-03-04T23",
      "watch:spend:2026-03-04",
    ]);
  });
});
