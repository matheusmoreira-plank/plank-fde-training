import { z } from "zod";
import { query } from "@/lib/db";
import { type Retention, settings } from "@/lib/settings";

// Deletes what has outlived its window (Day 30), from the settings, which a
// customer's file may shorten: traces; the measurements, the cache's reads
// and the copy's lag log; a finished document's original bytes, whose
// extracted record stays on its request; a spreadsheet; a chat reply's
// copy, a day after it was written, long past any replay; and expired
// sessions. One
// statement, so a run counts what it removed, and a second removes nothing.
export async function applyRetention(
  windows: Retention = settings().retention,
): Promise<{
  traces: number;
  measurements: number;
  documentBytes: number;
  sheets: number;
  streamParts: number;
  sessions: number;
}> {
  const [row] = await query(
    `with old_traces as (
       delete from traces where time < now() - $1::int * interval '1 day'
       returning 1
     ), old_reads as (
       delete from cache_reads where read_at < now() - $2::int * interval '1 day'
       returning 1
     ), old_log as (
       delete from ticket_log where logged_at < now() - $2::int * interval '1 day'
       returning 1
     ), old_bytes as (
       update inbox set bytes = ''::bytea
       where status in ('stored', 'rejected', 'expired', 'failed')
         and updated_at < now() - $3::int * interval '1 day'
         and length(bytes) > 0
       returning 1
     ), old_sheets as (
       delete from sheets
       where created_at < now() - $4::int * interval '1 day'
       returning 1
     ), old_parts as (
       delete from stream_parts where created_at < now() - interval '1 day'
       returning 1
     ), old_sessions as (
       delete from sessions where expires_at < now() returning 1
     )
     select (select count(*) from old_traces)::int as traces,
       ((select count(*) from old_reads) + (select count(*) from old_log))::int
         as measurements,
       (select count(*) from old_bytes)::int as "documentBytes",
       (select count(*) from old_sheets)::int as sheets,
       (select count(*) from old_parts)::int as "streamParts",
       (select count(*) from old_sessions)::int as sessions`,
    [
      windows.traces,
      windows.measurements,
      windows.documentBytes,
      windows.sheets,
    ],
  );
  return z
    .object({
      traces: z.number().int(),
      measurements: z.number().int(),
      documentBytes: z.number().int(),
      sheets: z.number().int(),
      streamParts: z.number().int(),
      sessions: z.number().int(),
    })
    .parse(row);
}
