import { io } from "next/cache";
import { z } from "zod";
import { query, type Row } from "@/lib/db";
import {
  PRIORITIES,
  requestInput,
  STATUSES,
  TEAMS,
  workRequest,
  type CreateRequestResult,
  type Priority,
  type Status,
  type Team,
  type WorkRequest,
} from "@/lib/request-model";

// The request queries. The model (schemas, constants, labels) lives in
// src/lib/request-model.ts, and every row read here is parsed through its
// WorkRequest schema.

// The columns in the shape WorkRequest expects, so rows need no mapping:
// created_at becomes "createdAt", as an ISO 8601 string in UTC.
const COLUMNS = `id, title, details, team, priority, status,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

function parseRow(row: Row): WorkRequest {
  return workRequest.parse(row);
}

function isRequestId(id: string): boolean {
  return workRequest.shape.id.safeParse(id).success;
}

export async function createRequest(
  input: unknown,
): Promise<CreateRequestResult> {
  const parsed = requestInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }

  const { title, details, team, priority } = parsed.data;
  const [row] = await query(
    `insert into requests (title, details, team, priority)
     values ($1, $2, $3, $4)
     returning ${COLUMNS}`,
    [title, details, team, priority],
  );
  return { ok: true, request: parseRow(row) };
}

// The newest requests first; with a limit, only that many, as an API
// that returned every row slowed with the table (Day 36's bench).
export async function listRequests({ limit }: { limit?: number } = {}): Promise<
  WorkRequest[]
> {
  // The list changes between requests, so a page that reads it renders at
  // request time, inside a Suspense boundary.
  await io();
  const rows = await query(
    `select ${COLUMNS} from requests order by created_at desc, seq desc${limit === undefined ? "" : " limit $1"}`,
    limit === undefined ? [] : [limit],
  );
  return rows.map(parseRow);
}

// An id that isn't a UUID can't name a request, so it's not found either,
// and it never reaches the uuid column, which would reject it.
export async function getRequest(id: string): Promise<WorkRequest | undefined> {
  // A request can be filed or changed between requests, so it's read at
  // request time, like the list.
  await io();
  if (!isRequestId(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from requests where id = $1`, [
    id,
  ]);
  return row && parseRow(row);
}

// The requests still open after this many days, the oldest first, for the
// reminders' check-ins (src/inngest/reminders.ts).
export async function openSince(days: number): Promise<WorkRequest[]> {
  const rows = await query(
    `select ${COLUMNS} from requests
     where status = 'open' and created_at <= now() - make_interval(days => $1)
     order by created_at, seq`,
    [days],
  );
  return rows.map(parseRow);
}

// Both values come from the client, so an id that isn't a UUID, an id no
// request has, or a status outside STATUSES returns undefined and changes
// nothing.
export async function updateRequestStatus(
  id: string,
  status: string,
): Promise<WorkRequest | undefined> {
  const parsed = workRequest
    .pick({ id: true, status: true })
    .safeParse({ id, status });
  if (!parsed.success) return undefined;

  // Each change a version later than the last, even within the clock's
  // tick, so a sync that read the request before it can't write over it;
  // the status it has already is no change, and keeps its version.
  const [row] = await query(
    `update requests
     set status = $2,
       updated_at = case when status = $2 then updated_at
         else greatest(now(), updated_at + interval '1 microsecond') end
     where id = $1
     returning ${COLUMNS}`,
    [parsed.data.id, parsed.data.status],
  );
  return row && parseRow(row);
}

export type RequestSummary = {
  total: number;
  byStatus: Record<Status, number>;
  byTeam: Record<Team, number>;
  byPriority: Record<Priority, number>;
  // The 10 latest requests, newest first.
  latest: WorkRequest[];
};

// One row per status, per team, per priority, and one for all requests.
// grouping() has a bit for each column the row is not grouped by, in the
// order status, team, priority, so it tells the rows apart.
const summaryRow = z.object({
  level: z.union([z.literal(3), z.literal(5), z.literal(6), z.literal(7)]),
  status: z.enum(STATUSES).nullable(),
  team: z.enum(TEAMS).nullable(),
  priority: z.enum(PRIORITIES).nullable(),
  count: z.number().int(),
});

function zeros<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

// The numbers a generated page shows: the counts, from one grouped query, and
// the latest requests. Every status, team and priority appears, at 0 when no
// request has it.
export async function requestSummary(): Promise<RequestSummary> {
  const [groups, latest] = await Promise.all([
    query(
      `select grouping(status, team, priority)::int as level,
         status, team, priority, count(*)::int as count
       from requests
       group by grouping sets ((status), (team), (priority), ())`,
    ),
    query(
      `select ${COLUMNS} from requests
       order by created_at desc, seq desc limit 10`,
    ),
  ]);

  const summary: RequestSummary = {
    total: 0,
    byStatus: zeros(STATUSES),
    byTeam: zeros(TEAMS),
    byPriority: zeros(PRIORITIES),
    latest: latest.map(parseRow),
  };
  for (const row of groups.map((group) => summaryRow.parse(group))) {
    if (row.level === 3 && row.status) summary.byStatus[row.status] = row.count;
    if (row.level === 5 && row.team) summary.byTeam[row.team] = row.count;
    if (row.level === 6 && row.priority) {
      summary.byPriority[row.priority] = row.count;
    }
    if (row.level === 7) summary.total = row.count;
  }
  return summary;
}
