import { io } from "next/cache";
import { z } from "zod";
import { query } from "@/lib/db";
import {
  type DocumentKind,
  type Path,
  type StoredDocument,
  storedDocument,
} from "@/lib/document-model";
import {
  type RequestInput,
  requestInput,
  type WorkRequest,
  workRequest,
} from "@/lib/request-model";

// The documents read into requests, each with its record and the fields to
// check.

const COLUMNS = `id, request_id as "requestId", type, name, path, data,
  confidence, review,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// The jsonb columns go in as JSON text cast to text before jsonb, as
// AGENTS.md says: postgres.js would encode a jsonb parameter a second time.
export async function saveDocument(input: {
  requestId: string;
  type: DocumentKind;
  name: string;
  path?: Path | null;
  data: object;
  confidence: Record<string, number>;
  review: readonly string[];
}): Promise<StoredDocument> {
  const [row] = await query(
    `insert into documents (request_id, type, name, data, confidence, review,
       path)
     values ($1, $2, $3, $4::text::jsonb, $5::text::jsonb, $6::text::jsonb, $7)
     returning ${COLUMNS}`,
    [
      input.requestId,
      input.type,
      input.name,
      JSON.stringify(input.data),
      JSON.stringify(input.confidence),
      JSON.stringify(input.review),
      input.path ?? null,
    ],
  );
  return storedDocument.parse(row);
}

// A request's documents, oldest first.
export async function listDocuments(
  requestId: string,
): Promise<StoredDocument[]> {
  // A document can be filed between requests, so the list is read at
  // request time, like the request itself.
  await io();
  if (!storedDocument.shape.requestId.safeParse(requestId).success) return [];
  const rows = await query(
    `select ${COLUMNS} from documents where request_id = $1
     order by created_at, seq`,
    [requestId],
  );
  return rows.map((row) => storedDocument.parse(row));
}

export type FiledDocument =
  | { ok: true; request: WorkRequest; document: StoredDocument }
  | { ok: false; errors: Record<string, string[] | undefined> };

// Files a request and the document it was read from in one statement, so
// they're saved together or not at all: a document that fails to save
// leaves no request without its record, and nothing to file twice on a
// retry. The request is checked first, as createRequest checks it.
export async function fileDocument(
  fields: RequestInput,
  document: {
    type: DocumentKind;
    name: string;
    path?: Path | null;
    data: object;
    confidence: Record<string, number>;
    review: readonly string[];
  },
): Promise<FiledDocument> {
  const parsed = requestInput.safeParse(fields);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }
  const { title, details, team, priority } = parsed.data;
  const at = (column: string) =>
    `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  const [row] = await query(
    `with request as (
       insert into requests (title, details, team, priority)
       values ($1, $2, $3, $4)
       returning id, title, details, team, priority, status, created_at
     ), document as (
       insert into documents (request_id, type, name, data, confidence, review,
         path)
       select id, $5, $6, $7::text::jsonb, $8::text::jsonb, $9::text::jsonb,
         $10
       from request
       returning id, request_id, type, name, path, data, confidence, review,
         created_at
     )
     select
       json_build_object('id', r.id, 'title', r.title, 'details', r.details,
         'team', r.team, 'priority', r.priority, 'status', r.status,
         'createdAt', ${at("r.created_at")}) as request,
       json_build_object('id', d.id, 'requestId', d.request_id,
         'type', d.type, 'name', d.name, 'path', d.path, 'data', d.data,
         'confidence', d.confidence, 'review', d.review,
         'createdAt', ${at("d.created_at")}) as document
     from request r, document d`,
    [
      title,
      details,
      team,
      priority,
      document.type,
      document.name,
      JSON.stringify(document.data),
      JSON.stringify(document.confidence),
      JSON.stringify(document.review),
      document.path ?? null,
    ],
  );
  return {
    ok: true,
    request: workRequest.parse(row.request),
    document: storedDocument.parse(row.document),
  };
}
