import { z } from "zod";
import { contact, type Contact } from "@/lib/contact-model";
import { query } from "@/lib/db";
import { wordsOf } from "@/lib/tickets";
import {
  fromDocument,
  fromLogin,
  githubIssue,
  idOf,
  type UnifiedContact,
} from "@/lib/unified";

// The people and companies WorkBot can reach, in one shape: the senders of
// the documents filed as requests, and the people on the issues in the copy
// (src/lib/unified.ts).

// Contacts under one id merged, the first sighting first, each later one
// filling only what the first lacks, as the upsert does with a stored row.
function merged(contacts: readonly UnifiedContact[]): UnifiedContact[] {
  const byId = new Map<string, UnifiedContact>();
  for (const sighting of contacts) {
    const id = idOf(sighting);
    const kept = byId.get(id);
    byId.set(
      id,
      kept
        ? {
            ...kept,
            email: kept.email ?? sighting.email,
            phone: kept.phone ?? sighting.phone,
            company: kept.company ?? sighting.company,
          }
        : sighting,
    );
  }
  return [...byId.values()];
}

// Writes contacts, a new one whole, and a sighting of a stored one only to
// fill the fields its row lacks, keeping the rest. Gives the count it
// wrote.
export async function upsertContacts(
  contacts: readonly UnifiedContact[],
): Promise<number> {
  if (contacts.length === 0) return 0;
  const rows = merged(contacts).map((entry) => ({
    id: idOf(entry),
    source: entry.source,
    key: entry.key,
    name: entry.name,
    email: entry.email,
    phone: entry.phone,
    company: entry.company,
    raw: entry.raw,
    applied: [],
  }));
  const [row] = await query(
    `with incoming as (
       select * from jsonb_to_recordset($1::text::jsonb) as t(id text,
         source text, key text, name text, email text, phone text,
         company text, raw jsonb, applied jsonb)
     ),
     changed as (
       insert into contacts (id, source, key, name, email, phone, company,
         raw, applied, updated_at)
       select id, source, key, name, email, phone, company, raw, applied,
         now()
       from incoming
       on conflict (id) do update set
         email = coalesce(contacts.email, excluded.email),
         phone = coalesce(contacts.phone, excluded.phone),
         company = coalesce(contacts.company, excluded.company),
         updated_at = now()
       where (contacts.email is null and excluded.email is not null)
         or (contacts.phone is null and excluded.phone is not null)
         or (contacts.company is null and excluded.company is not null)
       returning id
     )
     select count(*)::int as changed from changed`,
    [JSON.stringify(rows)],
  );
  return z.object({ changed: z.number().int() }).parse(row).changed;
}

// Every contact WorkBot can find, mapped whole on each run: each filed
// document's sender, and each person on an issue in the copy, its author
// and its assignees. A document whose record doesn't parse names no one,
// and is passed over. Gives the count it wrote.
export async function mapContacts(): Promise<number> {
  // Oldest first, as the first sighting of a sender keeps its name and
  // fields, and a later one only fills what it lacks.
  const documents = await query(
    `select id, type, data from documents order by created_at, seq`,
  );
  const senders = documents.flatMap((row) => {
    try {
      const sender = fromDocument(
        z
          .object({
            id: z.string(),
            type: z.enum(["invoice", "email", "letter", "job"]),
            data: z.record(z.string(), z.unknown()),
          })
          .parse(row),
      );
      return sender ? [sender] : [];
    } catch {
      return [];
    }
  });
  const issues = await query(
    `select source, raw from tickets where source like 'github:%'
     order by updated_at, id`,
  );
  const people = issues.flatMap((row) => {
    const { source, raw } = z
      .object({ source: z.string(), raw: z.unknown() })
      .parse(row);
    const issue = githubIssue.safeParse(raw);
    if (!issue.success) return [];
    const logins = [issue.data.user, ...issue.data.assignees].filter(
      (login): login is string => typeof login === "string" && login !== "",
    );
    return logins.map((login) => fromLogin(source, login));
  });
  return upsertContacts([...senders, ...people]);
}

const COLUMNS = `id, source, key, name, email, phone, company, applied,
  to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "updatedAt"`;

// The contacts whose name, email, phone or company holds every word, by
// name: an exact search, as find_ticket's is.
export async function findContacts(
  words: string,
  options: { limit?: number } = {},
): Promise<Contact[]> {
  const { patterns, holdsAll } = wordsOf(words, [
    "name",
    "coalesce(email, '')",
    "coalesce(phone, '')",
    "coalesce(company, '')",
  ]);
  if (patterns.length === 0) return [];
  const rows = await query(
    `select ${COLUMNS} from contacts where ${holdsAll}
     order by lower(name), id limit $${patterns.length + 1}`,
    [...patterns, options.limit ?? 10],
  );
  return rows.map((row) => contact.parse(row));
}

// Every contact, by name.
export async function listContacts(
  options: { limit?: number } = {},
): Promise<Contact[]> {
  const rows = await query(
    `select ${COLUMNS} from contacts order by lower(name), id limit $1`,
    [options.limit ?? 200],
  );
  return rows.map((row) => contact.parse(row));
}
