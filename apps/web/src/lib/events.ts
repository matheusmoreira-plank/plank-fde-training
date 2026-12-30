import { io } from "next/cache";
import { z } from "zod";
import { capture } from "@/lib/analytics";
import { recordDeadLetter } from "@/lib/dead-letters";
import { query } from "@/lib/db";
import { teamRecipient } from "@/lib/inbox-model";
import { notify } from "@/lib/notify";
import { teamLabel, customer } from "@/lib/customer";

// Domain events on Postgres (Day 33). A change that matters to more than
// one part of WorkBot writes an event in the same transaction as the
// change: every request, however it is filed, writes request.created
// through a trigger on requests (src/lib/schema.ts), an outbox, so the event
// is never lost and never invented. Each consumer reads the events of its
// topics after its own position, in order, and acts on its own; the code
// that files a request knows none of them. Ids are handed out before
// commit, so 2 requests filed at once can commit out of order, and a
// reader that passed id 2 would never go back for id 1: each event keeps
// the transaction that wrote it, and a consumer reads only events from
// transactions older than every one still running, in transaction order.
// Delivery is at least once: a consumer that fails an event 3 times
// dead-letters it and moves past it, so one bad event can't hold up the
// rest.

export const domainEvent = z.object({
  id: z.coerce.number().int(),
  topic: z.string(),
  version: z.number().int(),
  key: z.string(),
  payload: z.record(z.string(), z.unknown()),
  xid: z.string(),
});
export type DomainEvent = z.infer<typeof domainEvent>;

// An event schema is an API: consumers ignore fields they don't know, and a
// change that would break one is a new version.
export const requestCreatedV1 = z.looseObject({
  id: z.uuid(),
  title: z.string(),
  team: z.string(),
  priority: z.string(),
});

export class UnknownVersion extends Error {
  constructor(event: DomainEvent) {
    super(`No reader for ${event.topic} version ${event.version}.`);
    this.name = "UnknownVersion";
  }
}

export type Consumer = {
  name: string;
  topics: readonly string[];
  handle(event: DomainEvent): Promise<void>;
};

// A request's team hears of it, once per event however often it is read:
// a person reads it, so a repeat is never written.
export const notifications: Consumer = {
  name: "notifications",
  topics: ["request.created"],
  async handle(event) {
    if (event.version !== 1) throw new UnknownVersion(event);
    const request = requestCreatedV1.parse(event.payload);
    await notify(
      teamRecipient(request.team),
      `New request for ${teamLabel(customer, request.team)}: ${request.title}`,
      `/requests/${request.id}`,
      `event:${event.id}:notifications`,
    );
  },
};

// A line in analytics for every request. A rare repeat after a crash
// between the post and the move of its position is accepted.
export const analytics: Consumer = {
  name: "analytics",
  topics: ["request.created"],
  async handle(event) {
    if (event.version !== 1) throw new UnknownVersion(event);
    const request = requestCreatedV1.parse(event.payload);
    await capture(
      "request_created",
      { requestId: request.id, team: request.team, priority: request.priority },
      `request:${request.id}`,
    );
  },
};

export const CONSUMERS: readonly Consumer[] = [notifications, analytics];
export const MAX_EVENT_ATTEMPTS = 3;

const COLUMNS = `id, topic, version, key, payload, xid::text as xid`;

async function advance(consumer: string, event: DomainEvent): Promise<void> {
  await query(
    `insert into event_offsets (consumer, xid, id) values ($1, $2::xid8, $3)
     on conflict (customer, consumer) do update
       set xid = excluded.xid, id = excluded.id, updated_at = now()
       where (event_offsets.xid, event_offsets.id)
         < (excluded.xid, excluded.id)`,
    [consumer, event.xid, event.id],
  );
}

// The events of the consumer's topics after its position, from
// transactions older than every one still running.
async function pending(consumer: Consumer, limit: number) {
  const rows = await query(
    `select ${COLUMNS} from events
     where topic = any($2::text[])
       and (xid, id) > (
         coalesce((select xid from event_offsets where consumer = $1),
           '0'::xid8),
         coalesce((select id from event_offsets where consumer = $1), 0))
       and xid < pg_snapshot_xmin(pg_current_snapshot())
     order by xid, id
     limit $3`,
    [consumer.name, consumer.topics, limit],
  );
  return rows.map((row) => domainEvent.parse(row));
}

// Delivers the consumer's pending events in order. An event that fails
// waits for the next delivery, and on its 3rd failure goes to the dead
// letters and the consumer moves past it.
export async function deliverEvents(
  consumer: Consumer,
  { limit = 100 }: { limit?: number } = {},
): Promise<{ delivered: number; deadLettered: number; waiting: boolean }> {
  let delivered = 0;
  let deadLettered = 0;
  for (const event of await pending(consumer, limit)) {
    try {
      await consumer.handle(event);
      delivered += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const [row] = await query(
        `insert into event_attempts (consumer, event_id, attempts, error)
         values ($1, $2, 1, $3)
         on conflict (consumer, event_id) do update
           set attempts = event_attempts.attempts + 1, error = excluded.error
         returning attempts`,
        [consumer.name, event.id, message],
      );
      if (Number(row.attempts) < MAX_EVENT_ATTEMPTS) {
        return { delivered, deadLettered, waiting: true };
      }
      await recordDeadLetter({
        source: `events/${consumer.name}`,
        owner: event.key,
        event: {
          topic: event.topic,
          version: event.version,
          id: event.id,
          key: event.key,
          payload: event.payload,
        },
        error: message,
      });
      deadLettered += 1;
    }
    await advance(consumer.name, event);
  }
  return { delivered, deadLettered, waiting: false };
}

// An event a consumer dead-lettered, handed to it once more, as an admin's
// send back: it throws when the consumer fails it again.
export async function redeliver(
  consumerName: string,
  eventId: number,
): Promise<void> {
  const consumer = CONSUMERS.find((each) => each.name === consumerName);
  if (!consumer) throw new Error(`No consumer named ${consumerName}.`);
  const [row] = await query(`select ${COLUMNS} from events where id = $1`, [
    eventId,
  ]);
  if (!row) throw new Error(`No event ${eventId}.`);
  await consumer.handle(domainEvent.parse(row));
}

// Each consumer's position, and how many of its events wait behind it.
export async function consumerPositions(): Promise<
  {
    consumer: string;
    position: number;
    behind: number;
    updatedAt: string | null;
  }[]
> {
  await io();
  return Promise.all(
    CONSUMERS.map(async (consumer) => {
      const [row] = await query(
        `select coalesce(o.id, 0)::int as position,
           to_char(o.updated_at at time zone 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt",
           (select count(*)::int from events e
            where e.topic = any($2::text[])
              and (e.xid, e.id) > (coalesce(o.xid, '0'::xid8), coalesce(o.id, 0)))
             as behind
         from (select 1) as one
         left join event_offsets o on o.consumer = $1`,
        [consumer.name, consumer.topics],
      );
      return {
        consumer: consumer.name,
        position: Number(row.position),
        behind: Number(row.behind),
        updatedAt: (row.updatedAt as string | null) ?? null,
      };
    }),
  );
}
