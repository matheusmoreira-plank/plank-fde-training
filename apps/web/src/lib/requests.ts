import { io } from "next/cache";
import { z } from "zod";
import { query, type Row } from "@/lib/db";
import {
  requestInput,
  workRequest,
  type CreateRequestResult,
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

export async function listRequests(): Promise<WorkRequest[]> {
  // The list changes between requests, so a page that reads it renders at
  // request time, inside a Suspense boundary.
  await io();
  const rows = await query(
    `select ${COLUMNS} from requests order by created_at desc, seq desc`,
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

  const [row] = await query(
    `update requests set status = $2 where id = $1 returning ${COLUMNS}`,
    [parsed.data.id, parsed.data.status],
  );
  return row && parseRow(row);
}
