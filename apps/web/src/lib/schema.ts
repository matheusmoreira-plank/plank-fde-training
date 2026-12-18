// The database schema, as statements that src/lib/db.ts runs in order each
// time it opens the database. Every statement is idempotent, so the list can
// run on every start against any earlier state.
//
// Never edit a statement once it has shipped: a database that already ran it
// would not see the edit. Add each change as a new statement at the end.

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
];
