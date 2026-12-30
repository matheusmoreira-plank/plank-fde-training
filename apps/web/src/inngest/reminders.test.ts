import { InngestTestEngine } from "@inngest/test";
import { beforeEach, describe, expect, test } from "vitest";
import { reminders } from "@/inngest/reminders";
import { query } from "@/lib/db";
import { receive, recordDecision, updateItem } from "@/lib/inbox";
import { listNotifications } from "@/lib/notify";
import { createRequest } from "@/lib/requests";

// The reminders on @inngest/test's engine, against rows backdated with SQL.

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

async function waiting(name: string, hours: number) {
  const [item] = await receive(
    [{ name, mediaType: "application/pdf", bytes: pdf }],
    undefined,
  );
  await updateItem(item.id, { status: "awaiting_review" });
  await query(
    `update inbox set waiting_since = now() - make_interval(hours => $2)
     where id = $1`,
    [item.id, hours],
  );
  return item;
}

async function filed(title: string, days: number, status = "open") {
  const result = await createRequest({ title, team: "finance" });
  if (!result.ok) throw new Error("The request was not filed.");
  await query(
    `update requests set created_at = now() - make_interval(days => $2),
       status = $3
     where id = $1`,
    [result.request.id, days, status],
  );
  return result.request;
}

beforeEach(async () => {
  await query("delete from inbox");
  await query("delete from notifications");
  await query("delete from requests");
});

describe("the reminders", () => {
  test("nudges the reviewers on old reviews and checks in on old open requests", async () => {
    const old = await waiting("old.pdf", 30);
    await waiting("recent.pdf", 2);
    const answered = await waiting("answered.pdf", 40);
    await recordDecision(answered.id, { decision: "reject", corrections: {} });
    const stale = await filed("Pay the printer invoice", 9);
    await filed("A new request", 2);
    await filed("A finished one", 20, "done");

    const { result, ctx } = await new InngestTestEngine({
      function: reminders,
    }).execute({ events: [{ name: "reminders/requested", data: {} }] });

    expect(result).toEqual({ reminded: 1, checkedIn: 1 });
    const steps = ctx.step.run.mock.calls.map(([id]) => id);
    expect(steps).toEqual([
      "find-waiting",
      `remind-${old.id}`,
      "find-stale",
      `check-in-${stale.id}`,
    ]);
    const messages = (await listNotifications()).reverse();
    expect(
      messages.map(({ recipient, link }) => ({ recipient, link })),
    ).toEqual([
      { recipient: "reviewers", link: "/admin/inbox" },
      { recipient: "team:finance", link: `/requests/${stale.id}` },
    ]);
    expect(messages[0].message).toMatch(
      /^old\.pdf has waited for a review since \d{1,2} \w{3} \d{4}\.$/,
    );
    expect(messages[1].message).toMatch(
      /^"Pay the printer invoice" has been open since \d{1,2} \w{3} \d{4}\. Is it still needed, Finance\?$/,
    );
  });

  test("sends every late document and request its message, past 50 of each", async () => {
    const items = await receive(
      Array.from({ length: 60 }, (_, index) => ({
        name: `late-${index}.pdf`,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      undefined,
    );
    await query(
      `update inbox set status = 'awaiting_review',
         waiting_since = now() - interval '30 hours'`,
    );
    for (let index = 0; index < 55; index++) {
      await filed(`Old request ${index}`, 8);
    }

    const { result } = await new InngestTestEngine({
      function: reminders,
    }).execute({ events: [{ name: "reminders/requested", data: {} }] });

    expect(result).toEqual({ reminded: 60, checkedIn: 55 });
    const messages = await listNotifications(200);
    expect(messages).toHaveLength(115);
    expect(
      new Set(
        messages
          .filter((message) => message.recipient === "reviewers")
          .map((message) => message.message.split(" ")[0]),
      ),
    ).toEqual(new Set(items.map((item) => item.name)));
  });

  test("sends nothing when nothing is late", async () => {
    await waiting("recent.pdf", 2);
    await filed("A new request", 2);

    const { result } = await new InngestTestEngine({
      function: reminders,
    }).execute({ events: [{ name: "reminders/requested", data: {} }] });

    expect(result).toEqual({ reminded: 0, checkedIn: 0 });
    expect(await listNotifications()).toEqual([]);
  });
});
