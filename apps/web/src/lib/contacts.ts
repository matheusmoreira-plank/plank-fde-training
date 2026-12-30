import { z } from "zod";
import { contact, type Contact } from "@/lib/contact-model";
import { query } from "@/lib/db";
import { applyRules, extensionOf } from "@/lib/rules";
import { IN_SOURCES, sourcesParam, wordsOf } from "@/lib/tickets";
import {
  fromDocument,
  fromLogin,
  idOf,
  peopleOf,
  type UnifiedContact,
} from "@/lib/unified";

// The people and companies WorkBot can reach, in one shape: the senders of
// the documents filed as requests, and the people on the issues in the copy
// (src/lib/unified.ts).

// How many fields a source's record holds: a bare login none.
function fieldsIn(raw: unknown): number {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.keys(raw).length
    : 0;
}

// A GitHub person's record from the sighting that holds more of it, as a
// delivered user object, with its id and profile, over a listed login; a
// document's sender keeps its first document's record.
function richer(kept: UnifiedContact, sighting: UnifiedContact): unknown {
  return kept.source.startsWith("github:") &&
    fieldsIn(sighting.raw) > fieldsIn(kept.raw)
    ? sighting.raw
    : kept.raw;
}

// Contacts under one id merged, the first sighting first, each later one
// filling only what the first lacks, a blank name too, and a richer
// record, as the upsert does with a stored row.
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
            name: kept.name.trim() ? kept.name : sighting.name,
            email: kept.email ?? sighting.email,
            phone: kept.phone ?? sighting.phone,
            company: kept.company ?? sighting.company,
            raw: richer(kept, sighting),
          }
        : sighting,
    );
  }
  return [...byId.values()];
}

// The fields a record holds, in SQL, a bare login none, and whether the
// incoming GitHub person's record holds more than the stored one, as
// richer() reads it.
const FIELDS = (raw: string) =>
  `case when jsonb_typeof(${raw}) = 'object'
     then (select count(*) from jsonb_object_keys(${raw})) else 0 end`;
const RICHER = `(contacts.source like 'github:%'
  and ${FIELDS("excluded.raw")} > ${FIELDS("contacts.raw")})`;

// Whether a row's field holds the value a rule gave it, by its audit.
const RULED = (row: string, field: string) => `exists (
  select 1 from jsonb_array_elements(${row}.applied) change
  where change ->> 'field' = '${field}' and change ->> 'to' = ${row}.${field})`;

// Whether a stored row takes the incoming phone: when it has none, or when
// it holds the very phone a rule rewrote, as a row stored before the
// rules, or one older code wrote, holds the phone as its document wrote it.
const PHONE_TAKEN = `(contacts.phone is null or exists (
  select 1 from jsonb_array_elements(excluded.applied) change
  where change ->> 'field' = 'phone' and change ->> 'from' = contacts.phone))`;

// Whether it takes the incoming company: when it has none, or when the
// rules derived its own from a domain and the incoming one names one, as a
// later invoice names its vendor.
const COMPANY_TAKEN = `(contacts.company is null or (excluded.company is not null
  and ${RULED("contacts", "company")} and not ${RULED("excluded", "company")}))`;

// Whether the stored row takes the named field from the incoming one.
const TAKEN = (field: string) => `case ${field}
  when 'name' then btrim(contacts.name) = ''
  when 'email' then contacts.email is null
  when 'phone' then ${PHONE_TAKEN}
  when 'company' then ${COMPANY_TAKEN}
  else false end`;

// The row's audit: each incoming change for a field the row takes, and its
// own for each field it keeps, so a change stays only beside the value it
// made.
const APPLIED = `(select coalesce(jsonb_agg(entry), '[]'::jsonb) from (
    select taken as entry from jsonb_array_elements(excluded.applied) taken
    where ${TAKEN("taken ->> 'field'")}
    union all
    select kept from jsonb_array_elements(contacts.applied) kept
    where not ${TAKEN("kept ->> 'field'")}
  ) audit)`;

// Writes contacts, a new one whole, and a sighting of a stored one only to
// fill the fields its row lacks, a blank name among them, as a letter
// with no writer but an email field gives, keeping the rest. The contact
// rules run on each first (src/lib/rules.ts), so a phone is in E.164 and a
// contact without a company takes its email's domain, each change kept in
// applied. Gives the count it wrote.
export async function upsertContacts(
  contacts: readonly UnifiedContact[],
): Promise<number> {
  if (contacts.length === 0) return 0;
  const rows = merged(contacts).map((given) => {
    const { record: entry, changes } = applyRules("contact", given);
    return {
      id: idOf(entry),
      source: entry.source,
      key: entry.key,
      name: entry.name,
      email: entry.email,
      phone: entry.phone,
      company: entry.company,
      raw: entry.raw,
      applied: changes,
    };
  });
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
         name = case when btrim(contacts.name) = '' then excluded.name
           else contacts.name end,
         email = coalesce(contacts.email, excluded.email),
         phone = case when ${PHONE_TAKEN}
           then coalesce(excluded.phone, contacts.phone)
           else contacts.phone end,
         company = case when ${COMPANY_TAKEN}
           then coalesce(excluded.company, contacts.company)
           else contacts.company end,
         raw = case when ${RICHER} then excluded.raw else contacts.raw end,
         applied = ${APPLIED},
         updated_at = now()
       where (btrim(contacts.name) = '' and btrim(excluded.name) <> '')
         or (contacts.email is null and excluded.email is not null)
         or (contacts.phone is null and excluded.phone is not null)
         or (contacts.phone is distinct from excluded.phone
           and ${PHONE_TAKEN})
         -- A named company in place of a derived one, the same words too,
         -- as the audit no longer holds it derived.
         or (excluded.company is not null and ${COMPANY_TAKEN})
         or ${RICHER}
       returning id
     )
     select count(*)::int as changed from changed`,
    [JSON.stringify(rows)],
  );
  return z.object({ changed: z.number().int() }).parse(row).changed;
}

// How many rows a batch of the mapping reads, so the mapping holds a
// batch at a time, however many documents and issues there are.
const BATCH = 500;

const documentRow = z.object({
  id: z.string(),
  seq: z.coerce.number().int(),
  type: z.enum(["invoice", "email", "letter", "job"]),
  data: z.record(z.string(), z.unknown()),
});

// Each filed document's sender, mapped whole on each run, a batch at a
// time. These are WorkBot's own rows, so they map whatever the ticketing
// system does. A document whose record doesn't parse names no one, and is
// passed over. Gives the count it wrote.
export async function mapSenders(
  options: { batch?: number } = {},
): Promise<number> {
  const batch = options.batch ?? BATCH;
  let written = 0;
  // Oldest first, as the first sighting of a sender keeps its name and
  // fields, and a later one only fills what it lacks.
  for (let after = 0; ;) {
    const rows = await query(
      `select id, seq, type, data from documents where seq > $1
       order by seq limit $2`,
      [after, batch],
    );
    // The cursor moves past every row, and a row whose record doesn't
    // parse, its kind or its data, as a string stored as jsonb, is passed
    // over, so one such row never stops the mapping.
    const senders = rows.flatMap((row) => {
      after = z.object({ seq: z.coerce.number().int() }).parse(row).seq;
      try {
        const sender = fromDocument(documentRow.parse(row));
        return sender ? [sender] : [];
      } catch {
        return [];
      }
    });
    written += await upsertContacts(senders);
    if (rows.length < batch) return written;
  }
}

// Each person on an issue in the copy, its author and its assignees, read
// without the rest of the issue, mapped whole on each run, a batch at a
// time, after a pull. The row's assignee is read too, for a row Day 27
// stored with no record, which an issue GitHub no longer lists keeps; on
// a row with its record, it is the record's first assignee again, which
// the record gives already. Gives the count it wrote.
export async function mapPeople(
  options: { batch?: number } = {},
): Promise<number> {
  const batch = options.batch ?? BATCH;
  let written = 0;
  for (let after = ""; ;) {
    const rows = await query(
      `select id, source, raw->'user' as "user", raw->'assignees' as assignees,
         assignee
       from tickets where source like 'github:%' and id > $1
       order by id limit $2`,
      [after, batch],
    );
    const people = rows.flatMap((row) => {
      const { id, source, user, assignees, assignee } = z
        .object({
          id: z.string(),
          source: z.string(),
          user: z.unknown(),
          assignees: z.unknown(),
          assignee: z.string().nullable(),
        })
        .parse(row);
      after = id;
      const people = peopleOf({ user, assignees });
      // The column's assignee only when the record doesn't hold them, so
      // the record GitHub sent stays theirs.
      const held = people.some(
        (person) => person.login.toLowerCase() === assignee?.toLowerCase(),
      );
      return [
        ...people.map((person) => fromLogin(source, person.login, person.raw)),
        ...(assignee && !held ? [fromLogin(source, assignee)] : []),
      ];
    });
    written += await upsertContacts(people);
    if (rows.length < batch) return written;
  }
}

// Every contact WorkBot can find: the senders, then the people.
export async function mapContacts(
  options: { batch?: number } = {},
): Promise<number> {
  return (await mapSenders(options)) + (await mapPeople(options));
}

const COLUMNS = `id, source, key, name, email, phone, company, applied,
  to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "updatedAt"`;

// A contact's phone without a trailing extension, or a trunk 0 in brackets
// right after a country's code, and its digits, as e164 reads them.
// A stored phone with a document's hyphens, as a non-breaking or an en
// dash, and its spaces, as a non-breaking or a thin one, read as plain
// ones, as JavaScript reads them, since Postgres's \s may not take them.
const PLAIN = `translate(coalesce(phone, ''),
  '\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u00a0\u2002\u2003\u2007\u2009\u200a\u202f',
  '-------       ')`;

const CLEAN = `regexp_replace(
    regexp_replace(${PLAIN},
      '^(\\s*\\(?\\s*(\\+|00)\\s*\\(?\\s*[0-9]{1,3}\\s*\\)?)[\\s.-]*\\(\\s*0\\s*\\)', '\\1'),
    '\\s*,?\\s*\\(?\\s*(ext\\.?|extension|x|#)\\s*[:.]?\\s*[0-9]{1,6}\\s*\\)?\\s*$', '',
    'i')`;
const DIGITS = `regexp_replace(${CLEAN}, '[^0-9]', '', 'g')`;

// A stored phone's extension, as extensionOf reads one, or none.
const EXTENSION = `substring(${PLAIN}
  from '(?i),?\\s*\\(?\\s*(?:ext\\.?|extension|x|#)\\s*[:.]?\\s*([0-9]{1,6})\\s*\\)?\\s*$')`;

// Those digits with their country's code, as e164 gives it: one written
// after a + or 00 keeps it, a North American one takes its 1, with or
// without it, and any other names no country, so has none to
// compare, as 45 20 12 34 56 is no Danish +45 number. So a phone stored
// before the phone rule, as (415) 555-0132, compares with one in E.164,
// and (656) 234-5678 is North America's, not Singapore's +65 6234 5678. A
// phone e164 gives no form, with other text or a plus past its start, has
// none either: such a phone is matched as typed.
const PHONE_DIGITS = `case
    when ${CLEAN} ~ '[^0-9\\s().+-]'
      or regexp_replace(${CLEAN}, '^\\s*\\(?\\s*\\+', '') ~ '\\+' then null
    when coalesce(phone, '') ~ '^\\s*\\(?\\s*00' then regexp_replace(${DIGITS}, '^00', '')
    when coalesce(phone, '') ~ '^\\s*\\(?\\s*\\+' then ${DIGITS}
    when ${DIGITS} ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then '1' || ${DIGITS}
    when ${DIGITS} ~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then ${DIGITS}
    else null end`;

// A phone as typed, as a pattern of its own: any run of spaces in it as any
// other, standing whole, with no digit on either side, nor beyond a
// phone's separators, so it isn't part of a longer number, as 20 7946 0958
// of 0 20 7946 0958.
const asTyped = (text: string) =>
  `(^|[^0-9\\s().-])[\\s().-]*${text
    .replace(/[\\^$.|?*+()[\]{}]/g, "\\$&")
    .replace(/ +/g, "\\s+")}[\\s().-]*([^0-9\\s().-]|$)`;

// The contacts whose name, email, phone or company holds every word, and
// whose phone is each phone given, in E.164, by name: an exact search, as
// find_ticket's is, of the given sources, or of every source given none. A
// phone matches by its digits with its country's code (PHONE_DIGITS), so
// one stored before the phone rule is found, and no other phone holding
// the same digits in another order, or another country's.
export async function findContacts(
  words: string,
  options: {
    sources?: readonly string[];
    limit?: number;
    // Each phone in E.164, as it was typed, and the span it was read from.
    phones?: readonly { phone: string; typed: string; span?: string }[];
  } = {},
): Promise<Contact[]> {
  const { patterns, holdsAll } = wordsOf(words, [
    "name",
    "coalesce(email, '')",
    "coalesce(phone, '')",
    "coalesce(company, '')",
  ]);
  const phones = options.phones ?? [];
  if (patterns.length === 0 && phones.length === 0) return [];
  const params: unknown[] = [...patterns];
  const conditions = patterns.length > 0 ? [holdsAll] : [];
  for (const { phone, typed, span } of phones) {
    params.push(
      phone.replace(/\D/g, ""),
      asTyped(typed),
      typed,
      extensionOf(typed),
      asTyped(span ?? typed),
    );
    const n = params.length;
    // By its digits, or as typed, only for a phone stored in a form e164
    // gives none, as 415-555-0132 option 4: one with a form is that phone.
    // A contact named as it was typed, as a login of digits, is found too,
    // and one whose phone with no form is the whole span the phone was read
    // from, as 44 20 7946 0958 stored with no +, of which 20 7946 0958 reads
    // as North America's. An extension typed rules out a phone stored with another;
    // one stored with none is the switchboard's.
    conditions.push(
      `((${PHONE_DIGITS} = $${n - 4}
          or (${PHONE_DIGITS} is null
            and (${PLAIN} ~* $${n - 3} or ${PLAIN} ~* $${n}))
          or lower(name) = lower($${n - 2}))
        and ($${n - 1}::text is null or ${EXTENSION} is null
          or ${EXTENSION} = $${n - 1}))`,
    );
  }
  const rows = await query(
    `select ${COLUMNS} from contacts
     where ${conditions.join(" and ")} and ${IN_SOURCES(params.length + 1)}
     order by lower(name), id limit $${params.length + 2}`,
    [...params, sourcesParam(options.sources), options.limit ?? 10],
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
