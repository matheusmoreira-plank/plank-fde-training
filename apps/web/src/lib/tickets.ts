import { z } from "zod";
import { query, type Row } from "@/lib/db";
import { githubRepository, type Repository } from "@/lib/github";
import { type McpConnection, McpToolError } from "@/lib/mcp";
import {
  type Ticket,
  ticket,
  type TicketSync,
  ticketSync,
} from "@/lib/ticket-model";

// The copy of the customer's tickets: a sync pulls what changed in the
// ticketing system since the latest change already stored, a page at a
// time, and upserts each ticket, so the assistant searches a table rather
// than waiting on the vendor, and goes on answering from the last copy when
// the vendor or the token fails. The first pull, with nothing stored, is the
// backfill. A closure is a change, so a closed ticket comes through the same
// pull and overwrites its row; a ticket deleted in the system stays.

// GitHub's list_issues page, as its MCP server returns it: no link, labels
// and assignees as names, labels left out when there are none.
const issuePage = z.object({
  issues: z.array(
    z.object({
      number: z.number().int().positive(),
      title: z.string(),
      body: z
        .string()
        .nullish()
        .transform((body) => body ?? ""),
      state: z.enum(["OPEN", "CLOSED"]),
      assignees: z.array(z.string()).default([]),
      labels: z.array(z.string()).default([]),
      updated_at: z.iso.datetime(),
    }),
  ),
  pageInfo: z.object({
    endCursor: z.string().nullish(),
    hasNextPage: z.boolean(),
  }),
});
export type Issue = z.infer<typeof issuePage>["issues"][number];

// The most a page holds, and the most pages one pull reads: a pull past
// 10,000 changes stops there, and records the cursor it stopped at, so the
// next pull reads on from it rather than from its latest change, which may
// be the same second as thousands of others.
export const PAGE_SIZE = 100;
const MAX_PAGES = 100;

export function sourceOf({ owner, repo }: Repository): string {
  return `github:${owner}/${repo}`;
}

// The issues carry no link, so it is built from the repository and number.
export function linkOf({ owner, repo }: Repository, number: number): string {
  return `https://github.com/${owner}/${repo}/issues/${number}`;
}

// Each page of the repository's issues, oldest change first, changed since
// the given time, which GitHub counts inclusively, from a cursor when given,
// each with the cursor of the page after it, if there is one.
export async function* issuePages(
  mcp: McpConnection,
  repository: Repository,
  options: { since?: string; after?: string; perPage?: number } = {},
): AsyncGenerator<{ issues: Issue[]; next?: string }> {
  let after = options.after;
  for (;;) {
    const text = await mcp.call("list_issues", {
      owner: repository.owner,
      repo: repository.repo,
      orderBy: "UPDATED_AT",
      direction: "ASC",
      perPage: options.perPage ?? PAGE_SIZE,
      ...(options.since ? { since: options.since } : {}),
      ...(after ? { after } : {}),
    });
    const { issues, pageInfo } = issuePage.parse(JSON.parse(text));
    // A page that says more come, with no cursor to reach them or the same
    // one again, would end the pull short and record it as complete.
    if (
      pageInfo.hasNextPage &&
      (!pageInfo.endCursor || pageInfo.endCursor === after)
    ) {
      throw new Error(
        "GitHub said more issues come, but gave no new cursor to read them.",
      );
    }
    const next = pageInfo.hasNextPage
      ? (pageInfo.endCursor ?? undefined)
      : undefined;
    yield { issues, next };
    if (!next) return;
    after = next;
  }
}

// The latest change stored for a source, as an ISO 8601 string.
async function latestChange(source: string): Promise<string | undefined> {
  const [row] = await query(
    `select to_char(max(updated_at) at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since
     from tickets where source = $1`,
    [source],
  );
  return (
    z
      .string()
      .nullable()
      .parse(row?.since ?? null) ?? undefined
  );
}

// Where a pull that stopped at its page limit left off, if one did.
async function resumePoint(
  source: string,
): Promise<{ since?: string; after: string } | undefined> {
  const [row] = await query(
    `select resume_after as after, to_char(resume_since at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since
     from syncs where source = $1 and resume_after is not null`,
    [source],
  );
  if (!row) return undefined;
  const { after, since } = z
    .object({ after: z.string(), since: z.string().nullable() })
    .parse(row);
  return { after, since: since ?? undefined };
}

// pulled counts the tickets the pull added or changed; complete is false
// when it stopped at its page limit, for the next pull to read on.
export type Pull = {
  source: string;
  since: string | null;
  pulled: number;
  complete: boolean;
};

// Pulls the repository's changes into the copy and records the pull, its
// time even when nothing changed, so the page can say how old the copy is.
export async function pullTickets(
  mcp: McpConnection,
  repository: Repository | undefined = githubRepository(),
  options: { perPage?: number; maxPages?: number } = {},
): Promise<Pull> {
  if (!repository) {
    throw new Error("No ticketing system: set GITHUB_REPO as owner/name.");
  }
  const source = sourceOf(repository);
  // When the pull began, by the database's clock: a row another pull wrote
  // since then holds a version this one may have read too late.
  const started = z
    .string()
    .parse((await query(`select now()::text as now`))[0]?.now);
  const resume = await resumePoint(source);
  const maxPages = options.maxPages ?? MAX_PAGES;
  // Every page first, then one statement, so a pull refused partway, as by
  // a token that expired between pages, leaves the copy and its record as
  // they were.
  // An issue changed while the pull reads can come again on a later page:
  // its newest version is kept, as one statement can't write a row twice.
  const read = async (start: { since?: string; after?: string }) => {
    const newest = new Map<number, Issue>();
    let pages = 0;
    let next: string | undefined;
    for await (const page of issuePages(mcp, repository, {
      ...start,
      perPage: options.perPage,
    })) {
      for (const issue of page.issues) {
        const kept = newest.get(issue.number);
        if (
          !kept ||
          Date.parse(kept.updated_at) <= Date.parse(issue.updated_at)
        ) {
          newest.set(issue.number, issue);
        }
      }
      next = page.next;
      pages += 1;
      if (pages >= maxPages) break;
    }
    return { newest, next, since: start.since };
  };
  let pulledPages: Awaited<ReturnType<typeof read>>;
  if (resume) {
    try {
      pulledPages = await read(resume);
    } catch (error) {
      // A cursor the server no longer takes would stall every pull, so the
      // pull starts again from the latest stored change.
      if (!(error instanceof McpToolError)) throw error;
      pulledPages = await read({ since: await latestChange(source) });
    }
  } else {
    pulledPages = await read({ since: await latestChange(source) });
  }
  const { newest, next, since } = pulledPages;
  const rows = [...newest.values()].map((issue) => ({
    id: `${repository.owner}/${repository.repo}#${issue.number}`,
    number: issue.number,
    title: issue.title,
    body: issue.body,
    state: issue.state === "OPEN" ? "open" : "closed",
    assignee: issue.assignees[0] ?? null,
    labels: issue.labels,
    link: linkOf(repository, issue.number),
    updated_at: issue.updated_at,
  }));
  // Every field but the id is overwritten, as excluded names the incoming
  // row, unless the row holds a change as new or newer, as when an
  // overlapping pull, the cron's and Sync now's, read the issue before the
  // other stored its closure. GitHub's times are to the second, so a change
  // in the same second as the stored version is taken when its fields
  // differ, unless another pull wrote the row after this one began. So the inclusive boundary's row, which comes again unchanged,
  // writes nothing, and the pull, recorded in the same statement, counts
  // only what changed.
  const [recorded] = await query(
    `with changed as (
       insert into tickets (id, source, number, title, body, state, assignee,
         labels, link, updated_at, synced_at)
       select t.id, $1, t.number, t.title, t.body, t.state, t.assignee,
         t.labels, t.link, t.updated_at, now()
       from jsonb_to_recordset($2::text::jsonb) as t(id text, number int,
         title text, body text, state text, assignee text, labels jsonb,
         link text, updated_at timestamptz)
       on conflict (id) do update set source = excluded.source,
         number = excluded.number, title = excluded.title,
         body = excluded.body, state = excluded.state,
         assignee = excluded.assignee, labels = excluded.labels,
         link = excluded.link, updated_at = excluded.updated_at,
         synced_at = excluded.synced_at
       where tickets.updated_at < excluded.updated_at
         or (tickets.updated_at = excluded.updated_at
           and tickets.synced_at <= $5::timestamptz
           and (tickets.title, tickets.body, tickets.state, tickets.assignee,
             tickets.labels)
           is distinct from (excluded.title, excluded.body, excluded.state,
             excluded.assignee, excluded.labels))
       returning id
     )
     insert into syncs (source, pulled_at, pulled, resume_after,
       resume_since)
     select $1, now(), count(*)::int, $3::text, $4::timestamptz from changed
     on conflict (source) do update
       set pulled_at = excluded.pulled_at, pulled = excluded.pulled,
         resume_after = excluded.resume_after,
         resume_since = excluded.resume_since
     returning pulled`,
    [
      source,
      JSON.stringify(rows),
      next ?? null,
      next ? (since ?? null) : null,
      started,
    ],
  );
  const pulled = z.number().int().parse(recorded?.pulled);
  return { source, since: since ?? null, pulled, complete: !next };
}

const COLUMNS = `id, source, number, title, body, state, assignee, labels,
  link, to_char(updated_at at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt"`;

function parseTicket(row: Row): Ticket {
  return ticket.parse(row);
}

// The copy, the latest change first: one source's tickets, as the
// configured system's, or, given none, every source's, as when no system is
// configured and the page shows what was pulled before.
export async function listTickets(
  options: { source?: string; limit?: number } = {},
): Promise<Ticket[]> {
  const rows = await query(
    `select ${COLUMNS} from tickets
     where $1::text is null or source = $1
     order by updated_at desc, id limit $2`,
    [options.source ?? null, options.limit ?? 200],
  );
  return rows.map(parseTicket);
}

// The most words a search takes.
const MAX_TERMS = 12;

// The tickets whose title or body holds every word, the latest change
// first: an exact search of the copy, with no call to the vendor, of one
// source's tickets, or every source's given none.
export async function findTickets(
  words: string,
  options: { source?: string; limit?: number } = {},
): Promise<Ticket[]> {
  const terms = words
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
  if (terms.length === 0) return [];
  // Every word must match, so a query past the limit is refused rather than
  // searched for its first words only.
  if (terms.length > MAX_TERMS) {
    throw new Error(
      `Search with at most ${MAX_TERMS} words; this has ${terms.length}.`,
    );
  }
  // Each word is a parameter, its % and _ escaped, so it matches as written.
  const patterns = terms.map(
    (term) => `%${term.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`,
  );
  const source = patterns.length + 1;
  const rows = await query(
    `select ${COLUMNS} from tickets
     where ($${source}::text is null or source = $${source})
       and ${patterns
         .map(
           (_, index) =>
             `(title ilike $${index + 1} or body ilike $${index + 1})`,
         )
         .join(" and ")}
     order by updated_at desc, id limit $${source + 1}`,
    [...patterns, options.source ?? null, options.limit ?? 10],
  );
  return rows.map(parseTicket);
}

// A source's last pull, or undefined before its first.
export async function lastSync(
  source: string,
): Promise<TicketSync | undefined> {
  const [row] = await query(
    `select source, pulled, to_char(pulled_at at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "pulledAt"
     from syncs where source = $1`,
    [source],
  );
  return row && ticketSync.parse(row);
}
