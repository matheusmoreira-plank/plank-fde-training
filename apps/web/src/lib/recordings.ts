import { io } from "next/cache";
import { query } from "@/lib/db";
import { recording, type Recording } from "@/lib/recording-model";
import type { Scene } from "@/lib/video";

// The recordings read on a request. Only the frame notes and the timeline
// are kept, so a later question is answered from them, without the video.

const COLUMNS = `id, request_id as "requestId", name, seconds, scenes, summary,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

function isId(id: string): boolean {
  return recording.shape.id.safeParse(id).success;
}

// The scenes go in as JSON text, cast to text before jsonb, as AGENTS.md
// says: postgres.js would encode a jsonb parameter a second time.
export async function saveRecording(input: {
  requestId: string;
  name: string;
  seconds: number;
  scenes: readonly Scene[];
  summary: string;
}): Promise<Recording> {
  const [row] = await query(
    `insert into recordings (request_id, name, seconds, scenes, summary)
     values ($1, $2, $3, $4::text::jsonb, $5)
     returning ${COLUMNS}`,
    [
      input.requestId,
      input.name,
      input.seconds,
      JSON.stringify(input.scenes),
      input.summary,
    ],
  );
  return recording.parse(row);
}

// A request's recordings, oldest first, as they were attached.
export async function listRecordings(requestId: string): Promise<Recording[]> {
  // A recording can be attached between requests, so the list is read at
  // request time, like the request itself.
  await io();
  if (!isId(requestId)) return [];
  const rows = await query(
    `select ${COLUMNS} from recordings where request_id = $1
     order by created_at, seq`,
    [requestId],
  );
  return rows.map((row) => recording.parse(row));
}

export async function getRecording(id: string): Promise<Recording | undefined> {
  if (!isId(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from recordings where id = $1`, [
    id,
  ]);
  return row && recording.parse(row);
}
