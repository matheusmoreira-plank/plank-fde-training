import { z } from "zod";
import type { Repository } from "@/lib/github";
import type { StoredDocument } from "@/lib/document-model";
import type { WorkRequest } from "@/lib/request-model";

// One shape per concept, whatever its source: a ticket and a contact, each
// mapped in code from every source that has one, with the source's own
// record kept whole in raw. Tools and rules are written once for the shape;
// a field only one source has stays in raw until a second source needs it,
// and then joins the shape. This module maps; tickets.ts and contacts.ts
// store.

// A source is where a record came from, and its key names the record there:
// github:owner/repo with an issue's number or a person's login, workbot
// with a request's id or a document sender's email.
export const WORKBOT = "workbot";

export type UnifiedTicket = {
  source: string;
  key: string;
  title: string;
  body: string;
  state: "open" | "closed";
  assignee: string | null;
  labels: string[];
  // The team that owns it: a request's own, or null until a rule routes it.
  team: string | null;
  // Where a person opens it: an issue's page, or a request's, in full, as a
  // search's answer is read outside WorkBot's pages.
  link: string;
  updatedAt: string;
  raw: unknown;
};

export type UnifiedContact = {
  source: string;
  key: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  raw: unknown;
};

// A repository's name as WorkBot keeps it: GitHub reads owner and name in
// any case, so one repository configured as Fieldstone/Tickets and then as
// fieldstone/tickets keeps one copy, under one source and one lease.
function nameOf({ owner, repo }: Repository): string {
  return `${owner}/${repo}`.toLowerCase();
}

export function sourceOf(repository: Repository): string {
  return `github:${nameOf(repository)}`;
}

// The issues carry no link when listed, so it is built from the repository
// and number, the same for an issue listed and one delivered.
export function linkOf({ owner, repo }: Repository, number: number): string {
  return `https://github.com/${owner}/${repo}/issues/${number}`;
}

// A record's id: its source and its key, so records of 2 sources never
// share one, as a login and a sender's email never merge.
export function idOf({ source, key }: { source: string; key: string }) {
  return `${source}#${key}`;
}

// A GitHub issue as its MCP server lists it and as a webhook delivers it.
// The list gives label and assignee names, an upper-case state and no link,
// and leaves an empty list out; a delivery gives objects, a lower-case
// state, [] and html_url. Both parse to the same values.
const name = z.union([
  z.string(),
  z.object({ name: z.string() }).transform(({ name }) => name),
]);
const login = z.union([
  z.string(),
  z.object({ login: z.string() }).transform(({ login }) => login),
]);
export const githubIssue = z.looseObject({
  // Up to what the copy's number column, a Postgres integer, holds.
  number: z.number().int().positive().max(2_147_483_647),
  title: z.string(),
  body: z
    .string()
    .nullish()
    .transform((body) => body ?? ""),
  state: z
    .string()
    .transform((state) => state.toLowerCase())
    .pipe(z.enum(["open", "closed"])),
  assignees: z
    .array(login)
    .nullish()
    .transform((assignees) => assignees ?? []),
  labels: z
    .array(name)
    .nullish()
    .transform((labels) => labels ?? []),
  user: login.nullish(),
  created_at: z.iso.datetime().optional(),
  updated_at: z.iso.datetime(),
});
export type GithubIssue = z.infer<typeof githubIssue>;

// The issue in an answer of GitHub's issue_read, which its remote server
// gives bare on WorkBot's connection and wrapped as { issue } on the one
// Claude Code's sessions reach (both checked on 29 Dec).
export function issueOf(answer: unknown): unknown {
  return answer && typeof answer === "object" && "issue" in answer
    ? answer.issue
    : answer;
}

// An issue as a ticket. raw is the record as the source sent it, before
// any parse.
export function fromIssue(
  repository: Repository,
  issue: GithubIssue,
  raw: unknown,
): UnifiedTicket {
  return {
    source: sourceOf(repository),
    key: String(issue.number),
    title: issue.title,
    body: issue.body,
    state: issue.state,
    assignee: issue.assignees[0] ?? null,
    labels: issue.labels,
    team: null,
    link: linkOf(repository, issue.number),
    updatedAt: issue.updated_at,
    raw,
  };
}

// A request WorkBot filed as a ticket. Its team is set already, so no rule
// routes it. Its version is when it last changed, its updated_at, or when
// it was filed.
export function fromRequest(
  request: WorkRequest,
  appUrl: string,
  version: string = request.createdAt,
): UnifiedTicket {
  return {
    source: WORKBOT,
    key: request.id,
    title: request.title,
    body: request.details,
    state: request.status === "done" ? "closed" : "open",
    assignee: null,
    labels: [request.priority],
    team: request.team,
    link: `${appUrl}/requests/${request.id}`,
    updatedAt: version,
    raw: request,
  };
}

// A person on an issue, its author or an assignee, as a contact: GitHub
// reads a login in any case, so the key is lower-cased, and the name keeps
// it as written.
export function fromLogin(
  source: string,
  person: string,
  raw: unknown = { login: person },
): UnifiedContact {
  return {
    source,
    key: person.toLowerCase(),
    name: person,
    email: null,
    phone: null,
    company: null,
    raw,
  };
}

// The logins of an issue's assignees, lower-cased and sorted, whichever
// form its record gives them in, for the copy's version check, which
// compares them as the shape keeps only the first; none for a record
// without them, as a request's.
export function assigneesIn(raw: unknown): string[] {
  const issue = z
    .looseObject({ assignees: z.array(z.unknown()).nullish() })
    .safeParse(raw);
  if (!issue.success) return [];
  return (issue.data.assignees ?? [])
    .flatMap((person) => {
      const read = login.safeParse(person);
      return read.success ? [read.data.toLowerCase()] : [];
    })
    .sort();
}

// The login of an issue's author, lower-cased, whichever form its record
// gives it in, for the copy's version check, as a renamed author changes no
// time; none for a record without one, as a request's.
export function authorIn(raw: unknown): string | null {
  const issue = z.looseObject({ user: z.unknown() }).safeParse(raw);
  const read = issue.success ? login.safeParse(issue.data.user) : undefined;
  return read?.success && read.data ? read.data.toLowerCase() : null;
}

// The people on an issue, its author and its assignees, each with its login
// and its record as the source sent it: a login alone when listed, a user
// object, with its id and profile, when delivered.
export function peopleOf(raw: unknown): { login: string; raw: unknown }[] {
  const issue = z
    .looseObject({
      user: z.unknown().optional(),
      assignees: z.array(z.unknown()).nullish(),
    })
    .safeParse(raw);
  if (!issue.success) return [];
  return [issue.data.user, ...(issue.data.assignees ?? [])].flatMap(
    (person) => {
      const read = login.safeParse(person);
      return read.success && read.data !== ""
        ? [{ login: read.data, raw: person }]
        : [];
    },
  );
}

// An address's characters before the @: every one an address may hold
// unquoted, letters of any script among them.
const ATOM = "\\p{L}\\p{M}\\p{N}_!#$%&*+/=?^`{|}~\\-";
const DOMAIN = "[\\p{L}\\p{M}\\p{N}\\-]+(?:\\.[\\p{L}\\p{M}\\p{N}\\-]+)+";
// An address between marks that bound it, angle brackets or a pair of
// quotes, read whole, a dot or an apostrophe at either end too.
const BOUNDED = `[${ATOM}.']+@${DOMAIN}`;

// The address in "Ana Costa <ana@example.com>", "(ana@example.com)",
// 'ana@example.com' or bare: the match takes the marks around it, so the
// name before it is read without them, and the address leaves them out,
// so a sender is one key however a document wrote the address. One in
// angle brackets is the mailbox, taken before any other, as one in a
// display name, as in "sales@old.example" <billing@new.example>. Else the
// first address in the text: a pair of quotes around it is no part of it,
// but an apostrophe at its start with none after it is, as in
// 'sales@example.com, the mailbox <'sales@example.com> names. A bare one
// starts at the text's start, after a space or after a mark that opens
// one, so neither sales&support@, joséana@ nor 📦sales@ is read as the
// end of itself, and has a dot only within it, and an apostrophe
// anywhere, as in sales'@example.com. It ends where a domain can't go on,
// so ana@x.example_extra is no address, and a sentence's full stop is no
// part of one.
const ANGLED = new RegExp(`<\\s*(?<angled>${BOUNDED})\\s*>`, "u");
const ADDRESS = new RegExp(
  `(?<quote>["'])(?<quoted>${BOUNDED})\\k<quote>` +
    `|[<([]?(?<=^|[\\s<(\\[{,;:"])(?<bare>[${ATOM}'](?:[${ATOM}.']*[${ATOM}'])?@${DOMAIN})(?![\\p{L}\\p{M}\\p{N}_\\-@]|\\.[\\p{L}\\p{M}\\p{N}_\\-])[>)\\]]?`,
  "u",
);
// A mailbox in angle brackets, whether or not it reads as an address.
const MARKED = /<[^<>]*@[^<>]*>/u;
// An address group: a name and a colon before any address, and a
// semicolon that ends it, so "Attn: Ana Costa" isn't one.
const GROUP = /^[^@<>]*:[\s\S]*;\s*$/u;
// An address that fills what encloses it by itself, as in
// Ana Costa (ana@example.com), unlike one among other words, as in
// (formerly ana@old.example).
const WHOLE = new RegExp(`^\\s*(${BOUNDED})\\s*$`, "u");

// A part of a text blanked to its length, so every index after it stays.
const blank = (part: string) => " ".repeat(part.length);
const QUOTED_PART = /"(?:[^"\\]|\\.)*"/g;
// A MIME encoded word, as in =?UTF-8?Q?Ana_Costa?=, which this doesn't
// decode, so an address in one, a known limit, reads as none.
const ENCODED_WORD = /=\?[^?\s]+\?[bq]\?[^?\s]*\?=/giu;
const COMMENT = /\((?:[^()\\]|\\.)*\)/g;

// The text with its encoded words, quoted parts and comments in
// parentheses blanked, each read past an escaped character within it, a
// comment within a comment too, and the parts blanked at the top, each a
// quoted part or a comment no other part holds, in the order the text has
// them.
function outsideNames(text: string): {
  rest: string;
  parts: { start: number; end: number }[];
} {
  const blanked: { start: number; end: number }[] = [];
  const record = (part: string, start: number) => {
    blanked.push({ start, end: start + part.length });
    return blank(part);
  };
  let rest = text.replace(ENCODED_WORD, blank).replace(QUOTED_PART, record);
  for (let before = ""; before !== rest;) {
    before = rest;
    rest = rest.replace(COMMENT, record);
  }
  const parts = blanked
    .filter(
      (part) =>
        !blanked.some(
          (other) =>
            other !== part &&
            other.start <= part.start &&
            part.end <= other.end,
        ),
    )
    .sort((a, b) => a.start - b.start);
  return { rest, parts };
}

// The address in a text, with where its match starts and ends. A mailbox
// in angle brackets that doesn't read as an address leaves the text with
// none, rather than another address in it, as in its display name. The
// mailbox is looked for outside a quoted display name and a comment, which
// can hold one of their own, as in "Sales <sales@old.example>"
// <billing@new.example> or Ana (formerly <ana@old.example>)
// <ana@new.example>, and so is a bare one, as in (formerly
// old@example.com) new@example.com. Last, an address that fills a quoted
// part or a comment at the top by itself is read, and one among a
// comment's words, quoted or not, isn't.
//
// A known limit: this reads the forms documents write a sender in, not
// all of RFC 5322. A quoted local part ("sales team"@example.com), an
// encoded word, an address group or an IP-literal domain reads as no
// address, so its sender is keyed by its document, and 2 of its documents
// make 2 contacts.
function addressIn(
  text: string,
): { address: string; start: number; end: number } | undefined {
  const { rest, parts } = outsideNames(text);
  // An address group, as in Billing: ana@example.com, bob@example.com;,
  // names no one sender.
  if (GROUP.test(rest)) return undefined;
  const angled = ANGLED.exec(rest);
  if (!angled && MARKED.test(rest)) return undefined;
  const match = angled ?? ADDRESS.exec(rest);
  if (match) {
    const groups = match.groups ?? {};
    const address = groups.angled ?? groups.quoted ?? groups.bare;
    return address
      ? { address, start: match.index, end: match.index + match[0].length }
      : undefined;
  }
  for (const part of parts) {
    // A quoted part before an @ is a quoted local part, not a name.
    if (text[part.end] === "@") continue;
    const whole = WHOLE.exec(text.slice(part.start + 1, part.end - 1));
    if (whole?.[1]) return { address: whole[1], ...part };
  }
  return undefined;
}

// An address longer than 254 characters, the most one can have, isn't one:
// read from a document's free text, it would fail a contact's key.
export function emailIn(text: string): string | null {
  const address = addressIn(text)?.address.toLowerCase();
  return address && address.length <= 254 ? address : null;
}

// The name before an address, as in "Ana Costa <ana@example.com>", or the
// text itself when it has none: the quotes around a name go, and one
// within it, as in O'Brien, stays. A bare address names no one, so its
// name is empty, for a later sighting to fill, and find_contact shows the
// address in its place. A comment that holds an address is no part of a
// name either, as in Ana Costa (formerly ana@old.example)
// <ana@new.example>, so a former address never makes her name; one that
// holds none, as in Ana Costa (Brightline Audits), names her
// organization, and stays.
function nameBefore(text: string): string {
  const address = addressIn(text);
  const cut = [
    ...outsideNames(text).parts.filter(
      (part) =>
        text[part.start] === "(" &&
        text.slice(part.start, part.end).includes("@"),
    ),
    ...(address ? [address] : []),
  ];
  // By UTF-16 index, as the spans count, and a pair of surrogates stays
  // or goes whole, as no span starts or ends within a character.
  let rest = "";
  for (let index = 0; index < text.length; index += 1) {
    if (cut.every((span) => index < span.start || index >= span.end)) {
      rest += text[index];
    }
  }
  const name = rest
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
  // What holds no letter nor digit, as the comma after "ana@example.com",
  // names no one either.
  return /[\p{L}\p{N}]/u.test(name) ? name : "";
}

// The labels a form gives the writer's own email and phone, whole.
const EMAIL = /^(your |contact )?e-?mail( address)?:?$/i;
const PHONE =
  /^(your |contact )?(phone|telephone|tel\.?|mobile|cell)( number| no\.?)?:?$/i;

// A field of a form or letter by its label, such as Email or Phone: the
// first so labeled whose value reads, so an empty Email before a filled
// Contact email gives the second.
function fieldOf(
  fields: readonly { name: string; value: string }[],
  label: RegExp,
  read: (value: string) => string | null,
): string | null {
  for (const field of fields) {
    if (!label.test(field.name.trim())) continue;
    const value = read(field.value.trim());
    if (value) return value;
  }
  return null;
}

const documentData = {
  invoice: z.object({
    vendor: z.string(),
    vendorEmail: z.string().nullish(),
    vendorPhone: z.string().nullish(),
  }),
  email: z.object({ from: z.string() }),
  letter: z.object({
    from: z.string(),
    fields: z.array(z.object({ name: z.string(), value: z.string() })),
  }),
};

// A document's sender as a contact: an invoice's vendor, an email's From,
// and a letter's writer with the email and phone its form carries; a job
// posting names no one to reach, so it maps to nothing. A sender with an
// email is keyed by it, so one seen twice is one contact; one without is
// keyed by its document.
export function fromDocument(
  document: Pick<StoredDocument, "id" | "type" | "data">,
): UnifiedContact | undefined {
  const contact = (fields: {
    name: string;
    email: string | null;
    phone: string | null;
    company: string | null;
  }): UnifiedContact => ({
    source: WORKBOT,
    key: fields.email ?? document.id,
    ...fields,
    raw: document.data,
  });
  switch (document.type) {
    case "invoice": {
      const data = documentData.invoice.parse(document.data);
      // An invoice read before vendorEmail may hold the address in its
      // vendor, as in Acme Supplies <billing@acme.example>: it is the
      // address when vendorEmail gives none, and the vendor is named
      // around it. A vendor with no address is its name as written, its
      // parentheses too. A blank one names no company, for a later
      // invoice to fill.
      const inVendor = emailIn(data.vendor);
      const vendor = (inVendor ? nameBefore(data.vendor) : data.vendor).trim();
      return contact({
        name: vendor,
        email:
          (data.vendorEmail ? emailIn(data.vendorEmail) : null) ?? inVendor,
        phone: data.vendorPhone?.trim() || null,
        company: vendor || null,
      });
    }
    case "email": {
      const { from } = documentData.email.parse(document.data);
      return contact({
        name: nameBefore(from),
        email: emailIn(from),
        phone: null,
        company: null,
      });
    }
    case "letter": {
      const { from, fields } = documentData.letter.parse(document.data);
      // The writer's own address first, then a field labeled as the
      // writer's, matched whole: a form's Manager email or Hotel name is
      // someone else's, or no phone at all.
      const email = emailIn(from) ?? fieldOf(fields, EMAIL, emailIn);
      return contact({
        name: nameBefore(from),
        email,
        phone: fieldOf(fields, PHONE, (value) => value || null),
        company: null,
      });
    }
    case "job":
      return undefined;
  }
}
