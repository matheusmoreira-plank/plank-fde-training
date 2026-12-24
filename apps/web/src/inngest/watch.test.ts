import { InngestTestEngine } from "@inngest/test";
import { beforeEach, describe, expect, test } from "vitest";
import { watch } from "@/inngest/watch";
import { checkAlerts } from "@/lib/alerts";
import { query } from "@/lib/db";
import { listNotifications, notify } from "@/lib/notify";
import { recordTrace } from "@/lib/tracing";

// The watch on @inngest/test's engine, against traces written with
// recordTrace and backdated with SQL. Haiku 5.5's output costs $0.50 per
// million tokens, so 1,000,000 output tokens are $0.50.

async function seed(
  count: number,
  { failed = 0, dollarsEach = 0, hoursAgo = 0 } = {},
) {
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
  if (hoursAgo > 0) {
    await query(
      `update traces set time = now() - make_interval(hours => $1)
       where time > now() - interval '1 minute'`,
      [hoursAgo],
    );
  }
}

beforeEach(async () => {
  await query("delete from traces");
  await query("delete from notifications");
});

describe("the watch", () => {
  test("alerts ops on 11 traces with too many failures and too much spend", async () => {
    // 11 calls in the last hour, 2 of them failed (18%), at $0.50 each:
    // $5.50 in the day, over the $5 default.
    await seed(11, { failed: 2, dollarsEach: 0.5 });

    const { result, ctx } = await new InngestTestEngine({
      function: watch,
    }).execute({ events: [{ name: "watch/requested", data: {} }] });

    expect(result).toEqual({ alerts: ["failures", "spend"] });
    expect(ctx.step.run.mock.calls.map(([id]) => id)).toEqual([
      "check",
      "alert-1",
      "alert-2",
    ]);
    const messages = (await listNotifications()).reverse();
    expect(
      messages.map(({ recipient, link }) => ({ recipient, link })),
    ).toEqual([
      { recipient: "ops", link: "/admin/traces" },
      { recipient: "ops", link: "/admin/traces" },
    ]);
    expect(messages[0].message).toBe(
      "2 of the last hour's 11 model calls failed (18%), over the 10% WorkBot alerts on.",
    );
    expect(messages[1].message).toBe(
      "Model calls cost $5.50 in the last 24 hours, over the $5.00 budget (ALERT_DAILY_DOLLARS).",
    );
    // The traces page lists ops's messages only.
    await notify("reviewers", "A document waits.", "/admin/inbox");
    expect(
      (await listNotifications(10, "ops")).map((message) => message.recipient),
    ).toEqual(["ops", "ops"]);
  });

  test("sends an alert once when it runs again in the same hour", async () => {
    await seed(11, { failed: 2, dollarsEach: 0.5 });

    for (let run = 0; run < 2; run++) {
      await new InngestTestEngine({ function: watch }).execute({
        events: [{ name: "watch/requested", data: {} }],
      });
    }

    expect(await listNotifications()).toHaveLength(2);
  });

  test("sends nothing on a quiet hour", async () => {
    await seed(20, { failed: 1, dollarsEach: 0.01 });

    const { result } = await new InngestTestEngine({
      function: watch,
    }).execute({ events: [{ name: "watch/requested", data: {} }] });

    expect(result).toEqual({ alerts: [] });
    expect(await listNotifications()).toEqual([]);
  });
});

describe("checkAlerts", () => {
  test("needs at least 10 calls in the hour before it alerts on failures", async () => {
    // 5 of 9 failed: over half, but too few calls to page anyone.
    await seed(9, { failed: 5 });
    expect(await checkAlerts(5)).toEqual([]);

    // 1 of 10 is 10%, which isn't over it.
    await query("delete from traces");
    await seed(10, { failed: 1 });
    expect(await checkAlerts(5)).toEqual([]);
  });

  test("reads failures from the last hour and spend from the last day", async () => {
    // 2 hours ago: failures too old to count, spend still in the day.
    await seed(12, { failed: 12, dollarsEach: 0.5, hoursAgo: 2 });
    expect((await checkAlerts(5)).map((alert) => alert.kind)).toEqual([
      "spend",
    ]);

    // A day and a half ago: out of both windows.
    await query("update traces set time = now() - interval '36 hours'");
    expect(await checkAlerts(5)).toEqual([]);
  });

  test("takes its budget from the caller", async () => {
    await seed(2, { dollarsEach: 1 });

    expect((await checkAlerts(1.5)).map((alert) => alert.kind)).toEqual([
      "spend",
    ]);
    expect(await checkAlerts(5)).toEqual([]);
  });
});
