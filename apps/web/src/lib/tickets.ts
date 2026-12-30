import { randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { query, type Row } from "@/lib/db";
import { githubRepository, type Repository } from "@/lib/github";
import { CALL_TIMEOUT_MS, type McpConnection, McpToolError } from "@/lib/mcp";
import {
  type CopyFreshness,
  copyFreshness as copyFreshnessSchema,
  type Ticket,
  ticket,
  type TicketSummary,
  ticketSummary,
  type TicketSync,
  ticketSync,
} from "@/lib/ticket-model";
import { workRequest } from "@/lib/request-model";
import { applyRules } from "@/lib/rules";
import {
  fromIssue,
  fromRequest,
  type GithubIssue,
  githubIssue,
  assigneesIn,
  authorIn,
  idOf,
  issueOf,
  sourceOf,
  type UnifiedTicket,
  WORKBOT,
} from "@/lib/unified";

export { linkOf, sourceOf } from "@/lib/unified";

// The copy of the customer's tickets: a sync pulls what changed in the
// ticketing system since the latest change already stored, a page at a
// time, and upserts each ticket, so the assistant searches a table rather
// than waiting on the vendor, and goes on answering from the last copy when
// the vendor or the token fails. The first pull, with nothing stored, is the
// backfill. A closure is a change, so a closed ticket comes through the same
// pull and overwrites its row; a ticket deleted in the system stays.

// GitHub's list_issues page, as its MCP server returns it. Each issue is
// read as an issue is read wherever it comes from (githubIssue), and keeps
// the record as the server sent it, for the ticket's raw.
const issuePage = z.object({
  issues: z.array(z.unknown()),
  pageInfo: z.object({
    endCursor: z.string().nullish(),
    hasNextPage: z.boolean(),
  }),
});
export type Issue = GithubIssue & { raw: unknown };

// The most a page holds, and the most pages one pull reads: a pull past
// 10,000 changes stops there, and records the cursor it stopped at, so the
// next pull reads on from it rather than from its latest change, which may
// be the same second as thousands of others.
export const PAGE_SIZE = 100;
const MAX_PAGES = 100;

// How long a pull reads before it stops at the page it is on, as at its
// page limit: a function on Vercel is stopped at 300 seconds by default,
// and a pull stopped there would save nothing, so the next would read the
// same pages again. A call in flight at the budget's end may take another
// minute, and the write a moment.
const PULL_BUDGET_MS = 120_000;

// The most issue text a pull writes at once, as JSON: GitHub allows bodies
// of 65,536 characters, so 10,000 issues could pass the 256 MB a jsonb
// value holds, and a write that failed there would fail every pull. A pull
// stops at the page that passes it, as at its page limit.
const MAX_BATCH_BYTES = 16_000_000;

// Each page of the repository's issues, oldest change first, changed since
// the given time, which GitHub counts inclusively, from a cursor when given,
// each with the cursor of the page after it, if there is one.
export async function* issuePages(
  mcp: McpConnection,
  repository: Repository,
  options: {
    since?: string;
    after?: string;
    perPage?: number;
    state?: "OPEN" | "CLOSED";
  } = {},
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
      ...(options.state ? { state: options.state } : {}),
      ...(after ? { after } : {}),
    });
    const { issues: listed, pageInfo } = issuePage.parse(JSON.parse(text));
    const issues = listed.map((raw) => ({ ...githubIssue.parse(raw), raw }));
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

// Whether the server refused a cursor, as GitHub's says: "failed to list
// issues: `<cursor>` does not appear to be a valid cursor." (measured on 29
// Dec).
function refusedCursor(error: unknown): boolean {
  return (
    error instanceof McpToolError &&
    /does not appear to be a valid cursor/i.test(error.message)
  );
}

// How long a pull holds its source past its last page, past a call's
// timeout: a pull renews the lease after each page, and one that crashed
// lets go after it.
const LEASE_SECONDS = 5 * 60;

// Another pull of the source is running, and this one skipped.
export class PullRunning extends Error {
  constructor(readonly source: string) {
    super(`Another pull of ${source} is running.`);
    this.name = "PullRunning";
  }
}

// The pull stalled past its lease, which another pull took meanwhile, so it
// wrote nothing.
class LeaseLost extends Error {
  constructor(source: string) {
    super(
      `The pull of ${source} stalled past its lease, which another pull took, so it wrote nothing.`,
    );
    this.name = "LeaseLost";
  }
}

// Holds the source for another LEASE_SECONDS, if the pull still holds it.
async function renew(source: string, lease: string): Promise<void> {
  const [row] = await query(
    `update syncs set lease_until = now() + make_interval(secs => $3)
     where source = $1 and lease = $2
     returning source`,
    [source, lease, LEASE_SECONDS],
  );
  if (!row) throw new LeaseLost(source);
}

// How far GitHub's clock and the database's may differ: a pull reads from
// this long before the last chain of pulls began.
const CLOCK_MARGIN_SECONDS = 5 * 60;

// Where the next pull reads from, as the source's record says. A chain of
// pulls reads every change since its lower bound, one pull at a time, each
// stopped at a limit leaving its cursor, the chain's lower bound and when
// the chain began, for the next to read on. And readFrom, when the last
// chain that ended began, less the clocks' margin, from which the next
// chain reads.
async function startOf(source: string): Promise<{
  resume?: { after: string; since?: string; began?: string; full: boolean };
  readFrom?: string;
}> {
  const [row] = await query(
    `select resume_after as after, to_char(resume_since at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since,
       to_char(chain_began at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as began,
       to_char(read_from at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "readFrom",
       full_after as "fullAfter", to_char(full_began at time zone 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "fullBegan",
       exists (select 1 from tickets
               where tickets.source = $1 and raw = '{}'::jsonb) as unfilled
     from syncs where source = $1`,
    [source],
  );
  if (!row) return {};
  const { after, since, began, readFrom, fullAfter, fullBegan, unfilled } = z
    .object({
      after: z.string().nullable(),
      since: z.string().nullable(),
      began: z.string().nullable(),
      readFrom: z.string().nullable(),
      fullAfter: z.string().nullable(),
      fullBegan: z.string().nullable(),
      unfilled: z.boolean(),
    })
    .parse(row);
  // A chain that reads every issue, stopped at a limit, reads on from its
  // own checkpoint, whatever Day 27's pull did to the cursor since, so it
  // reads again what that pull wrote, and moves on each time. Else a row
  // with no record of its source, one stored before Day 28 or one Day 27's
  // pull wrote since (the trigger tickets_keyed empties it), needs an
  // issue that may not change again read again, so the next chain reads
  // every issue: a stored cursor is read on only when every row has its
  // record, as one Day 27 left would end its chain without the pages
  // before it.
  const resume = fullAfter
    ? { after: fullAfter, began: fullBegan ?? undefined, full: true }
    : after && !unfilled
      ? {
          after,
          since: since ?? undefined,
          began: began ?? undefined,
          full: false,
        }
      : undefined;
  return {
    resume,
    readFrom: unfilled ? undefined : (readFrom ?? undefined),
  };
}

// A ticket as a row to write, read back in SQL by jsonb_to_recordset with
// ROW_FIELDS. The upserts write every field but the id from it. number is
// for Day 27's code alone, deployed while this is reviewed on a preview that
// shares production's database, which reads every row's number as a
// positive integer: an issue's own, or a request's sequence; nothing here
// reads it, and a later statement drops it. The ticket rules run first
// (src/lib/rules.ts), so a ticket without a team takes one by its title's
// words, with the rule that set it in applied; a request has its team, so
// none routes it.
function rowOf(given: UnifiedTicket, legacyNumber?: number) {
  const { record: ticket, changes } = applyRules("ticket", given);
  return {
    id: idOf(ticket),
    number: ticket.source.startsWith("github:")
      ? Number(ticket.key)
      : (legacyNumber ?? null),
    source: ticket.source,
    key: ticket.key,
    title: ticket.title,
    body: ticket.body,
    state: ticket.state,
    assignee: ticket.assignee,
    assignees: assigneesIn(ticket.raw),
    author: authorIn(ticket.raw),
    labels: ticket.labels,
    team: ticket.team,
    link: ticket.link,
    raw: ticket.raw,
    applied: changes,
    updated_at: ticket.updatedAt,
  };
}

const ROW_FIELDS = `id text, number int, source text, key text, title text,
  body text, state text, assignee text, assignees jsonb, author text,
  labels jsonb,
  team text, link text, raw jsonb, applied jsonb, updated_at timestamptz`;

const INSERTED = `id, number, source, key, title, body, state, assignee,
  assignees, author, labels, team, link, raw, applied, updated_at,
  synced_at`;

const INSERTED_FROM = (from: string) =>
  `${from}.id, ${from}.number, ${from}.source, ${from}.key, ${from}.title,
   ${from}.body,
   ${from}.state, ${from}.assignee, ${from}.assignees, ${from}.author,
   ${from}.labels,
   ${from}.team,
   ${from}.link, ${from}.raw, ${from}.applied, ${from}.updated_at, now()`;

const OVERWRITTEN = `number = excluded.number, source = excluded.source,
  key = excluded.key,
  title = excluded.title, body = excluded.body, state = excluded.state,
  assignee = excluded.assignee, assignees = excluded.assignees,
  author = excluded.author,
  labels = excluded.labels,
  team = excluded.team, link = excluded.link, raw = excluded.raw,
  applied = excluded.applied, updated_at = excluded.updated_at,
  synced_at = excluded.synced_at`;

// A ticket's labels as a set, sorted, so 2 forms that list them in other
// orders, a delivery's and a listing's, compare equal.
const LABELS = (labels: string) => `(select
    coalesce(jsonb_agg(label order by label collate "C"), '[]'::jsonb)
  from jsonb_array_elements_text(${labels}) as label)`;

// Whether GitHub changed an issue at its stored version, read on the row as
// tickets, before the write, and the incoming one as incoming: its shape,
// but not its link, which WorkBot builds from its configuration, as a
// repository named in another case, nor its author and assignees when the
// row has no record yet, as Day 27 left one, which filling is no change.
// A change the copy measures, a pull's lag or a reconciliation's drift,
// is one this marks. Its team isn't GitHub's but the rules', so a rule
// that routes the copy anew is written (CHANGED_AT_SAME_TIME) but marks no
// change GitHub made.
const SHAPE_CHANGED = `(tickets.title, tickets.body, tickets.state,
    tickets.assignee, ${LABELS("tickets.labels")})
  is distinct from (incoming.title, incoming.body, incoming.state,
    incoming.assignee, ${LABELS("incoming.labels")})`;
const ISSUE_CHANGED = `(${SHAPE_CHANGED}
  or (tickets.raw not in ('{}'::jsonb, '{"unlisted": true}'::jsonb)
    and (tickets.assignees, tickets.author)
      is distinct from (incoming.assignees, incoming.author)))`;

// Whether GitHub's clock timed a change ISSUE_CHANGED marks: a row the copy
// lacked, a newer version, or one of the row's own second whose title,
// body or state changed, as each edit of those moves the issue's time. A
// renamed login, an author's or an assignee's, a renamed label, or a team
// the configuration gives anew changes no time, so its lag, counted from
// the issue's last change, would say nothing of the path: it is logged
// with none, as is a change of the second in those alone.
const TIMED = `(tickets.id is null or tickets.updated_at < incoming.updated_at
  or (tickets.title, tickets.body, tickets.state)
    is distinct from (incoming.title, incoming.body, incoming.state))`;

// A version at the stored one's time that still changes the ticket, as
// GitHub's times are to the second, read on tickets and the incoming row:
// its shape, every assignee too, its link, as a request's link under a new
// address, and the rules that gave its team, as a rule renamed (which
// marks no change GitHub made, as ISSUE_CHANGED reads it); or a row with
// no record of its source yet, which takes the incoming one. A
// record alone doesn't count, as a delivery and a listing of one version
// write it in 2 forms, which would write and log the version twice; so a
// change seen only in a record within the second, such as a second
// assignee, waits for the issue's next change.
const CHANGED_AT_SAME_TIME = `((tickets.title, tickets.body, tickets.state,
    tickets.assignee, tickets.assignees, tickets.author,
    ${LABELS("tickets.labels")}, tickets.team, tickets.link, tickets.applied)
  is distinct from (excluded.title, excluded.body, excluded.state,
    excluded.assignee, excluded.assignees, excluded.author,
    ${LABELS("excluded.labels")}, excluded.team, excluded.link,
    excluded.applied)
  or (tickets.raw in ('{}'::jsonb, '{"unlisted": true}'::jsonb)
    and excluded.raw <> tickets.raw))`;

// How far behind the copy was when a change landed, in whole seconds: from
// when the issue changed, as GitHub's clock says, to when the write landed,
// its synced_at, which the insert trigger sets after the ticket's lock,
// so a wait for it counts; none when the clocks disagree the other way.
const LAG = (changedAt: string, landedAt = "synced_at") =>
  `greatest(0, round(extract(epoch from ${landedAt} - ${changedAt})))::int`;

// When an incoming version replaces the stored row: when it is newer, or
// at the same time when it changes something. It is read at the conflict,
// on the row as committed, so a newer version another writer stored after
// the statement began, such as a delivered issue, is never overwritten.
const NEWER = `tickets.updated_at < excluded.updated_at
  or (tickets.updated_at = excluded.updated_at
    and ${CHANGED_AT_SAME_TIME})`;

// NEWER for a listing that began reading at listedAt: a version of the
// stored one's second replaces it only when nobody wrote the row since,
// as a delivery of a later edit in that second, which the listing may
// have read before it; the next listing settles that second, a row
// written in the very instant the listing began too.
const LISTED_NEWER = (
  listedAt: string,
) => `tickets.updated_at < excluded.updated_at
  or (tickets.updated_at = excluded.updated_at
    and tickets.synced_at < ${listedAt}
    and ${CHANGED_AT_SAME_TIME})`;

// When a delivered version replaces the stored row: only when it is
// newer. Deliveries of one second can arrive in any order, so one of the
// row's own second says nothing of which came last, a row with no record
// yet included, whose emptiness also asks the next pull to read every
// issue; that pull, which reads GitHub's current issue, settles it.
const DELIVERED_NEWER = `tickets.updated_at < excluded.updated_at`;

// A version's time to the microsecond, as Postgres keeps it and a
// request's version gives it: Date.parse reads to the millisecond, and the
// digits past it are added.
function microsOf(time: string): number {
  const fraction = /\.(\d+)/.exec(time)?.[1] ?? "";
  return Date.parse(time) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

// Writes tickets of any source outside a pull, as the requests WorkBot
// filed, each kept only when its version isn't older than the row's, and,
// at the same time, only when it changes something; so the same version
// twice writes nothing, and an older one loses to a newer one stored. A
// ticket that comes twice in the batch is written once, at its newest
// version, or the later at the same time, as one statement can't write a
// row twice. Gives the count it wrote.
export async function upsertTickets(
  tickets: readonly UnifiedTicket[],
  options: {
    // A number for each id, for Day 27's reader (rowOf).
    legacyNumbers?: ReadonlyMap<string, number>;
    // The path that brought them, whose changes are logged with their lag.
    path?: "webhook";
  } = {},
): Promise<number> {
  const legacyNumbers = options.legacyNumbers ?? new Map<string, number>();
  if (tickets.length === 0) return 0;
  const newest = new Map<string, UnifiedTicket>();
  for (const ticket of tickets) {
    const kept = newest.get(idOf(ticket));
    if (!kept || microsOf(kept.updatedAt) <= microsOf(ticket.updatedAt)) {
      newest.set(idOf(ticket), ticket);
    }
  }
  const [row] = await query(
    `with incoming as (
       select * from jsonb_to_recordset($1::text::jsonb) as t(${ROW_FIELDS})
     ),
     changed as (
       insert into tickets (${INSERTED})
       select ${INSERTED_FROM("incoming")} from incoming
       on conflict (id) do update set ${OVERWRITTEN}
       where case when $2::text = 'webhook' then (${DELIVERED_NEWER})
         else (${NEWER}) end
       returning source, key, updated_at, synced_at
     ),
     logged as (
       insert into ticket_log (source, key, path, kind, lag_seconds)
       select source, key, $2::text, 'change', ${LAG("updated_at")}
       from changed where $2::text is not null
     )
     select count(*)::int as changed from changed`,
    [
      JSON.stringify(
        [...newest.values()].map((ticket) =>
          rowOf(ticket, legacyNumbers.get(idOf(ticket))),
        ),
      ),
      options.path ?? null,
    ],
  );
  return z.object({ changed: z.number().int() }).parse(row).changed;
}

// How many requests a batch of their mapping reads and writes, so the
// mapping holds a batch at a time, however many there are.
const REQUEST_BATCH = 500;

// Every request WorkBot filed, as a ticket under the workbot source, so a
// search of tickets finds them beside the issues. They are WorkBot's own
// rows, so each run maps them whole, a batch at a time by their sequence,
// and the upsert writes only those that changed. Gives the count it wrote.
export async function mapRequests(
  options: { batch?: number } = {},
): Promise<number> {
  const batch = options.batch ?? REQUEST_BATCH;
  let written = 0;
  for (let after = 0; ;) {
    const rows = await query(
      `select id, seq, title, details, team, priority, status,
         to_char(created_at at time zone 'UTC',
           'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt",
         to_char(updated_at at time zone 'UTC',
           'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as version
       from requests where seq > $1 order by seq limit $2`,
      [after, batch],
    );
    // Each version to the microsecond, as Postgres keeps it, so 2 changes
    // within a millisecond are 2 versions.
    const tickets = rows.map((row) =>
      fromRequest(
        workRequest.parse(row),
        config.appUrl,
        z.string().parse(row.version),
      ),
    );
    // Each request's sequence, as the number Day 27's reader wants.
    const legacy = new Map<string, number>();
    rows.forEach((row, index) => {
      const seq = z.coerce.number().int().positive().parse(row.seq);
      legacy.set(idOf(tickets[index]), seq);
      after = seq;
    });
    written += await upsertTickets(tickets, { legacyNumbers: legacy });
    if (rows.length < batch) return written;
  }
}

// pulled counts the tickets the pull added or changed; complete is false
// when it stopped at its page or time limit, for the next pull to read on.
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
  options: {
    perPage?: number;
    maxPages?: number;
    budgetMs?: number;
    maxBytes?: number;
  } = {},
): Promise<Pull> {
  if (!repository) {
    throw new Error("No ticketing system: set GITHUB_REPO as owner/name.");
  }
  const source = sourceOf(repository);
  const { lease, at, began } = await claim(source);
  try {
    return await pullHeld(
      mcp,
      repository,
      { source, lease, at, began },
      options,
    );
  } catch (error) {
    await release(source, lease);
    throw error;
  }
}

// One pull or reconciliation a source at a time, so 2 never write versions
// of one issue that each read at a different moment: each claims the
// source's lease, which lapses after LEASE_SECONDS for one that crashed.
// The claim gives when it was made, to the microsecond, and that time less
// the clocks' margin, when a pull's reading counts from.
async function claim(
  source: string,
): Promise<{ lease: string; at: string; began: string }> {
  const lease = randomUUID();
  const [claimed] = await query(
    `insert into syncs (source, lease, lease_until)
     values ($1, $2, now() + make_interval(secs => $3))
     on conflict (source) do update
       set lease = excluded.lease, lease_until = excluded.lease_until
       where syncs.lease is null or syncs.lease_until < now()
     returning to_char(now() at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
       to_char((now() - make_interval(secs => $4)) at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as began`,
    [source, lease, LEASE_SECONDS, CLOCK_MARGIN_SECONDS],
  );
  if (!claimed) throw new PullRunning(source);
  return {
    lease,
    ...z.object({ at: z.string(), began: z.string() }).parse(claimed),
  };
}

// The lease goes back, if its holder still holds it.
async function release(source: string, lease: string): Promise<void> {
  await query(
    `update syncs set lease = null, lease_until = null
     where source = $1 and lease = $2`,
    [source, lease],
  );
}

// The pull itself, under its lease.
async function pullHeld(
  mcp: McpConnection,
  repository: Repository,
  {
    source,
    lease,
    at,
    began,
  }: { source: string; lease: string; at: string; began: string },
  options: {
    perPage?: number;
    maxPages?: number;
    budgetMs?: number;
    maxBytes?: number;
  },
): Promise<Pull> {
  const start = await startOf(source);
  const maxPages = options.maxPages ?? MAX_PAGES;
  const deadline = Date.now() + (options.budgetMs ?? PULL_BUDGET_MS);
  const maxBytes = options.maxBytes ?? MAX_BATCH_BYTES;
  // Every page first, then one statement, so a pull refused partway, as by
  // a token that expired between pages, leaves the copy and its record as
  // they were.
  // An issue changed while the pull reads can come again on a later page:
  // its newest version is kept, as one statement can't write a row twice.
  // The pages and the time count across a restart, so a pull reads at most
  // maxPages, and for at most its budget. bytes counts each version read,
  // a little over what the write holds.
  let pages = 0;
  const read = async (from: { since?: string; after?: string }) => {
    const newest = new Map<number, Issue>();
    let next: string | undefined;
    let bytes = 0;
    for await (const page of issuePages(mcp, repository, {
      ...from,
      perPage: options.perPage,
    })) {
      for (const issue of page.issues) {
        bytes += Buffer.byteLength(JSON.stringify(issue));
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
      await renew(source, lease);
      if (pages >= maxPages || Date.now() >= deadline || bytes >= maxBytes) {
        break;
      }
    }
    return { newest, next, since: from.since };
  };
  // A chain starts from when the last one began, less the clocks' margin,
  // not from the latest stored change: an issue a pull read on an early
  // page can change again within its second, behind the cursor, while a
  // later page brings a newer change, and its new version is newer than
  // the chain's start. Before any chain ended, it reads every issue.
  let pulledPages: Awaited<ReturnType<typeof read>>;
  // When the chain this pull belongs to began, less the margin: its own
  // start, unless it reads on from a cursor.
  let chainBegan = began;
  // Whether the chain reads every issue, with no lower bound: one that ends
  // so has given every listed issue its record.
  let chainFull = start.readFrom === undefined;
  if (start.resume) {
    try {
      pulledPages = await read(start.resume);
      chainBegan = start.resume.began ?? began;
      chainFull = start.resume.full;
    } catch (error) {
      // A stored cursor the server no longer takes would stall every pull,
      // so a pull whose first page refuses it starts the chain again, from
      // the chain's own lower bound: a later one would skip what the chain
      // hadn't reached. Any other failure, or one on a later page, on a
      // cursor the server just gave, fails the pull, and the stored cursor
      // waits for the next.
      if (!refusedCursor(error) || pages > 0) throw error;
      pulledPages = await read({ since: start.resume.since });
      chainFull = start.resume.since === undefined;
    }
  } else {
    pulledPages = await read({ since: start.readFrom });
  }
  const { newest, next, since } = pulledPages;
  const rows = [...newest.values()].map((issue) =>
    rowOf(fromIssue(repository, issue, issue.raw)),
  );
  // One statement writes the copy and the pull's record, with the lease
  // given back, so neither lands without the other. leased locks the
  // source's row only while the pull holds its lease, rechecked as
  // committed, and the copy and the record change only if it did, so a
  // pull that outran its lease, which another has claimed since, writes
  // nothing. A row is written when its incoming version is newer, or, as
  // GitHub's times are to the second, as new with other fields (NEWER); so
  // the boundary's rows, which come again unchanged, write nothing, and the
  // record counts only the rows that changed. A pull that ends its chain
  // records when the chain began, for the next to read from; one stopped at
  // a limit keeps the last chain's, and records its own chain's start
  // beside its cursor.
  const [written] = await query(
    `with incoming as (
       select * from jsonb_to_recordset($2::text::jsonb) as t(${ROW_FIELDS})
     ),
     leased as (
       select source from syncs where source = $1 and lease = $5 for update
     ),
     changed as (
       insert into tickets (${INSERTED})
       select ${INSERTED_FROM("incoming")}
       from incoming
       where exists (select 1 from leased)
       on conflict (id) do update set ${OVERWRITTEN}
       where ${LISTED_NEWER("$9::text::timestamptz")}
       returning id, key, updated_at, synced_at
     ),
     -- Each change's lag, but a chain's that reads every issue, a
     -- backfill, whose issues' age says nothing of the path, and a row
     -- rewritten with no change in GitHub, as a new link or a record
     -- filled, which no wait for the path made. A chain with no lower
     -- bound reads every issue, as one Day 27 stopped, which reads on
     -- from its cursor once every row has its record, not as a full one.
     logged as (
       insert into ticket_log (source, key, path, kind, lag_seconds)
       select $1, changed.key, 'pull', 'change',
         case when ${TIMED}
           then ${LAG("changed.updated_at", "changed.synced_at")} end
       from changed
       join incoming on incoming.id = changed.id
       left join tickets on tickets.id = changed.id
       where $8::boolean
         and (tickets.id is null
           or tickets.updated_at < incoming.updated_at
           or ${ISSUE_CHANGED})
     ),
     held as (
       update syncs set pulled_at = now(),
         pulled = (select count(*) from changed), resume_after = $3::text,
         resume_since = $4::timestamptz,
         read_from = case when $3::text is null then $6::timestamptz
           else read_from end,
         chain_began = case when $3::text is null then null
           else $6::timestamptz end,
         full_after = case when $7::boolean then $3::text end,
         full_began = case when $7::boolean and $3::text is not null
           then $6::timestamptz end,
         lease = null, lease_until = null
       where source = $1 and exists (select 1 from leased)
       returning pulled
     ),
     -- A full chain that ends has read every issue GitHub lists, so a row
     -- still with no record is of one it no longer lists, as one deleted:
     -- it is marked so, and starts no full chain again.
     unlisted as (
       update tickets set raw = '{"unlisted": true}'::jsonb
       where source = $1 and raw = '{}'::jsonb
         and $3::text is null and $7::boolean
         and id not in (select id from incoming)
         and exists (select 1 from leased)
     )
     select (select pulled from held) as pulled`,
    [
      source,
      JSON.stringify(rows),
      next ?? null,
      next ? (since ?? null) : null,
      lease,
      chainBegan,
      chainFull,
      since !== undefined,
      // Its pages are read after its claim.
      at,
    ],
  );
  const { pulled } = z
    .object({ pulled: z.number().int().nullable() })
    .parse(written);
  if (pulled === null) throw new LeaseLost(source);
  return { source, since: since ?? null, pulled, complete: !next };
}

// What a reconciliation found, over its chain of runs: the issues GitHub
// listed, the rows the copy had older than GitHub or not at all (missed),
// and those it held that GitHub no longer has (gone), each fixed. complete
// is false when the run stopped at its time limit, and the next run reads
// on from where it stopped; a chain drops rows only once it has listed
// every issue.
export type Reconciliation = {
  source: string;
  listed: number;
  missed: number;
  gone: number;
  complete: boolean;
  // Whether it filled a copy no chain of pulls had, which counts nothing
  // missed, as its every row would be.
  backfill: boolean;
};

// The states a reconciliation lists, each by name rather than trusting the
// server's default; then RECENT, every issue changed since the chain
// began, as the pull reads them, which takes in one that changed state
// between the 2 listings and so showed in neither, the copy holding it or
// not; and then VERIFY, when it checks the rows it didn't see.
const RECONCILE_STATES = ["OPEN", "CLOSED", "RECENT", "VERIFY"] as const;
type ReconcileState = (typeof RECONCILE_STATES)[number];

// The state a chain lists after another.
const NEXT_STATE: Record<ReconcileState, ReconcileState> = {
  OPEN: "CLOSED",
  CLOSED: "RECENT",
  RECENT: "VERIFY",
  VERIFY: "VERIFY",
};

// How many rows a run checks one by one, so a copy with many rows GitHub
// didn't list takes a run per hundred, each within its time.
const MAX_CHECKS = 100;

// The nightly reconciliation: it reads every issue GitHub lists, the open
// and the closed, writes each the copy had older or lacked, and drops each
// row the copy holds that GitHub no longer has, as a deleted issue, which
// no pull sees. A row the listings didn't show is first asked for alone,
// as an issue closed and reopened between the 2 listings shows in
// neither: only one GitHub answers as missing, or as moved to another
// repository, is dropped, and one it still has is written. A run stops at
// its time limit, recording where it is, and the next reads on, so a
// repository too big for one run is reconciled over several. It holds the
// source's lease, as a pull does, so the 2 never write at once; a webhook
// may, so it writes through the version check, and drops no row written
// since the chain began. Each row it fixed is logged as drift, but on a
// copy no chain of pulls has filled yet, which it reads as a backfill; a
// gone row is logged either way.
export async function reconcileTickets(
  mcp: McpConnection,
  repository: Repository | undefined = githubRepository(),
  options: {
    perPage?: number;
    budgetMs?: number;
    // When the work began, as before its connection opened, which the
    // budget counts from, so the connection's time is in it.
    startedAt?: number;
  } = {},
): Promise<Reconciliation> {
  if (!repository) {
    throw new Error("No ticketing system: set GITHUB_REPO as owner/name.");
  }
  const source = sourceOf(repository);
  const { lease, at } = await claim(source);
  try {
    return await reconcileHeld(mcp, repository, { source, lease, at }, options);
  } catch (error) {
    await release(source, lease);
    throw error;
  }
}

// How GitHub's server says the repository holds no such issue: the
// response's status after the address it read, as in "failed to get
// issue: GET https://api.github.com/repos/o/r/issues/3: 404 Not Found []"
// (measured on 29 Dec), or 410, GitHub's answer for an issue deleted,
// whatever text follows the code; so a 503 for issue 404 isn't read as
// one. It names the repository and the number, which must be those asked
// about.
export const MISSING = /\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+): (404|410)\b/;

// Reads a page of the repository's issues, which fails when the token
// can't read it.
async function readable(
  mcp: McpConnection,
  repository: Repository,
): Promise<void> {
  await issuePages(mcp, repository, { perPage: 1 }).next();
}

// The issue as GitHub has it now, asked for alone, or undefined when the
// repository no longer has it: deleted, which GitHub's server answers with
// a 404, or transferred, which it answers with the issue's new place.
async function issueNow(
  mcp: McpConnection,
  repository: Repository,
  number: number,
): Promise<Issue | undefined> {
  let text: string;
  try {
    text = await mcp.call("issue_read", {
      method: "get",
      owner: repository.owner,
      repo: repository.repo,
      issue_number: number,
    });
  } catch (error) {
    const missing =
      error instanceof McpToolError ? MISSING.exec(error.message) : null;
    if (
      missing &&
      `${missing[1]}/${missing[2]}`.toLowerCase() ===
        `${repository.owner}/${repository.repo}`.toLowerCase() &&
      Number(missing[3]) === number
    ) {
      return undefined;
    }
    throw error;
  }
  const raw = issueOf(JSON.parse(text));
  // An answer that isn't an issue, or names no issue's page, fails the
  // run rather than read as a move, which would drop the row for good.
  const issue = githubIssue.parse(raw);
  // The page says which repository holds it, as a number alone may be
  // another repository's issue, as one moved to a number taken there: an
  // answer without one fails the run.
  const place = z
    .looseObject({ html_url: z.string().optional() })
    .parse(raw).html_url;
  const page = place === undefined ? null : ISSUE_PAGE.exec(place);
  if (!page) {
    throw new Error(
      `GitHub's answer for #${number} names no issue's page: "${place ?? ""}"`,
    );
  }
  // The page names the issue it holds, or the answer contradicts itself.
  const [, owner, repo, kind, pageNumber] = page;
  if (Number(pageNumber) !== issue.number) {
    throw new Error(
      `GitHub's answer for #${number} is #${issue.number} on the page of #${pageNumber}.`,
    );
  }
  // A move is to another repository: in this one, the page is the issue's
  // own, and another number fails below.
  if (
    `${owner}/${repo}`.toLowerCase() !==
    `${repository.owner}/${repository.repo}`.toLowerCase()
  ) {
    return undefined;
  }
  // Not moved, it must be the issue asked for, so another is never
  // written in its place.
  if (issue.number !== number) {
    throw new Error(
      `GitHub answered #${number} with #${issue.number}, and named no move.`,
    );
  }
  // An issue converted into a pull request keeps its number, on a pull
  // request's page: no longer an issue, it leaves the copy.
  if (kind?.toLowerCase() === "pull") return undefined;
  return { ...issue, raw };
}

// An issue's page on GitHub, as a moved issue's answer names its new one,
// or a pull request's, as an issue converted into one has.
const ISSUE_PAGE =
  /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(issues|pull)\/(\d+)$/i;

async function reconcileHeld(
  mcp: McpConnection,
  repository: Repository,
  { source, lease, at }: { source: string; lease: string; at: string },
  options: { perPage?: number; budgetMs?: number; startedAt?: number },
): Promise<Reconciliation> {
  // The copy is filled once a chain of pulls or a reconciliation ended.
  const [record] = await query(
    `select (read_from is not null or exists (
         select 1 from reconciliations
         where reconciliations.source = syncs.source and complete)) as filled,
       reconcile_state as state,
       reconcile_after as after, reconcile_chain as chain,
       reconcile_backfill as backfill,
       to_char(reconcile_began at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as began
     from syncs where source = $1`,
    [source],
  );
  const stored = z
    .object({
      filled: z.boolean(),
      state: z.enum(RECONCILE_STATES).nullable(),
      after: z.string().nullable(),
      began: z.string().nullable(),
      chain: z.string().nullable(),
      backfill: z.boolean().nullable(),
    })
    .parse(record);
  // A chain stopped at a limit reads on from its place; else one begins.
  const resumed =
    stored.state !== null && stored.began !== null && stored.chain !== null;
  const began = resumed && stored.began ? stored.began : at;
  const chain = resumed && stored.chain ? stored.chain : randomUUID();
  // A chain counts drift as it began: on a copy no chain of pulls nor
  // reconciliation had filled, an issue it lacks is the backfill's, to the
  // chain's end.
  const drift =
    resumed && stored.backfill !== null ? !stored.backfill : stored.filled;
  let state: ReconcileState = resumed && stored.state ? stored.state : "OPEN";
  let after = resumed ? (stored.after ?? undefined) : undefined;
  const deadline =
    (options.startedAt ?? Date.now()) + (options.budgetMs ?? PULL_BUDGET_MS);
  // Writes a run's place for the next, and renews the lease; gives when,
  // which the next page's listing begins after.
  const save = async (
    next: ReconcileState,
    cursor: string | undefined,
  ): Promise<string> => {
    const [saved] = await query(
      `update syncs set reconcile_state = $3, reconcile_after = $4,
         reconcile_began = $5::text::timestamptz, reconcile_chain = $7,
         reconcile_backfill = $8,
         lease_until = now() + make_interval(secs => $6)
       where source = $1 and lease = $2
       returning to_char(clock_timestamp() at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at`,
      [
        source,
        lease,
        next,
        cursor ?? null,
        began,
        LEASE_SECONDS,
        chain,
        !drift,
      ],
    );
    if (!saved) throw new LeaseLost(source);
    return z.object({ at: z.string() }).parse(saved).at;
  };
  // A new chain is recorded before its first page, so a run that stops
  // between a page's write and its place, as on a lost connection, leaves
  // the page's drift logged under the chain the next run reads on.
  if (!resumed) {
    await save(state, after);
    // What a chain that never ended saw, as one whose run crashed, goes,
    // while this run holds the lease, so one that stalled past it clears
    // nothing of the chain that followed.
    const [cleared] = await query(
      `with leased as (
         select source from syncs where source = $1 and lease = $3 for update
       ),
       cleared as (
         delete from reconcile_seen
         where source = $1 and chain <> $2 and exists (select 1 from leased)
       )
       select exists (select 1 from leased) as held`,
      [source, chain, lease],
    );
    if (!z.object({ held: z.boolean() }).parse(cleared).held) {
      throw new LeaseLost(source);
    }
  }
  let spent = false;
  let listed = 0;
  // When the next page's listing begins after: the run's claim, then each
  // page's save.
  let listedAt = at;
  while (state !== "VERIFY" && !spent) {
    let read = 0;
    try {
      // RECENT asks for no state, as the pull does, and every change since
      // the chain began, less the clocks' margin.
      const listing =
        state === "RECENT"
          ? {
              since: new Date(
                Date.parse(began) - CLOCK_MARGIN_SECONDS * 1000,
              ).toISOString(),
            }
          : { state };
      for await (const page of issuePages(mcp, repository, {
        ...listing,
        after,
        perPage: options.perPage,
      })) {
        read += 1;
        listed += 1;
        await writeListed(
          source,
          lease,
          chain,
          page.issues.map((issue) =>
            rowOf(fromIssue(repository, issue, issue.raw)),
          ),
          drift,
          listedAt,
        );
        const next = page.next
          ? { state, after: page.next }
          : { state: NEXT_STATE[state], after: undefined };
        listedAt = await save(next.state as ReconcileState, next.after);
        if (Date.now() >= deadline) spent = true;
        // The budget is checked before any further page, of this state or
        // the next.
        if (spent || !page.next) {
          state = next.state as ReconcileState;
          after = next.after;
          break;
        }
      }
    } catch (error) {
      // A saved cursor the server no longer takes would stall every run,
      // so the state's listing starts again from its first page; the rows
      // it listed keep their stamp. Any other failure, or one past the
      // first page, on a cursor the server just gave, fails the run.
      if (!refusedCursor(error) || after === undefined || read > 0) {
        throw error;
      }
      after = undefined;
    }
  }
  // Checking rows reads the repository, asks for each row, and reads the
  // repository again, each up to a minute (CALL_TIMEOUT_MS), and a later
  // check starts only before the deadline: so a run that listed pages
  // checks rows only with a minute of its budget left, and the read after
  // ends within the function's time; a run that starts with them always
  // checks one.
  if (
    state === "VERIFY" &&
    !spent &&
    listed > 0 &&
    deadline - Date.now() < CALL_TIMEOUT_MS
  ) {
    spent = true;
  }
  if (state === "VERIFY" && !spent) {
    // The rows the chain didn't see listed, and nobody wrote since it
    // began, each asked for alone.
    const unseen = await query(
      `select key, to_char(clock_timestamp() at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
       from tickets
       where source = $1
         and not exists (select 1 from reconcile_seen
           where reconcile_seen.source = $1 and reconcile_seen.chain = $4
             and reconcile_seen.key = tickets.key)
         and synced_at < $2::text::timestamptz
       order by key limit $3`,
      [source, began, MAX_CHECKS + 1, chain],
    );
    const keys = unseen.map((row) => z.string().parse(row.key));
    // The checks read GitHub after this.
    const checkedAt = z.string().optional().parse(unseen[0]?.at) ?? at;
    const gone: string[] = [];
    const still: Issue[] = [];
    // GitHub answers 404 too for an issue the token can't read, so the
    // repository is read before the checks and after them: a 404 counts as
    // gone only while the token still reads the repository, and a run that
    // can't read it fails, dropping nothing.
    if (keys.length > 0) await readable(mcp, repository);
    for (const key of keys.slice(0, MAX_CHECKS)) {
      const issue = await issueNow(mcp, repository, Number(key));
      if (issue) still.push(issue);
      else gone.push(key);
      if (Date.now() >= deadline) {
        spent = true;
        break;
      }
    }
    if (gone.length > 0) await readable(mcp, repository);
    if (still.length > 0) {
      await writeListed(
        source,
        lease,
        chain,
        still.map((issue) => rowOf(fromIssue(repository, issue, issue.raw))),
        // Missed too, when the copy had it older: no listing showed it.
        drift,
        checkedAt,
      );
    }
    const done = !spent && keys.length <= MAX_CHECKS;
    return finish(
      source,
      lease,
      { began, chain, backfill: !drift },
      gone,
      done,
    );
  }
  return finish(source, lease, { began, chain, backfill: !drift }, [], false);
}

// Writes the issues a listing gave, through the version check, logs each
// the copy had older or lacked as missed when the copy is one a chain of
// pulls or a reconciliation filled, and stamps each as seen, in one
// statement under the lease, so a run that stalled past it writes nothing
// for the chain that followed.
async function writeListed(
  source: string,
  lease: string,
  chain: string,
  rows: ReturnType<typeof rowOf>[],
  drift: boolean,
  listedAt: string,
): Promise<void> {
  const [written] = await query(
    `with incoming as (
       select * from jsonb_to_recordset($2::text::jsonb) as t(${ROW_FIELDS})
     ),
     leased as (
       select source from syncs where source = $1 and lease = $3
       for update
     ),
     changed as (
       insert into tickets (${INSERTED})
       select ${INSERTED_FROM("incoming")} from incoming
       where exists (select 1 from leased)
       on conflict (id) do update set ${OVERWRITTEN}
       where ${LISTED_NEWER("$6::text::timestamptz")}
       returning id, synced_at
     ),
     -- The rows it wrote whose copy was missing, older or of another shape,
     -- as of the statement's start, which tickets still reads here: a
     -- change within the second counts, and a row that only took its
     -- record doesn't.
     missed as (
       select incoming.key, incoming.updated_at, changed.synced_at,
         ${TIMED} as timed
       from changed
       join incoming on incoming.id = changed.id
       left join tickets on tickets.id = changed.id
       -- On a copy no chain of pulls nor reconciliation filled, an issue
       -- it lacked is the backfill's, and no drift; one it held older
       -- still is.
       where (tickets.id is null and $4::boolean)
         or (tickets.id is not null
           and (tickets.updated_at < incoming.updated_at
           or ${ISSUE_CHANGED}))
     ),
     logged as (
       insert into ticket_log (source, key, path, kind, lag_seconds, chain)
       select $1, key, 'reconcile', 'missed',
         case when timed then ${LAG("updated_at")} end, $5
       from missed where exists (select 1 from leased)
     ),
     -- The keys listed, kept apart from the rows, which a delivery may drop
     -- before the chain ends, in the statement that logs them, so a run
     -- that stops leaves no missed row its chain didn't count as listed.
     stamped as (
       insert into reconcile_seen (source, chain, key)
       select $1, $5, incoming.key from leased cross join incoming
       on conflict do nothing
     )
     select exists (select 1 from leased) as held`,
    [source, JSON.stringify(rows), lease, drift, chain, listedAt],
  );
  if (!z.object({ held: z.boolean() }).parse(written).held) {
    throw new LeaseLost(source);
  }
}

// Ends a run: drops the rows found gone and logs them, records the run with
// the chain's counts, which the rows seen and the log since it began give,
// clears the chain once it is done, and gives the lease back.
async function finish(
  source: string,
  lease: string,
  {
    began,
    chain,
    backfill,
  }: { began: string; chain: string; backfill: boolean },
  gone: readonly string[],
  done: boolean,
): Promise<Reconciliation> {
  const [finished] = await query(
    `with leased as (
       select source from syncs where source = $1 and lease = $2 for update
     ),
     -- Each under its ticket's lock (drop_ticket), which logs it and
     -- keeps its tombstone, and keeps a row written since the chain began,
     -- as one delivered while GitHub was asked.
     dropped as (
       select dropped.dropped_key as key
       from leased
       cross join jsonb_array_elements_text($4::text::jsonb) as gone(key)
       cross join lateral drop_ticket($1 || '#' || gone.key, 'reconcile', $6,
         $3::text::timestamptz, null, null) as dropped
     ),
     counts as (
       select
         (select count(*) from reconcile_seen
          where source = $1 and chain = $6)::int as listed,
         -- Each issue once, though it changed between the 2 listings and
         -- was logged twice, a lag each.
         (select count(distinct key) from ticket_log
          where source = $1 and chain = $6 and kind = 'missed')::int
           as missed,
         ((select count(*) from ticket_log
           where source = $1 and chain = $6 and kind = 'gone')
          + (select count(*) from dropped))::int as gone
     ),
     recorded as (
       insert into reconciliations (source, listed, missed, gone, complete)
       select $1, listed, missed, gone, $5::boolean from counts
       where exists (select 1 from leased)
     ),
     -- A chain that ended forgets what it saw.
     forgotten as (
       delete from reconcile_seen
       where source = $1 and chain = $6 and $5::boolean
         and exists (select 1 from leased)
     ),
     released as (
       update syncs set lease = null, lease_until = null,
         reconcile_state = case when $5::boolean then null
           else reconcile_state end,
         reconcile_after = case when $5::boolean then null
           else reconcile_after end,
         reconcile_began = case when $5::boolean then null
           else reconcile_began end,
         reconcile_chain = case when $5::boolean then null
           else reconcile_chain end,
         reconcile_backfill = case when $5::boolean then null
           else reconcile_backfill end
       where source = $1 and exists (select 1 from leased)
     )
     select exists (select 1 from leased) as held, counts.* from counts`,
    [source, lease, began, JSON.stringify(gone), done, chain],
  );
  const counts = z
    .object({
      held: z.boolean(),
      listed: z.number().int(),
      missed: z.number().int(),
      gone: z.number().int(),
    })
    .parse(finished);
  if (!counts.held) throw new LeaseLost(source);
  return {
    source,
    listed: counts.listed,
    missed: counts.missed,
    gone: counts.gone,
    complete: done,
    backfill,
  };
}

// Drops an issue's row, as a delivery says GitHub deleted it, logs it
// gone, and keeps its tombstone, so no pull or later delivery that read it
// before writes it again. Gives whether the copy held it.
export async function dropTicket(
  source: string,
  key: string,
  // The delivered issue's body and version, which the tombstone keeps when
  // the copy has no row.
  delivered?: { body: string; updatedAt: string },
): Promise<boolean> {
  const rows = await query(
    `select dropped_key
     from drop_ticket($1, 'webhook', null, null, $2, $3::text::timestamptz)`,
    [
      idOf({ source, key }),
      delivered?.body ?? null,
      delivered?.updatedAt ?? null,
    ],
  );
  return rows.length > 0;
}

// How fresh the copy of a source is, for /admin/tickets: its size, beside
// WorkBot's requests, the median lag each path left it with over the last
// day, a reconciliation's being that of the rows it found missed, and the
// last day's latest reconciliation.
export async function copyFreshness(source: string): Promise<CopyFreshness> {
  const [row] = await query(`select ${FRESHNESS("$1", "$2")} as freshness`, [
    source,
    WORKBOT,
  ]);
  return z.object({ freshness: copyFreshnessSchema }).parse(row).freshness;
}

// copyFreshness's numbers as one jsonb object, on the parameters that name
// the source and WorkBot's own, so /admin/tickets reads them in the
// statement that reads its table (ticketsView).
const FRESHNESS = (source: string, workbot: string) => `jsonb_build_object(
  'issues', (select count(*)::int from tickets where source = ${source}),
  'requests', (select count(*)::int from tickets where source = ${workbot}),
  'lags', (select coalesce(jsonb_object_agg(path,
      jsonb_build_object('median', median, 'changes', changes)),
      '{}'::jsonb)
    from (select path,
            percentile_cont(0.5) within group (order by lag_seconds)
              as median,
            count(*)::int as changes
          from ticket_log
          where source = ${source} and kind <> 'gone'
            and lag_seconds is not null
            and logged_at > now() - interval '1 day'
          group by path) lags),
  'dropped', (select coalesce(jsonb_object_agg(path, drops), '{}'::jsonb)
    from (select path, count(*)::int as drops from ticket_log
          where source = ${source} and kind = 'gone'
            and logged_at > now() - interval '1 day'
          group by path) drops),
  'reconciliation', (select to_jsonb(latest) from (
      select to_char(reconciled_at at time zone 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "reconciledAt",
        listed, missed, gone, complete
      from reconciliations
      where source = ${source} and reconciled_at > now() - interval '1 day'
      order by reconciled_at desc, id desc limit 1) latest))`;

// A ticket's columns but its body, which a list leaves out.
const SUMMARY_COLUMNS = `id, source, key, title, state, assignee, labels,
  team, link, applied, to_char(updated_at at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt"`;
const COLUMNS = `body, ${SUMMARY_COLUMNS}`;

function parseTicket(row: Row): Ticket {
  return ticket.parse(row);
}

// Sources as a parameter: a list as JSON text, or null for every source.
export const IN_SOURCES = (n: number) =>
  `($${n}::text is null
    or source in (select jsonb_array_elements_text($${n}::text::jsonb)))`;

export const sourcesParam = (sources?: readonly string[]) =>
  sources ? JSON.stringify(sources) : null;

// The copy, the latest change first: the given sources' tickets, such as
// the configured repository's and WorkBot's own requests, or, given none,
// every source's, as when no system is configured and the page shows what
// was pulled before.
export async function listTickets(
  options: { sources?: readonly string[]; limit?: number } = {},
): Promise<Ticket[]> {
  const rows = await query(
    `select ${COLUMNS} from tickets where ${IN_SOURCES(1)}
     order by updated_at desc, id limit $2`,
    [sourcesParam(options.sources), options.limit ?? 200],
  );
  return rows.map(parseTicket);
}

// The most words a search takes.
const MAX_TERMS = 12;

// A search's words as patterns, each a parameter with its % and _
// escaped, so it matches as written, and the condition, on $1 to $n, that
// one of the columns holds each of them: a ticket's title or body, unless
// given others. Every word must match, so a search past MAX_TERMS is
// refused rather than searched for its first words only.
export function wordsOf(
  words: string,
  columns: readonly string[] = ["title", "body"],
): { patterns: string[]; holdsAll: string } {
  const terms = words
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
  if (terms.length > MAX_TERMS) {
    throw new Error(
      `Search with at most ${MAX_TERMS} words; this has ${terms.length}.`,
    );
  }
  const patterns = terms.map(
    (term) => `%${term.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`,
  );
  const holdsAll =
    patterns
      .map(
        (_, index) =>
          `(${columns.map((column) => `${column} ilike $${index + 1}`).join(" or ")})`,
      )
      .join(" and ") || "false";
  return { patterns, holdsAll };
}

// The tickets whose title or body holds every word, the latest change
// first: an exact search of the copy, with no call to the vendor, of the
// given sources' tickets, or every source's given none.
export async function findTickets(
  words: string,
  options: { sources?: readonly string[]; limit?: number } = {},
): Promise<Ticket[]> {
  const { patterns, holdsAll } = wordsOf(words);
  if (patterns.length === 0) return [];
  const n = patterns.length + 1;
  const rows = await query(
    `select ${COLUMNS} from tickets
     where ${IN_SOURCES(n)} and ${holdsAll}
     order by updated_at desc, id limit $${n + 1}`,
    [...patterns, sourcesParam(options.sources), options.limit ?? 10],
  );
  return rows.map(parseTicket);
}

// The given sources' tickets that hold every word, as findTickets finds
// them, up to the limit from each source, so many new requests never hide
// an older issue, and those sources' last pulls, in one statement, so the
// copy's age said beside the tickets is that of the copy they came from,
// though a pull commits while the search reads.
export async function searchCopy(
  words: string,
  options: { sources: readonly string[]; limit?: number },
): Promise<{ tickets: Ticket[]; syncs: TicketSync[] }> {
  const { patterns, holdsAll } = wordsOf(words);
  const n = patterns.length + 1;
  const [row] = await query(
    `select
       (select coalesce(jsonb_agg(t order by t.at desc, t.id), '[]'::jsonb)
        from (select ${COLUMNS}, updated_at as at,
                row_number() over (partition by source
                  order by updated_at desc, id) as place
              from tickets where ${IN_SOURCES(n)} and ${holdsAll}) t
        where t.place <= $${n + 1}) as tickets,
       (select coalesce(jsonb_agg(s order by s.source), '[]'::jsonb)
        from (select ${SYNC_COLUMNS} from syncs
              where ${IN_SOURCES(n)} and pulled_at is not null) s) as syncs`,
    [...patterns, sourcesParam(options.sources), options.limit ?? 10],
  );
  return z
    .object({ tickets: z.array(ticket), syncs: z.array(ticketSync) })
    .parse(row);
}

const SYNC_COLUMNS = `source, pulled, to_char(pulled_at at time zone 'UTC',
  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "pulledAt",
  resume_after is null as complete`;

// How often the scheduled pull runs (src/inngest/sync-tickets.ts), on the
// quarter hours of UTC.
const PULL_EVERY_MS = 15 * 60_000;

// Whether a pull of the source has run since the quarter hour began, as
// the scheduled one of that quarter would.
export async function pulledThisQuarter(source: string): Promise<boolean> {
  const last = await lastSync(source);
  const quarter = Math.floor(Date.now() / PULL_EVERY_MS) * PULL_EVERY_MS;
  return last !== undefined && Date.parse(last.pulledAt) >= quarter;
}

// A source's last pull, or undefined before its first.
export async function lastSync(
  source: string,
): Promise<TicketSync | undefined> {
  const [row] = await query(
    `select ${SYNC_COLUMNS} from syncs
     where source = $1 and pulled_at is not null`,
    [source],
  );
  return row && ticketSync.parse(row);
}

// An issue in a source's copy signed as a filing under a key, by its
// number, if one is: the copy keeps a ticket GitHub no longer lists, as
// one transferred away, and a dropped one's tombstone keeps its body, so
// a filing whose answer was lost can show here when the server no longer
// has it. Only a ticket changed since the given
// time counts, as a write since then was, and none of the numbers the
// server still listed, which the look ruled on itself. Every ticket that
// mentions the key is read, as only its signature line counts, and prose
// may name the key too.
export async function signedInCopy(
  source: string,
  key: string,
  options: { since: Date; except: readonly number[] },
): Promise<number | undefined> {
  const rows = await query(
    `select key, body from (
       select key, body, updated_at from tickets where source = $1
       union all
       select key, body, updated_at from ticket_tombstones where source = $1
     ) copied
     where body like $2 and updated_at >= $3::text::timestamptz
       and key not in (
         select value from jsonb_array_elements_text($4::text::jsonb))
     order by length(key), key`,
    [
      source,
      `%(${key.replace(/[\\%_]/g, (mark) => `\\${mark}`)}).%`,
      options.since.toISOString(),
      JSON.stringify(options.except.map(String)),
    ],
  );
  const found = rows
    .map((row) => z.object({ key: z.string(), body: z.string() }).parse(row))
    .find((row) => signedWith(row.body, "ticket", key));
  return found && Number(found.key);
}

// What /admin/tickets shows, in one statement, so the pulls it reports are
// those of the tickets it lists, though a pull commits while it reads: the
// newest tickets of the given sources, or of every source given none,
// without their bodies, how many the copy holds of them, and the last pull
// of each source it reads.
export async function ticketsView(
  options: {
    sources?: readonly string[];
    limit?: number;
    // The source whose freshness to read too, as copyFreshness gives it,
    // from the same moment as the table.
    freshness?: string;
  } = {},
): Promise<{
  tickets: TicketSummary[];
  total: number;
  syncs: TicketSync[];
  freshness: CopyFreshness | null;
}> {
  const [row] = await query(
    `select
       (select coalesce(jsonb_agg(t order by t.place), '[]'::jsonb)
        from (select ${SUMMARY_COLUMNS},
                row_number() over (order by updated_at desc, id) as place
              from tickets where ${IN_SOURCES(1)}
              order by updated_at desc, id limit $2) t) as tickets,
       (select count(*)::int from tickets where ${IN_SOURCES(1)}) as total,
       (select coalesce(jsonb_agg(s order by s.source), '[]'::jsonb)
        from (select ${SYNC_COLUMNS} from syncs
              where pulled_at is not null and ${IN_SOURCES(1)}) s) as syncs,
       case when $3::text is null then null
         else ${FRESHNESS("$3", "$4")} end as freshness`,
    [
      sourcesParam(options.sources),
      options.limit ?? 200,
      options.freshness ?? null,
      WORKBOT,
    ],
  );
  return z
    .object({
      tickets: z.array(ticketSummary),
      total: z.number().int(),
      syncs: z.array(ticketSync),
      freshness: copyFreshnessSchema.nullable(),
    })
    .parse(row);
}

// A write WorkBot made in a ticketing system: the ticket's number, and the
// link to what was written, the ticket or its comment.
export type Filing = { number: number; link: string };

export type FilingKind = "ticket" | "comment";

// The line every write of WorkBot's ends with, which names the assistant and
// the key, so anyone can find the write in the ticketing system by its key,
// and once can find a write whose result it never recorded.
export function signature(kind: FilingKind, key: string): string {
  // On one line, whatever the configured name holds, as the look reads a
  // line at a time.
  const name = customer.assistant.replace(/\s+/g, " ").trim();
  return `${kind === "ticket" ? "Filed" : "Posted"} by ${name} (${key}).`;
}

// Whether a text holds a signature line of that kind and key, whatever name
// it gives the assistant, so a write made before a rename is found, on any
// line, so one a person added to since is found too.
export function signedWith(
  text: string,
  kind: FilingKind,
  key: string,
): boolean {
  const verb = kind === "ticket" ? "Filed" : "Posted";
  return text
    .split("\n")
    .map((line) => line.trim())
    .some(
      (line) => line.startsWith(`${verb} by `) && line.endsWith(` (${key}).`),
    );
}

// Thrown by a write that never reached the ticketing system, such as one
// the person declined or whose connection failed, so once gives the key
// back without looking for it there. failed marks a failure, as a
// connection's, which the tool reports as one, from a write that rightly
// didn't happen, as one the person declined, which it reports as an answer.
export class NothingWritten extends Error {
  readonly failed: boolean;
  constructor(
    message: string,
    options?: { cause?: unknown; failed?: boolean },
  ) {
    super(message, options);
    this.name = "NothingWritten";
    this.failed = options?.failed ?? false;
  }
}

// Thrown by a write's check, just before it goes out, that finds its claim
// taken over by another call.
class ClaimLost extends Error {
  constructor() {
    super("Another call took this key's write over.");
    this.name = "ClaimLost";
  }
}

// Thrown by a look that stopped at its page limit: each later look starts
// from the same claim, over a window only longer, so it would stop there
// again, and only a person can settle the write.
export class LookExhausted extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LookExhausted";
  }
}

export type OnceResult =
  // Written now, or found in the ticketing system after a write that crashed
  // or lost its answer.
  | { status: "made" | "found"; filing: Filing }
  // Written before under the same key.
  | { status: "repeated"; filing: Filing }
  // Another write under the key is running.
  | { status: "in-flight" }
  // This call's write failed in a way that leaves it unknown whether it
  // went through, and the look after found nothing yet: the claim stays,
  // and the same key again settles it.
  | { status: "unknown"; reason: string }
  // A look for the write stopped at its limit, as every later one would:
  // the claim stays, for a person to settle.
  | { status: "unsettled"; reason: string };

// A claim with no result after this long is a write that crashed: no write
// runs this long, as a call is cut off after a minute (src/lib/mcp.ts).
export const STALE_CLAIM_MS = 5 * 60_000;

const FILING_COLUMNS = `number, link, target,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

const filingRow = z.object({
  number: z.number().int().positive().nullable(),
  link: z.string().nullable(),
  target: z.number().int().positive().nullable(),
  createdAt: z.iso.datetime(),
});

// What a write is once per: its ticketing system's source, as a key filed
// in one repository says nothing of another, its kind and its key.
export type FilingKey = { source: string; kind: FilingKind; key: string };

const IDENTITY = `source = $1 and kind = $2 and key = $3`;

const identity = ({ source, kind, key }: FilingKey) => [source, kind, key];

// Records a write's result on the claim the call looked at or made, by its
// attempt, and only while it has none: a call held up while another took
// the claim over and recorded leaves the other's result, and hears that it
// did. Says whether it recorded, the claim was taken, or the database
// failed.
async function record(
  claim: FilingKey,
  filing: Filing,
  attempt: string,
): Promise<"recorded" | "taken" | "unrecorded"> {
  try {
    const [row] = await query(
      `update filings set number = $4, link = $5
       where ${IDENTITY} and link is null
         and claimed_at = $6::text::timestamptz
       returning key`,
      [...identity(claim), filing.number, filing.link, attempt],
    );
    return row ? "recorded" : "taken";
  } catch {
    // The write is made whatever the database does, so the call still
    // answers with it; the claim stays without its result, and a later
    // call's look finds the write.
    return "unrecorded";
  }
}

// Gives the key back, if this call's claim still holds it: a call whose
// claim went stale and was taken over leaves the other's claim alone.
async function giveBack(claim: FilingKey, attempt: string) {
  await query(
    `delete from filings where ${IDENTITY} and link is null
       and claimed_at = $4::text::timestamptz`,
    [...identity(claim), attempt],
  );
}

// The record of a key's write, if it was claimed: the write's result once
// recorded, and whether a claim with none has gone stale. attempt names the
// claim, the time it was made or last taken over, to the microsecond, so a
// takeover can check it takes over the claim it looked at. It goes back as
// $n::text::timestamptz, so the server reads the text, whatever a driver
// does with a timestamptz parameter, as one through a JavaScript Date would
// lose the microseconds.
async function claimOf(claim: FilingKey) {
  const [row] = await query(
    `select ${FILING_COLUMNS}, claimed_at < now() - make_interval(secs => $4)
       as stale, claimed_at::text as attempt
     from filings where ${IDENTITY}`,
    [...identity(claim), STALE_CLAIM_MS / 1000],
  );
  return (
    row && {
      ...filingRow.parse(row),
      stale: row.stale === true,
      attempt: z.string().parse(row.attempt),
    }
  );
}

// What a call hears when another took the key between its look and its
// claim: the other's result, or that it is in flight.
async function settled(claim: FilingKey): Promise<OnceResult> {
  const found = await claimOf(claim);
  return found?.number && found.link
    ? { status: "repeated", filing: { number: found.number, link: found.link } }
    : { status: "in-flight" };
}

// Makes a write once per source, kind and key, as both the model and the
// workflow engine repeat calls. The key is claimed with an insert before
// the write, so of 2 calls at once only one writes, and the result is
// recorded after it; the same key again gets the recorded result, or hears
// that the write is in flight. Twice once can't trust its own record, and
// looks in the ticketing system first, with find, for what was made under
// the key since the first claim: a claim with no result after
// STALE_CLAIM_MS, a write that crashed, and a write that threw, which may
// have reached the system before it failed. Only when find comes back empty
// does it write.
//
// ask, the person's agreement, comes before the claim, so no claim waits
// on a person and goes stale while they read: a claim that went stale then
// could be taken over and written by another call, and written again after
// their yes. target, the ticket a comment goes on, is kept with the claim,
// so a later look searches where the first write went.
export async function once(
  claim: FilingKey,
  steps: {
    // held, called just before the write goes out, checks the claim is
    // still this call's.
    write: (held: () => Promise<void>) => Promise<Filing>;
    find: (since: Date, target: number | null) => Promise<Filing | undefined>;
    ask?: () => Promise<void>;
    target?: number;
  },
): Promise<OnceResult> {
  const { write, find } = steps;
  const target = steps.target ?? null;
  const existing = await claimOf(claim);
  if (existing?.number && existing.link) {
    return {
      status: "repeated",
      filing: { number: existing.number, link: existing.link },
    };
  }
  if (existing && !existing.stale) return { status: "in-flight" };
  if (existing) {
    // A look that fails, or can't finish, says nothing of the write before
    // it, which may have gone through: the claim stays, and the call hears
    // so, as after a write whose outcome is unknown, so it calls again with
    // the same key rather than another.
    let made: Filing | undefined;
    try {
      made = await find(new Date(existing.createdAt), existing.target);
    } catch (error) {
      return {
        status: error instanceof LookExhausted ? "unsettled" : "unknown",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    if (made) {
      if ((await record(claim, made, existing.attempt)) === "taken") {
        return settled(claim);
      }
      return { status: "found", filing: made };
    }
  }
  // A person who declines throws NothingWritten, with nothing claimed.
  await steps.ask?.();

  let since: Date;
  // This call's claim, by its claimed_at, as claimOf names it.
  let attempt: string;
  if (existing) {
    // Takes over the stale claim it looked for, unless another call took it
    // first: one that took it over since, wrote and crashed leaves a claim
    // stale again, whose write this call's look came too early to find.
    const [taken] = await query(
      `update filings set claimed_at = clock_timestamp(), target = $5
       where ${IDENTITY} and link is null
         and claimed_at = $6::text::timestamptz
         and claimed_at < now() - make_interval(secs => $4)
       returning claimed_at::text as attempt`,
      [...identity(claim), STALE_CLAIM_MS / 1000, target, existing.attempt],
    );
    if (!taken) return settled(claim);
    since = new Date(existing.createdAt);
    attempt = z.string().parse(taken.attempt);
  } else {
    const [claimed] = await query(
      `insert into filings (source, kind, key, target, claimed_at)
       values ($1, $2, $3, $4, clock_timestamp())
       on conflict do nothing
       returning ${FILING_COLUMNS}, claimed_at::text as attempt`,
      [...identity(claim), target],
    );
    if (!claimed) return settled(claim);
    since = new Date(filingRow.parse(claimed).createdAt);
    attempt = z.string().parse(claimed.attempt);
  }

  // Checks, just before the write goes out, that the claim is still this
  // call's, and renews it, by the clock when the statement runs, as now()
  // is when it began, and one that waited on a lock would stamp a claim
  // already stale: a call held up past STALE_CLAIM_MS between its
  // claim and its write, as by a suspended process, writes nothing once
  // another took the claim over. A process stopped between this check and
  // the call can still write twice; closing that would need the ticketing
  // system to take a fencing token.
  const held = async () => {
    // A database that fails here fails before the write goes out, so the
    // key is given back, as for a write that never started.
    const [renewed] = await query(
      `update filings set claimed_at = clock_timestamp()
       where ${IDENTITY} and link is null and claimed_at = $4::text::timestamptz
       returning claimed_at::text as attempt`,
      [...identity(claim), attempt],
    ).catch((cause: unknown) => {
      throw new NothingWritten(
        `WorkBot couldn't check its claim before writing: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause, failed: true },
      );
    });
    if (!renewed) throw new ClaimLost();
    attempt = z.string().parse(renewed.attempt);
  };

  let filing: Filing;
  try {
    filing = await write(held);
  } catch (error) {
    // Another call took the claim over before this write went out: this
    // one wrote nothing, and hears the other's result.
    if (error instanceof ClaimLost) return settled(claim);
    if (error instanceof NothingWritten) {
      await giveBack(claim, attempt);
      throw error;
    }
    // The write may have been made before it failed, and the server may
    // have it and not list it yet: after a timeout, a dropped connection,
    // or a tool error, which GitHub's server also returns for an upstream
    // timeout. So the claim stays, and turns stale for a later call to look
    // again; only a write that never started gives its key back, above.
    let exhausted: LookExhausted | undefined;
    const made = await find(since, target).catch((look: unknown) => {
      if (look instanceof LookExhausted) exhausted = look;
      return undefined;
    });
    if (made) {
      if ((await record(claim, made, attempt)) === "taken") {
        return settled(claim);
      }
      return { status: "found", filing: made };
    }
    // An answer, not a failure: a call told only that it failed could try
    // again under another key, and write twice.
    const reason = error instanceof Error ? error.message : String(error);
    return exhausted
      ? { status: "unsettled", reason: `${reason}; ${exhausted.message}` }
      : { status: "unknown", reason };
  }
  // A call held up while another took its claim over and recorded hears
  // the recorded result, the one the key returns from now on.
  if ((await record(claim, filing, attempt)) === "taken") return settled(claim);
  return { status: "made", filing };
}
