import { beforeEach, describe, expect, test, vi } from "vitest";
import { query, withCustomer } from "@/lib/db";
import {
  type Consumer,
  deliverEvents,
  MAX_EVENT_ATTEMPTS,
  notifications,
} from "@/lib/events";
import { createRequest } from "@/lib/requests";

vi.mock("@/lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/analytics")>()),
  capture: vi.fn(async () => {}),
}));

beforeEach(async () => {
  for (const table of [
    "events",
    "event_offsets",
    "event_attempts",
    "dead_letters",
    "notifications",
    "requests",
  ]) {
    await query(`delete from ${table}`);
  }
});

const file = (title: string) =>
  createRequest({ title, team: "finance", priority: "normal" });

describe("domain events", () => {
  test("a request filed anywhere writes its event in the same transaction", async () => {
    const filed = await file("Pay Acme invoice INV-1");
    expect(filed.ok).toBe(true);

    const events = await query(
      `select topic, version, key, payload from events`,
    );
    expect(events).toEqual([
      expect.objectContaining({
        topic: "request.created",
        version: 1,
        key: filed.ok ? filed.request.id : "",
      }),
    ]);
  });

  test("notifies the team once, however often its event is read", async () => {
    await file("Pay Acme invoice INV-1");
    expect(await deliverEvents(notifications)).toMatchObject({ delivered: 1 });
    // A second delivery has nothing new, and a repeat of the same event,
    // as after a crash before the position moved, writes nothing more.
    expect(await deliverEvents(notifications)).toMatchObject({ delivered: 0 });
    await query(`delete from event_offsets`);
    expect(await deliverEvents(notifications)).toMatchObject({ delivered: 1 });

    const sent = await query(
      `select recipient, message, link from notifications`,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].message).toContain("Pay Acme invoice INV-1");
  });

  test("an event of an unknown version waits in the dead letters while the ones after it go through", async () => {
    await file("First");
    await query(`update events set version = 2`);
    await file("Second");

    for (let attempt = 1; attempt < MAX_EVENT_ATTEMPTS; attempt++) {
      expect(await deliverEvents(notifications)).toMatchObject({
        delivered: 0,
        waiting: true,
      });
    }
    expect(await deliverEvents(notifications)).toMatchObject({
      delivered: 1,
      deadLettered: 1,
    });
    const [letter] = await query(`select source, error from dead_letters`);
    expect(letter).toEqual({
      source: "events/notifications",
      error: "No reader for request.created version 2.",
    });
    const sent = await query(`select message from notifications`);
    expect(sent.map((row) => row.message)).toEqual([
      expect.stringContaining("Second"),
    ]);
  });

  test("2 customers on one database each keep their own position", async () => {
    await file("Fieldstone's request");
    await withCustomer("harbor-dental", () =>
      createRequest({
        title: "Harbor's request",
        team: "finance",
        priority: "normal",
      }),
    );

    expect(await deliverEvents(notifications)).toMatchObject({ delivered: 1 });
    expect(
      await withCustomer("harbor-dental", () => deliverEvents(notifications)),
    ).toMatchObject({ delivered: 1 });
    expect(
      await withCustomer("harbor-dental", () => deliverEvents(notifications)),
    ).toMatchObject({ delivered: 0 });
  });

  test("each consumer reads in order from its own position", async () => {
    const seen: string[] = [];
    const recorder: Consumer = {
      name: "recorder",
      topics: ["request.created"],
      async handle(event) {
        seen.push(String(event.payload.title));
      },
    };
    await file("One");
    await file("Two");
    await deliverEvents(recorder, { limit: 1 });
    await file("Three");
    await deliverEvents(recorder);

    expect(seen).toEqual(["One", "Two", "Three"]);
  });
});
