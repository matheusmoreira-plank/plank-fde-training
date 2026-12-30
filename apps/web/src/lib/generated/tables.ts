// Written by pnpm generate from content/entities/: don't edit it.
export const ENTITY_TABLES: readonly string[] = [
  `create table if not exists locations (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    "name" text not null check (length("name") <= 120),
    "city" text not null check (length("city") <= 80),
    "address" text check (length("address") <= 500),
    "kind" text not null default 'office' check ("kind" in ('office', 'warehouse', 'store')),
    "desks" double precision,
    "open" boolean not null default true,
    created_at timestamptz not null default now()
  )`,
  `create table if not exists vendors (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    "name" text not null check (length("name") <= 120),
    "email" text check (length("email") <= 254),
    "phone" text check (length("phone") <= 40),
    "category" text not null default 'supplies' check ("category" in ('supplies', 'services', 'software', 'facilities')),
    "preferred" boolean not null default false,
    created_at timestamptz not null default now()
  )`,
];
