import { io } from "next/cache";
import { query } from "@/lib/db";
import type { Finding } from "@/lib/investigate";
import { report, type Report } from "@/lib/report-model";

// The research analyst's reports, saved on the request they answer, so
// whoever picks up the ticket finds the report there.

// The columns in the shape Report expects. Both drivers return the jsonb
// findings parsed.
const COLUMNS = `id, request_id as "requestId", report, findings, dollars,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// The findings go in as JSON text, cast to text before jsonb: postgres.js
// encodes a parameter it sees as jsonb itself, so the text would be stored
// as one JSON string, while PGlite takes it as written.
export async function saveReport(input: {
  requestId: string;
  report: string;
  findings: readonly Finding[];
  dollars: number;
}): Promise<Report> {
  const [row] = await query(
    `insert into reports (request_id, report, findings, dollars)
     values ($1, $2, $3::text::jsonb, $4)
     returning ${COLUMNS}`,
    [
      input.requestId,
      input.report,
      JSON.stringify(input.findings),
      input.dollars,
    ],
  );
  return report.parse(row);
}

// The newest report on a request, which a new run replaces on the page.
export async function latestReport(
  requestId: string,
): Promise<Report | undefined> {
  // A report can be written between requests, so it's read at request time,
  // like the request itself.
  await io();
  // An id that isn't a UUID would fail in the uuid column; it has no report.
  if (!report.shape.requestId.safeParse(requestId).success) return undefined;
  const [row] = await query(
    `select ${COLUMNS} from reports where request_id = $1
     order by created_at desc, seq desc limit 1`,
    [requestId],
  );
  return row && report.parse(row);
}
