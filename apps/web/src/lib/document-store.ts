import { io } from "next/cache";
import { query } from "@/lib/db";
import {
  type DocumentKind,
  type StoredDocument,
  storedDocument,
} from "@/lib/document-model";

// The documents read into requests, each with its record and the fields to
// check.

const COLUMNS = `id, request_id as "requestId", type, name, data, confidence,
  review,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// The jsonb columns go in as JSON text cast to text before jsonb, as
// AGENTS.md says: postgres.js would encode a jsonb parameter a second time.
export async function saveDocument(input: {
  requestId: string;
  type: DocumentKind;
  name: string;
  data: object;
  confidence: Record<string, number>;
  review: readonly string[];
}): Promise<StoredDocument> {
  const [row] = await query(
    `insert into documents (request_id, type, name, data, confidence, review)
     values ($1, $2, $3, $4::text::jsonb, $5::text::jsonb, $6::text::jsonb)
     returning ${COLUMNS}`,
    [
      input.requestId,
      input.type,
      input.name,
      JSON.stringify(input.data),
      JSON.stringify(input.confidence),
      JSON.stringify(input.review),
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
