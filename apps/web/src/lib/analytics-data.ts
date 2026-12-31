import type { Table } from "@/lib/sandbox";

// The analytics' dataset (Day 39): WorkBot's use by 2 tenants, made up but
// shaped like the real thing, and the same on every run. A hash of the
// person, the day and what is decided picks each value, never random(), so
// each row's draw is its own and the known answers stay known. People are
// ids, never names. 300 people join between September and mid-November
// 2026, and each is active on a day, and does what, by the hash, less often
// the longer since they joined.

export const TENANTS = ["fieldstone-supply", "harbor-dental"] as const;
export const KINDS = ["chat", "request", "document", "voice"] as const;
export type Kind = (typeof KINDS)[number];

export const PEOPLE = 300;
// The first 180 are Fieldstone's, the rest Harbor's.
const FIELDSTONE = 180;
export const FIRST_DAY = "2026-09-01";
export const LAST_DAY = "2026-12-27";
// The model's cost of one of each, from Day 34's assumptions: a chat turn
// $0.0008 and a document $0.0005 on the small model, a voice turn more,
// and a request filed on a form nothing.
export const COST: Record<Kind, number> = {
  chat: 0.0008,
  request: 0,
  document: 0.0005,
  voice: 0.002,
};

// FNV-1a over the key's text, 32 bits.
export function hash(key: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    value ^= key.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

const DAY = 86_400_000;
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

export function personId(index: number): string {
  return `person-${String(index + 1).padStart(3, "0")}`;
}

export type Dataset = { people: Table; activity: Table };

export function dataset(): Dataset {
  const first = dayOf(FIRST_DAY);
  const last = dayOf(LAST_DAY);
  const people: (string | number)[][] = [];
  const activity: (string | number)[][] = [];
  for (let index = 0; index < PEOPLE; index++) {
    const person = personId(index);
    const tenant = index < FIELDSTONE ? TENANTS[0] : TENANTS[1];
    // Joined in the first 77 days, from 1 September to 16 November.
    const joined = first + (hash(`${person}:joined`) % 77);
    people.push([person, tenant, isoOf(joined)]);
    for (let day = joined; day <= last; day++) {
      const weeks = Math.floor((day - joined) / 7);
      // Active on 55% of days in the first week, down 6 points a week, to
      // a floor of 12%.
      const rate = Math.max(12, 55 - weeks * 6);
      if (hash(`${person}:${day}:active`) % 100 >= rate) continue;
      const events = new Map<Kind, number>();
      const count = 1 + (hash(`${person}:${day}:count`) % 3);
      for (let event = 0; event < count; event++) {
        const draw = hash(`${person}:${day}:${event}:kind`) % 10;
        // Half chats, 2 in 10 requests, 2 in 10 documents, 1 in 10 voice.
        const kind: Kind =
          draw < 5
            ? "chat"
            : draw < 7
              ? "request"
              : draw < 9
                ? "document"
                : "voice";
        events.set(kind, (events.get(kind) ?? 0) + 1);
      }
      for (const [kind, n] of events) {
        activity.push([
          person,
          tenant,
          isoOf(day),
          kind,
          n,
          Math.round(n * COST[kind] * 1e6) / 1e6,
        ]);
      }
    }
  }
  return {
    people: {
      columns: [
        { name: "person", type: "VARCHAR", header: "Person" },
        { name: "tenant", type: "VARCHAR", header: "Tenant" },
        { name: "joined_on", type: "DATE", header: "Joined on" },
      ],
      rows: people,
    },
    activity: {
      columns: [
        { name: "person", type: "VARCHAR", header: "Person" },
        { name: "tenant", type: "VARCHAR", header: "Tenant" },
        { name: "day", type: "DATE", header: "Day" },
        { name: "kind", type: "VARCHAR", header: "Kind" },
        { name: "events", type: "DOUBLE", header: "Events" },
        { name: "dollars", type: "DOUBLE", header: "Dollars" },
      ],
      rows: activity,
    },
  };
}
