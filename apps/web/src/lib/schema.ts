import { ENTITY_TABLES } from "@/lib/generated/tables";

// The database schema, as statements that src/lib/db.ts runs in order each
// time it opens the database. Every statement is idempotent, so the list can
// run on every start against any earlier state.
//
// Never edit a statement once it has shipped: a database that already ran it
// would not see the edit. Add each change as a new statement at the end.

// The lock a start takes to change a function or a trigger: every
// instance runs the schema when it starts, and 2 that replace one at once
// fail on the catalog's row. It ends with the statement's transaction.
const CATALOG_LOCK = `perform pg_advisory_xact_lock(hashtext('workbot schema'))`;

// The lock a ticket's drop and insert take turns on: one of 256 buckets
// of its id, within its source's own, so a statement that writes 10,000
// issues holds 256 locks at most. Many ids share a bucket, which
// serializes them for a moment; within a source only a pull and a
// reconciliation hold many, and their lease keeps them apart, and 2
// sources share no bucket, so no 2 statements wait on each other's. The
// bucket is the hash's last 8 bits, 0 to 255 for any hash, as abs() of
// the least integer overflows.
const TICKET_LOCK = (id: string) =>
  `hashtext(split_part(${id}, '#', 1)), hashtext(${id}) & 255`;

// A PL/pgSQL function, given its arguments and result and its body,
// installed under the lock, and replaced only when the body changed, so a
// start writes nothing.
function plpgsqlFunction(name: string, signature: string, body: string) {
  return `do $install$ begin
    ${CATALOG_LOCK};
    if not exists (select 1 from pg_proc
                   where proname = '${name}'
                     and pronamespace = current_schema()::regnamespace
                     and prosrc = $body$${body}$body$) then
      execute $create$create or replace function ${name}${signature}
        language plpgsql as $fn$${body}$fn$$create$;
    end if;
  end $install$`;
}

// A trigger's function, given its body.
function triggerFunction(name: string, body: string): string {
  return plpgsqlFunction(name, "() returns trigger", body);
}

// A row trigger that runs its own function, created under the lock once.
function rowTrigger(name: string, table: string, when: string): string {
  return `do $install$ begin
    ${CATALOG_LOCK};
    if not exists (select 1 from pg_trigger
                   where tgname = '${name}'
                     and tgrelid = '${table}'::regclass) then
      create trigger ${name} ${when} on ${table}
        for each row execute function ${name}();
    end if;
  end $install$`;
}

// A login as assigneesIn and authorIn in src/lib/unified.ts read one: a
// string, or an object's login when it is a string.
const loginOf = (person: string) => `case jsonb_typeof(${person})
  when 'string' then ${person} #>> '{}'
  when 'object' then case jsonb_typeof(${person} -> 'login')
    when 'string' then ${person} ->> 'login' end end`;

// An issue's assignees from its record, lower-cased and sorted as the code
// sorts them, and its author, lower-cased, or none.
const assigneesOf = (raw: string) => `coalesce((
  select jsonb_agg(person order by person collate "C")
  from (
    select lower(${loginOf("entry")}) as person
    from jsonb_array_elements(case jsonb_typeof(${raw} -> 'assignees')
      when 'array' then ${raw} -> 'assignees' else '[]'::jsonb end) entry
  ) people
  where person is not null), '[]'::jsonb)`;
const authorOf = (raw: string) =>
  `nullif(lower(${loginOf(`${raw} -> 'user'`)}), '')`;

export const schema: readonly string[] = [
  // seq records the order requests were filed in. Several requests can share
  // a created_at, because the embedded database's clock counts milliseconds.
  `create table if not exists requests (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    title text not null,
    details text not null default '',
    team text not null
      check (team in ('operations', 'finance', 'support', 'people', 'it')),
    priority text not null
      check (priority in ('low', 'normal', 'high', 'urgent')),
    status text not null default 'open'
      check (status in ('open', 'in_progress', 'done')),
    created_at timestamptz not null default now()
  )`,
  `create index if not exists requests_newest_first
    on requests (created_at desc, seq desc)`,
  // Notes WorkBot saves when someone asks it to remember something (the
  // save_note tool, src/lib/notes.ts).
  `create table if not exists notes (
    id bigint generated always as identity primary key,
    title text not null default '',
    body text not null check (length(body) between 1 and 4000),
    created_at timestamptz not null default now()
  )`,
  // What WorkBot remembers about each visitor (src/lib/memory.ts): lasting
  // facts a small model extracted from their conversations. The same sentence
  // twice is one memory, whatever its kind.
  `create table if not exists memories (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    visitor text not null,
    kind text not null check (kind in ('preference', 'entity', 'case')),
    text text not null check (length(text) between 1 and 300),
    created_at timestamptz not null default now(),
    unique (visitor, text)
  )`,
  // pgvector, for the knowledge base's embeddings (src/lib/knowledge.ts).
  `create extension if not exists vector`,
  // The knowledge base's chunks: one per ## section of a document, with its
  // document's title, so a search hit is a place a person could open. search
  // is the indexed form of its words; embedding, its meaning, when an
  // embedder indexed it (voyage-3.5 makes 1024 dimensions), and model, which
  // one. hash is the
  // document's, so a rebuild replaces only the documents that changed.
  `create table if not exists chunks (
    id bigint generated always as identity primary key,
    path text not null,
    section text not null,
    title text not null,
    heading text not null,
    position integer not null,
    body text not null,
    hash text not null,
    search tsvector generated always as (
      to_tsvector('english', title || ' ' || heading || ' ' || body)
    ) stored,
    embedding vector(1024),
    -- The model that made the embedding: a question's vector is compared
    -- only with vectors from the same model.
    model text,
    unique (path, position)
  )`,
  `create index if not exists chunks_search on chunks using gin (search)`,
  // The research analyst's reports on a request (src/lib/reports.ts): the
  // report, the findings it rests on, each with its source, and what the run
  // cost. A request's reports go with it.
  `create table if not exists reports (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    request_id uuid not null references requests (id) on delete cascade,
    report text not null,
    findings jsonb not null,
    dollars double precision not null check (dollars >= 0),
    created_at timestamptz not null default now()
  )`,
  // Recordings read on a request (src/lib/recordings.ts): the file's name,
  // its length, what the model saw in each frame and the timeline. The video
  // itself isn't kept. A request's recordings go with it.
  `create table if not exists recordings (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    request_id uuid not null references requests (id) on delete cascade,
    name text not null check (length(name) between 1 and 200),
    seconds double precision not null check (seconds >= 0),
    scenes jsonb not null,
    summary text not null,
    created_at timestamptz not null default now()
  )`,
  // Documents read into requests (src/lib/documents.ts): the kind, the file's
  // name, the record the model read, its confidence in each field, and the
  // fields under the threshold, for a person to check. A request's documents
  // go with it.
  `create table if not exists documents (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    request_id uuid not null references requests (id) on delete cascade,
    type text not null check (type in ('invoice', 'email', 'letter', 'job')),
    name text not null check (length(name) between 1 and 200),
    data jsonb not null,
    confidence jsonb not null,
    review jsonb not null,
    created_at timestamptz not null default now()
  )`,
  // The document inbox (src/lib/inbox.ts): each document given to the
  // approval workflow (src/inngest/document-approval.ts), with its bytes, so
  // each step reads the same file, and where its run is. The kind, the
  // record, the confidence and the fields to review arrive as the steps run,
  // and the request once it is filed. waiting_since is when it began to wait
  // for a reviewer, and decision and corrections are the reviewer's answer.
  // run_id is the run that claimed the document, and document_id the record
  // it kept on the request, so a second run or a repeated step files nothing
  // twice.
  `create table if not exists inbox (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    name text not null check (length(name) between 1 and 200),
    media_type text not null check (media_type in
      ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
    bytes bytea not null,
    uploader text,
    status text not null default 'received' check (status in ('received',
      'extracted', 'awaiting_review', 'stored', 'rejected', 'expired',
      'failed')),
    type text check (type in ('invoice', 'email', 'letter', 'job')),
    data jsonb,
    confidence jsonb,
    review jsonb not null default '[]',
    request_id uuid references requests (id) on delete set null,
    error text,
    waiting_since timestamptz,
    decision text check (decision in ('approve', 'reject')),
    corrections jsonb,
    run_id text,
    document_id uuid references documents (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create index if not exists inbox_newest_first
    on inbox (created_at desc, seq desc)`,
  // The outbox (src/lib/notify.ts): the messages a mail or chat integration
  // would send, to the reviewers, a team or the person who uploaded a
  // document, each with a link to what it is about. A key names a message
  // that must go once, so a step that runs again sends no second one.
  `create table if not exists notifications (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    key text unique,
    recipient text not null check (length(recipient) between 1 and 200),
    message text not null check (length(message) between 1 and 2000),
    link text,
    created_at timestamptz not null default now()
  )`,
  // When the run heard of a reviewer's answer (src/app/admin/inbox): null
  // while the answer waits on the row for the run to find it, as when the
  // event couldn't be sent.
  `alter table inbox add column if not exists review_sent_at timestamptz`,
  // One row per model call (src/lib/tracing.ts): who it was for (the tenant,
  // such as a visitor's id, api or workflow), what it was for (the name), the
  // prompt version, the model, its tokens, its cost and its time, and whether
  // it failed. No prompt or reply text, so the traces hold no personal data.
  // ms is null for a call timed only with others, as a terminal research run.
  `create table if not exists traces (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    time timestamptz not null default now(),
    tenant text not null check (length(tenant) between 1 and 200),
    name text not null check (length(name) between 1 and 200),
    prompt text,
    model text not null,
    input integer not null default 0 check (input >= 0),
    output integer not null default 0 check (output >= 0),
    cached integer not null default 0 check (cached >= 0),
    dollars double precision not null default 0 check (dollars >= 0),
    ms integer check (ms >= 0),
    ok boolean not null,
    error text check (length(error) <= 1000)
  )`,
  `create index if not exists traces_newest_first
    on traces (time desc, seq desc)`,
  // The prompts' versions (src/lib/prompts.ts): each name, such as
  // workbot/system, has numbered versions, and each version a share of the
  // traffic. The live shares add up to 100, and a new version starts at 0.
  `create table if not exists prompts (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 100),
    version integer not null check (version >= 1),
    text text not null check (length(text) between 1 and 20000),
    note text not null default '' check (length(note) <= 500),
    share integer not null default 0 check (share between 0 and 100),
    created_at timestamptz not null default now(),
    unique (name, version)
  )`,
  // A request's team comes from the customer's configuration
  // (content/customer.json), which the request model checks on every write
  // and read, so the database no longer names the first customer's 5 teams.
  `alter table requests drop constraint if exists requests_team_check`,
  // A copy of the customer's tickets (src/lib/tickets.ts), so WorkBot
  // searches a table rather than waiting on the vendor. id is the ticket's
  // place in its system, such as owner/repo#12, and source the system it
  // came from, such as github:owner/repo. A pull overwrites a ticket's row,
  // closures included, and deletes nothing.
  `create table if not exists tickets (
    id text primary key check (length(id) between 1 and 300),
    source text not null check (length(source) between 1 and 300),
    number integer not null check (number >= 1),
    title text not null,
    body text not null default '',
    state text not null check (state in ('open', 'closed')),
    assignee text,
    labels jsonb not null default '[]',
    link text not null,
    updated_at timestamptz not null,
    synced_at timestamptz not null default now()
  )`,
  `create index if not exists tickets_source_newest
    on tickets (source, updated_at desc)`,
  // Each source's pulls: when the last one ended, null before the first,
  // how many tickets it added or changed, and, for one that stopped at its
  // page or time limit, the cursor and the time it read from, for the next pull to
  // read on, with when its chain of pulls began. read_from is when the next
  // chain reads from.
  // lease is the running pull's id, so one pull runs at a time, and
  // lease_until when its claim lapses.
  `create table if not exists syncs (
    source text primary key check (length(source) between 1 and 300),
    pulled_at timestamptz,
    pulled integer not null default 0 check (pulled >= 0),
    resume_after text,
    resume_since timestamptz,
    read_from timestamptz,
    chain_began timestamptz,
    lease text,
    lease_until timestamptz
  )`,
  // The writes WorkBot made in a ticketing system, once per kind and key
  // (once in src/lib/tickets.ts): a row claims the key before the write, and
  // gets the ticket's number and link after it. created_at is the first
  // claim and claimed_at the latest attempt.
  `create table if not exists filings (
    kind text not null check (kind in ('ticket', 'comment')),
    key text not null check (length(key) between 1 and 200),
    number integer check (number >= 1),
    link text,
    created_at timestamptz not null default now(),
    claimed_at timestamptz not null default now(),
    primary key (kind, key)
  )`,
  // The ticket a comment goes on, kept with its claim, so a look for a
  // comment whose answer was lost searches the ticket it went to.
  `alter table filings add column if not exists target integer
    check (target >= 1)`,
  // A key is once per ticketing system: the same key in another repository
  // is another write. So a filing names its source, as a ticket does, and
  // the key is unique per source, not overall.
  `alter table filings add column if not exists source text not null
    default '' check (length(source) <= 300)`,
  `alter table filings drop constraint if exists filings_pkey`,
  `create unique index if not exists filings_source_kind_key
    on filings (source, kind, key)`,
  // Day 28: a ticket in one shape whatever its source (src/lib/unified.ts).
  // key names it in its source, an issue's number or a request's id; team
  // is who owns it; raw is the source's record as it came; and applied is
  // each change a rule made to it.
  `alter table tickets add column if not exists key text`,
  `alter table tickets add column if not exists team text`,
  `alter table tickets add column if not exists raw jsonb not null
    default '{}'::jsonb`,
  `alter table tickets add column if not exists applied jsonb not null
    default '[]'::jsonb`,
  // Day 27's pull, deployed while this is reviewed on a preview that shares
  // production's database, writes rows with a number and no key: this
  // trigger gives such a row the key and id its number makes, before the
  // insert's conflict check, so its upsert of an issue lands on the issue's
  // re-keyed row. That pull writes no record of the source, so a row it
  // inserts keeps the empty default, and one it changes, an issue whose
  // fields move with its record unchanged, is given an empty one: the next
  // pull reads every issue again. That pull checks an issue's version on
  // its own id, which no row has since the re-key, so it takes every issue
  // as newer: an update of an issue to an older version than its row's,
  // which this code never writes, is skipped. A request's row is WorkBot's
  // own, which that pull never writes, so it keeps its record. A later
  // statement drops it with the number.
  triggerFunction(
    "tickets_keyed",
    `
  begin
    if tg_op = 'INSERT' and new.key is null and new.number is not null then
      new.key := new.number::text;
      new.id := new.source || '#' || new.number;
    end if;
    if tg_op = 'UPDATE' and new.source like 'github:%'
       and new.updated_at < old.updated_at then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.source like 'github:%'
       and new.raw = old.raw
       and (new.title, new.body, new.state, new.assignee, new.labels,
            new.updated_at)
       is distinct from (old.title, old.body, old.state, old.assignee,
            old.labels, old.updated_at) then
      new.raw := '{}'::jsonb;
    end if;
    return new;
  end`,
  ),
  // Day 27's rows, keyed by an issue's number under the repository's name,
  // are keyed by their source and key, once: a row with no key yet takes
  // its number. The trigger goes on in the same statement, under a lock
  // that holds off every other writer, so no row Day 27's pull writes
  // between the two goes unkeyed. It runs until the key is required, as
  // the next statement makes it, so a start after that takes no lock. The
  // number column stays, nullable and unread, as previews share
  // production's database, whose deployed code still reads it until this
  // merges; a later statement drops it.
  `do $$ begin
    if exists (select 1 from information_schema.columns
               where table_schema = current_schema()
                 and table_name = 'tickets' and column_name = 'number')
       and exists (select 1 from information_schema.columns
               where table_schema = current_schema()
                 and table_name = 'tickets' and column_name = 'key'
                 and is_nullable = 'YES') then
      lock table tickets in access exclusive mode;
      create or replace trigger tickets_keyed before insert or update
        on tickets for each row execute function tickets_keyed();
      update tickets set key = number::text, id = source || '#' || number
        where key is null;
      alter table tickets alter column number drop not null;
    end if;
  end $$`,
  `alter table tickets alter column key set not null`,
  // Where a source's chain of pulls that reads every issue, as one that
  // gives each row its source's record does, stopped at a limit, and when
  // that chain began (src/lib/tickets.ts): its own checkpoint, apart from
  // the cursor, which Day 27's pull, deployed on the database previews
  // share, reads on from and moves without writing records, so such a
  // chain reads on from its own place, and reads again what that pull
  // wrote.
  `alter table syncs add column if not exists full_after text`,
  `alter table syncs add column if not exists full_began timestamptz`,
  // The people and companies WorkBot can reach, in one shape: a document's
  // sender, keyed by its email when it has one, so one seen twice is one
  // row, and a person on an issue, keyed by their login.
  `create table if not exists contacts (
    id text primary key check (length(id) between 1 and 500),
    source text not null check (length(source) between 1 and 300),
    key text not null check (length(key) between 1 and 300),
    name text not null,
    email text,
    phone text,
    company text,
    raw jsonb not null default '{}'::jsonb,
    applied jsonb not null default '[]'::jsonb,
    updated_at timestamptz not null default now()
  )`,
  // When a request last changed, set by a change of its status, so its
  // ticket has a version: a sync that read it before the change can't
  // write its older status over the newer one. A request filed before the
  // column takes its filing time, not the migration's; the default comes
  // first, so one Day 27 files meanwhile gets a time too.
  `alter table requests add column if not exists updated_at timestamptz`,
  `alter table requests alter column updated_at set default now()`,
  // Once, while the column may be null, so a start after it scans nothing,
  // and under a lock taken first, so 2 starts at once, or a start and Day
  // 27's change of a status, never each hold the table while the other
  // waits to alter it.
  `do $$ begin
    if exists (select 1 from information_schema.columns
               where table_schema = current_schema()
                 and table_name = 'requests' and column_name = 'updated_at'
                 and is_nullable = 'YES') then
      lock table requests in access exclusive mode;
      update requests set updated_at = created_at where updated_at is null;
      alter table requests alter column updated_at set not null;
    end if;
  end $$`,
  // A change that doesn't move updated_at itself, as Day 27's change of
  // status, deployed on the database previews share, makes, gets a version
  // later than the last, as updateRequestStatus gives one: else 2 reads on
  // either side of it would share a version.
  triggerFunction(
    "requests_versioned",
    `
  begin
    if new.updated_at = old.updated_at
       and (new.title, new.details, new.team, new.priority, new.status)
       is distinct from (old.title, old.details, old.team, old.priority,
            old.status) then
      new.updated_at := greatest(now(), old.updated_at + interval '1 microsecond');
    end if;
    return new;
  end`,
  ),
  rowTrigger("requests_versioned", "requests", "before update"),
  // The mappings into the one shape read the requests and the documents a
  // batch at a time, in the order they were filed (src/lib/tickets.ts and
  // src/lib/contacts.ts), so each batch starts at its place in an index.
  `create index if not exists requests_seq on requests (seq)`,
  `create index if not exists documents_seq on documents (seq)`,
  // A pull asks whether a source has a row still without its record, so
  // the rows that have none are indexed by source, and the answer reads
  // no record once every row has its own.
  `create index if not exists tickets_unfilled on tickets (source)
    where raw = '{}'::jsonb`,
  // How far behind each path left the copy (src/lib/tickets.ts): a row per
  // change the pull, a webhook or the nightly reconciliation wrote, with
  // its lag in seconds, the time since the issue changed, and a row per
  // drift the reconciliation found, missed (the copy had the issue older,
  // or not at all) or gone (the copy held one GitHub no longer lists).
  // Seconds, as a backfill's issues can be years old.
  `create table if not exists ticket_log (
    id bigint generated always as identity primary key,
    source text not null,
    key text not null,
    path text not null check (path in ('pull', 'webhook', 'reconcile')),
    kind text not null check (kind in ('change', 'missed', 'gone')),
    lag_seconds integer check (lag_seconds >= 0),
    logged_at timestamptz not null default now(),
    -- The reconciliation's chain a missed or gone row was found by.
    chain text
  )`,
  `create index if not exists ticket_log_recent
    on ticket_log (source, path, logged_at desc)`,
  // Each reconciliation: how many issues GitHub listed, how many it found
  // missed and gone, and whether it read them all, as one stopped at its
  // time limit drops no row.
  `create table if not exists reconciliations (
    id bigint generated always as identity primary key,
    source text not null,
    listed integer not null,
    missed integer not null,
    gone integer not null,
    complete boolean not null,
    reconciled_at timestamptz not null default now()
  )`,
  `create index if not exists reconciliations_recent
    on reconciliations (source, reconciled_at desc)`,
  // A reconciliation is a chain of runs, each stopped at its time limit:
  // where it has read to, the state it lists (OPEN, CLOSED, RECENT, the
  // issues changed since it began, or VERIFY once
  // every issue is listed and the rows it didn't see are checked one by
  // one), the cursor in it, when the chain began and its id; and the keys
  // each chain saw GitHub list, apart from the rows, which a delivery may
  // drop meanwhile, so a chain spread over runs knows what it read, by its
  // id rather than by a time another chain could share.
  `alter table syncs add column if not exists reconcile_state text
    check (reconcile_state in ('OPEN', 'CLOSED', 'RECENT', 'VERIFY'))`,
  `alter table syncs add column if not exists reconcile_after text`,
  `alter table syncs add column if not exists reconcile_began timestamptz`,
  `alter table syncs add column if not exists reconcile_chain text`,
  // Whether the chain began on a copy no chain of pulls had filled, kept
  // to its end, so its counts keep one meaning though a pull fills the
  // copy while it runs.
  `alter table syncs add column if not exists reconcile_backfill boolean`,
  `create table if not exists reconcile_seen (
    source text not null,
    chain text not null,
    key text not null,
    primary key (source, chain, key)
  )`,
  // An issue GitHub deleted, or moved to another repository, which no
  // write brings back: GitHub never gives its number to another issue, so
  // a pull or a delivery that read it before the deletion landed writes
  // nothing.
  `create table if not exists ticket_tombstones (
    id text primary key,
    dropped_at timestamptz not null default now(),
    -- The dropped row's source, key, body and version, as a filing's
    -- signature, which a lost answer is looked up by, outlives a move
    -- (signedInCopy); none when the copy had no row.
    source text,
    key text,
    body text,
    updated_at timestamptz
  )`,
  // The logins of a ticket's assignees, lower-cased and sorted, and of its
  // author, lower-cased, for the copy's version check, which the shape's
  // first assignee alone can't do, as a second assignee or a renamed
  // author changes no time (assigneesIn and authorIn in
  // src/lib/unified.ts): added once, with each row's taken from its
  // record, in the order the code sorts them, so the first check after it
  // finds no change where none was made. After it, tickets_people derives
  // both from the record on every write, as the older pulls on the
  // database previews share write neither.
  `do $$ begin
    -- Under the schema's lock, so 2 starts at once take turns, and the
    -- second finds the column the first added.
    ${CATALOG_LOCK};
    if not exists (select 1 from information_schema.columns
                   where table_schema = current_schema()
                     and table_name = 'tickets'
                     and column_name = 'assignees') then
      alter table tickets add column assignees jsonb not null
        default '[]'::jsonb;
      update tickets set assignees = ${assigneesOf("raw")};
      alter table tickets add column author text;
      update tickets set author = ${authorOf("raw")};
    end if;
  end $$`,
  // An issue's author and assignees, from its record, on every insert and
  // update, as assigneesIn and authorIn give them, so a writer that
  // doesn't set them leaves them right beside its record: WB-113's pull,
  // on the database previews share, writes a whole record and neither.
  // Day 27's changes empty the record (tickets_keyed, which runs first, as
  // a row's triggers run in their names' order), and leave neither. A
  // request has neither.
  triggerFunction(
    "tickets_people",
    `
  begin
    if new.source not like 'github:%' then
      return new;
    end if;
    new.assignees := ${assigneesOf("new.raw")};
    new.author := ${authorOf("new.raw")};
    return new;
  end`,
  ),
  rowTrigger("tickets_people", "tickets", "before insert or update"),
  // A drop and an insert of one ticket take turns on a lock of the
  // ticket's, each reading only after it holds it: a statement's check
  // reads the moment the statement began, so a drop committed while an
  // insert ran would go unseen, and leave a row beside its tombstone. The
  // trigger runs on every insert, Day 27's too, after tickets_keyed gives
  // the row its id, and skips a row whose issue was dropped. The lock is
  // one of 256 the ids share (TICKET_LOCK), so a pull of 10,000 issues
  // holds 256 at most, within any lock table.
  triggerFunction(
    "tickets_tombstoned",
    `
  begin
    -- Only an issue is ever dropped, so a request takes no lock.
    if new.source not like 'github:%' then
      return new;
    end if;
    perform pg_advisory_xact_lock(${TICKET_LOCK("new.id")});
    if exists (select 1 from ticket_tombstones where id = new.id) then
      return null;
    end if;
    -- When the write lands, after the lock, not when its transaction
    -- began, which now() gives: a write that waited on the lock carries
    -- the time a reconciliation's drop compares (an update takes it too,
    -- through excluded).
    new.synced_at := clock_timestamp();
    return new;
  end`,
  ),
  rowTrigger("tickets_tombstoned", "tickets", "before insert"),
  // Drops a ticket, as a delivery or a reconciliation says GitHub no
  // longer has it: under the ticket's lock, it keeps its tombstone, even
  // with no row in the copy yet, deletes the row and logs it gone. A row
  // written since the given time, as one delivered while GitHub was
  // asked, is kept, with no tombstone. With no row, the tombstone keeps
  // the body and version given, a delivery's, so a filing's signature
  // outlives a move that arrives before the issue does.
  plpgsqlFunction(
    "drop_ticket",
    `(target text, by_path text, by_chain text, written_before timestamptz,
      given_body text, given_at timestamptz)
      returns table (dropped_source text, dropped_key text)`,
    `
  declare
    dropped_body text;
    dropped_at timestamptz;
    held boolean;
  begin
    perform pg_advisory_xact_lock(${TICKET_LOCK("target")});
    if written_before is not null and exists (
      select 1 from tickets
      where tickets.id = target and tickets.synced_at >= written_before
    ) then
      return;
    end if;
    delete from tickets where tickets.id = target
      returning tickets.source, tickets.key, tickets.body, tickets.updated_at
      into dropped_source, dropped_key, dropped_body, dropped_at;
    held := found;
    if not held and given_body is not null then
      dropped_source := split_part(target, '#', 1);
      dropped_key := split_part(target, '#', 2);
      dropped_body := given_body;
      dropped_at := given_at;
    end if;
    insert into ticket_tombstones (id, source, key, body, updated_at)
      values (target, dropped_source, dropped_key, dropped_body, dropped_at)
      -- What a tombstone holds stays, as a redelivery's body may lack the
      -- signature the copy's had: only what it lacks is filled.
      on conflict (id) do update set
        source = coalesce(ticket_tombstones.source, excluded.source),
        key = coalesce(ticket_tombstones.key, excluded.key),
        body = coalesce(ticket_tombstones.body, excluded.body),
        updated_at = coalesce(ticket_tombstones.updated_at,
          excluded.updated_at);
    if held then
      insert into ticket_log (source, key, path, kind, chain)
        values (dropped_source, dropped_key, by_path, 'gone', by_chain);
      return next;
    end if;
  end`,
  ),
  // A chain's counts read its own log rows, by source, chain and kind,
  // so finishing a run reads that chain's drift, not every change logged.
  `create index if not exists ticket_log_chain
    on ticket_log (source, chain, kind) where chain is not null`,
  // The fields the rules flagged on a document for a person, with each
  // flag's team and reason (src/lib/rules.ts): those a path that files at
  // once raised when it kept the document for a reviewer (holdForReview),
  // and those the inbox's run raised itself. The run asks a reviewer
  // whenever the row holds one, so a second reading never files a document
  // a first one held.
  `alter table inbox add column if not exists held jsonb not null
    default '[]'::jsonb`,
  // Which round of review a document is in: a correction that raises a
  // flag the reviewer wasn't shown reopens its review, as round 2, and an
  // answer counts only for the round its form showed.
  `alter table inbox add column if not exists review_round integer not null
    default 1`,
  // The changes the invoice rules made to a document's record, each round's
  // (src/lib/rules.ts), as its audit: a field they added to the ones to
  // check, apart from those the reader doubted.
  `alter table inbox add column if not exists applied jsonb not null
    default '[]'::jsonb`,
  // The cache of reads from sources WorkBot doesn't copy, such as public
  // pages (src/lib/cache.ts): an entry per tenant and key, with when it was
  // fetched, when it stops being served at all, and until when a refresh
  // of it, once stale, holds it, so 2 reads don't both refresh it. It is
  // keyed by the key's SHA-256, as a key such as an address has no length
  // limit and an index entry has one.
  `create table if not exists cache_entries (
    tenant text not null,
    digest text not null,
    key text not null,
    value jsonb not null,
    fetched_at timestamptz not null,
    stale_until timestamptz not null,
    refreshing_until timestamptz,
    primary key (tenant, digest)
  )`,
  `create index if not exists cache_entries_expired
    on cache_entries (stale_until)`,
  // Each read of the cache, as a hit, stale or a miss, with the age of the
  // entry it found, or null for none: its key's source, such as page, and
  // not the key, as an address can hold what its reader typed. A read
  // deletes the lines past a week.
  `create table if not exists cache_reads (
    id bigint generated always as identity primary key,
    tenant text not null,
    source text not null,
    outcome text not null check (outcome in ('hit', 'stale', 'miss')),
    age_seconds integer check (age_seconds >= 0),
    read_at timestamptz not null default now()
  )`,
  `create index if not exists cache_reads_recent on cache_reads (read_at desc)`,
  // The generated entities' tables (content/entities/, pnpm generate),
  // last: each is created if missing, and none depends on another.
  ...ENTITY_TABLES,
  // The people and services who sign in (src/lib/auth.ts), each with a
  // role: a viewer reads, an agent also acts, an admin also administers.
  `create table if not exists users (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 120),
    kind text not null default 'person' check (kind in ('person', 'service')),
    role text not null check (role in ('viewer', 'agent', 'admin')),
    created_at timestamptz not null default now()
  )`,
  // Their keys, stored as a hash and shown once, each revocable, so a
  // second key works beside the first while a service moves to it.
  `create table if not exists keys (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users (id) on delete cascade,
    hash text not null unique,
    last4 text not null,
    created_at timestamptz not null default now(),
    used_at timestamptz,
    revoked_at timestamptz
  )`,
  // A browser's sessions, each from a key, ending with its key's revocation
  // or its expiry; the token is stored as a hash too.
  `create table if not exists sessions (
    id uuid primary key default gen_random_uuid(),
    key_id uuid not null references keys (id) on delete cascade,
    hash text not null unique,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
  )`,
  // A person's integration tokens, sealed at rest (src/lib/credentials.ts),
  // with the fingerprint of the key that sealed each, for a reseal.
  `create table if not exists credentials (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users (id) on delete cascade,
    provider text not null check (provider in ('github')),
    sealed text not null,
    fingerprint text not null,
    created_at timestamptz not null default now(),
    revoked_at timestamptz
  )`,
  // Day 31: how each document reached the model (route in
  // src/lib/extract.ts), null for one read before; contracts as a kind of
  // document; and Word files in the inbox. A check is widened only once,
  // so a start that finds it widened takes no lock on the table.
  `alter table documents add column if not exists path text
    check (path in ('text', 'file'))`,
  `do $$
  begin
    if not exists (select 1 from pg_constraint
      where conname = 'documents_type_check'
        and pg_get_constraintdef(oid) like '%contract%') then
      alter table documents drop constraint if exists documents_type_check,
        add constraint documents_type_check check (type in ('invoice',
          'email', 'letter', 'job', 'contract'));
    end if;
    if not exists (select 1 from pg_constraint
      where conname = 'inbox_type_check'
        and pg_get_constraintdef(oid) like '%contract%') then
      alter table inbox drop constraint if exists inbox_type_check,
        add constraint inbox_type_check check (type in ('invoice', 'email',
          'letter', 'job', 'contract'));
    end if;
    if not exists (select 1 from pg_constraint
      where conname = 'inbox_media_type_check'
        and pg_get_constraintdef(oid) like '%wordprocessingml%') then
      alter table inbox drop constraint if exists inbox_media_type_check,
        add constraint inbox_media_type_check check (media_type in
          ('application/pdf', 'image/png', 'image/jpeg', 'image/webp',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
    end if;
  end $$`,
  // A spreadsheet's file, kept so each question loads it into a sandbox of
  // its own (src/lib/sheets.ts), with what reading it found: its rows, its
  // columns with their types, and its totals against its rows. Kept for
  // the retention window (content/defaults.json).
  `create table if not exists sheets (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    name text not null check (length(name) between 1 and 200),
    bytes bytea not null,
    row_count integer not null,
    columns jsonb not null,
    totals jsonb not null,
    uploader text,
    created_at timestamptz not null default now()
  )`,
  // Day 32: one store of conversations behind every channel
  // (src/lib/history.ts). person is who owns it: user:<id>, visitor:<id>,
  // or a channel's sender who never linked, such as whatsapp:+15105550142.
  // Its messages are UI messages, each marked with the channel it came by.
  `create table if not exists conversations (
    id uuid primary key,
    person text not null,
    messages jsonb not null default '[]',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  // A one-time code that links a sender on another channel to a person
  // and their conversation (src/lib/channels.ts): its SHA-256, valid 10
  // minutes and used once.
  `create table if not exists link_codes (
    hash text primary key,
    person text not null,
    conversation uuid not null,
    expires_at timestamptz not null,
    used_at timestamptz,
    created_at timestamptz not null default now()
  )`,
  // Each sender on each channel: the person behind it, the conversation it
  // continues, when it last wrote, which opens WhatsApp's 24-hour window,
  // and whether it sent STOP.
  `create table if not exists channels (
    channel text not null check (channel in ('sms', 'whatsapp', 'slack')),
    address text not null,
    person text not null,
    conversation uuid not null,
    last_inbound_at timestamptz,
    opted_out boolean not null default false,
    linked_at timestamptz,
    created_at timestamptz not null default now(),
    primary key (channel, address)
  )`,
  // Each reply a channel sends (src/lib/outbound.ts), keyed by the message
  // it answers, so a retry never queues it twice, with the provider's id
  // once the provider took it, so it is never sent twice, and the
  // provider's word on it.
  `create table if not exists outbound (
    id uuid primary key default gen_random_uuid(),
    key text not null unique,
    channel text not null check (channel in ('sms', 'whatsapp', 'slack')),
    address text not null,
    body text not null,
    status text not null default 'queued' check (status in ('queued',
      'accepted', 'sent', 'delivered', 'undelivered', 'failed')),
    provider_id text unique,
    template text,
    error text,
    attempts integer not null default 0,
    -- A send in flight holds the message until then, so 2 sends at once
    -- never both reach the provider.
    sending_until timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  // The Chat SDK's state (src/lib/chat-state.ts): the threads it follows,
  // a lock per thread, deduplication keys, lists and queues, each a key
  // with a value and an expiry, kept apart by customer like every table.
  `create table if not exists chat_state (
    key text primary key,
    value jsonb not null,
    expires_at timestamptz
  )`,
  // Day 33: the documents API keeps pasted text and a page's address in the
  // inbox beside files, for the workflow to read.
  `do $$
  begin
    if not exists (select 1 from pg_constraint
      where conname = 'inbox_media_type_check'
        and pg_get_constraintdef(oid) like '%text/uri-list%') then
      alter table inbox drop constraint if exists inbox_media_type_check,
        add constraint inbox_media_type_check check (media_type in
          ('application/pdf', 'image/png', 'image/jpeg', 'image/webp',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
           'text/plain', 'text/uri-list'));
    end if;
  end $$`,
  // A job that gave up (src/lib/dead-letters.ts): which function or
  // consumer, whose work it was, the event to send back and the error. It
  // is sent back once, by an admin.
  `create table if not exists dead_letters (
    id uuid primary key default gen_random_uuid(),
    source text not null,
    owner text,
    event jsonb not null,
    error text not null,
    created_at timestamptz not null default now(),
    sent_back_at timestamptz,
    sent_back_by text
  )`,
  // Domain events (src/lib/events.ts), each with the transaction that
  // wrote it, so a consumer reads only what every earlier transaction has
  // committed, in transaction order: ids are handed out before commit, so 2
  // requests filed at once can commit out of order.
  `create table if not exists events (
    id bigint generated always as identity primary key,
    topic text not null,
    version integer not null,
    key text not null,
    payload jsonb not null,
    xid xid8 not null default pg_current_xact_id(),
    created_at timestamptz not null default now()
  )`,
  `create index if not exists events_order on events (xid, id)`,
  // Each consumer's position, and the tries of an event that failed.
  // A consumer's position is its customer's: on a database 2 customers
  // share, each has its own, as its events are its own.
  `create table if not exists event_offsets (
    customer text not null
      default nullif(current_setting('app.customer', true), ''),
    consumer text not null,
    xid xid8 not null default '0',
    id bigint not null default 0,
    updated_at timestamptz not null default now(),
    primary key (customer, consumer)
  )`,
  `create table if not exists event_attempts (
    consumer text not null,
    event_id bigint not null,
    attempts integer not null default 0,
    error text,
    primary key (consumer, event_id)
  )`,
  // Every request, however it is filed, writes its request.created event
  // in the same transaction as the request: an outbox, so the event is
  // never lost and never invented.
  `create or replace function workbot_request_created() returns trigger
   language plpgsql as $$
   begin
     insert into events (topic, version, key, payload)
     values ('request.created', 1, new.id::text, jsonb_build_object(
       'id', new.id, 'title', new.title, 'team', new.team,
       'priority', new.priority, 'status', new.status));
     return new;
   end $$`,
  `create or replace trigger requests_created after insert on requests
   for each row execute function workbot_request_created()`,
  // A chat reply's stream, kept in parts as it is written
  // (src/lib/resumable.ts), so a page reloaded mid-reply replays it.
  `create table if not exists stream_parts (
    stream uuid not null,
    conversation text not null,
    seq integer not null,
    chunk text not null,
    done boolean not null default false,
    created_at timestamptz not null default now(),
    primary key (stream, seq)
  )`,
  `create index if not exists stream_parts_conversation
    on stream_parts (conversation, created_at)`,
  // The signed-in user who uploaded a document on the inbox (Day 37),
  // beside the visitor its run tells, so the inbox and Jobs name them.
  `alter table inbox add column if not exists uploaded_by text`,
  // What the answer engines cite for each buyer question (Day 38,
  // src/lib/citations.ts): a row per assistant, question and form, per run.
  `create table if not exists citations (
    id uuid primary key default gen_random_uuid(),
    run text not null,
    assistant text not null,
    model text not null,
    slug text not null,
    form text not null check (form in ('branded', 'unbranded')),
    question text not null,
    ours boolean not null,
    sources jsonb not null default '[]'::jsonb,
    opening text not null default '',
    error text,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists citations_run on citations (run, created_at)`,
  `create unique index if not exists citations_once
    on citations (run, assistant, slug, form)`,
  // The addresses outreach never writes to again (Day 38,
  // src/lib/outreach.ts): every send checks here first.
  `create table if not exists suppressions (
    id uuid primary key default gen_random_uuid(),
    address text not null,
    reason text not null check (reason in ('unsubscribed', 'bounced',
      'complained')),
    created_at timestamptz not null default now()
  )`,
];

// Every table's customer, kept apart by Postgres (Day 30), applied by the
// owner after the schema, on each start, so a table added later is covered
// with no statement of its own. The app queries as workbot_app, a role that
// owns nothing and bypasses nothing (src/lib/db.ts), with app.customer set
// to the deployment's customer. Each table gets a customer column that
// defaults to it, rows written before it take the deployment's, and one
// policy lets a query see and write only its customer's rows. An empty or
// missing app.customer is no customer, which the policy matches no row
// for. The policies are enabled, not forced: the owner, which applies the
// schema, isn't bound, as a deployment of the code before them still
// queries as the owner on the shared preview database. The column is
// customer, as traces' and the cache's tenant already names the caller.
export function separation(customer: string): string[] {
  if (!/^[a-z0-9-]+$/.test(customer)) {
    throw new Error(`"${customer}" isn't a customer's id.`);
  }
  const current = `nullif(current_setting(''app.customer'', true), '''')`;
  return [
    `do $$
    begin
      ${CATALOG_LOCK};
      if not exists (select 1 from pg_roles where rolname = 'workbot_app') then
        create role workbot_app nologin;
      end if;
      -- Postgres 16 and later give a role's creator admin over it but not
      -- the right to set it, so the owner grants itself that right, with
      -- no inheriting: it acts as the role only when a query asks.
      if not pg_has_role(current_user, 'workbot_app', 'SET') then
        grant workbot_app to current_user with set true, inherit false;
      end if;
    end $$`,
    `grant usage on schema public to workbot_app`,
    `grant select, insert, update, delete on all tables in schema public
      to workbot_app`,
    `grant usage, select, update on all sequences in schema public
      to workbot_app`,
    `do $$
    declare
      t record;
    begin
      ${CATALOG_LOCK};
      for t in
        select tablename from pg_tables where schemaname = 'public'
      loop
        execute format('alter table %I add column if not exists customer
          text default ${current}', t.tablename);
        execute format('update %I set customer = %L where customer is null',
          t.tablename, '${customer}');
        execute format('alter table %I enable row level security',
          t.tablename);
        if not exists (
          select 1 from pg_policies
          where schemaname = 'public' and tablename = t.tablename
            and policyname = 'customer_rows'
        ) then
          execute format('create policy customer_rows on %I
            using (customer = ${current})
            with check (customer = ${current})', t.tablename);
        end if;
      end loop;
    end $$`,
  ];
}
