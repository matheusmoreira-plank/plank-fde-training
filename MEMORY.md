# MEMORY — <PROJECT NAME>

<!--
  Layer 1 (Memory), companion to AGENTS.md. Two differences:
  - AGENTS.md = stable operating manual (how things ARE).
  - MEMORY.md = APPEND-ONLY log of things we LEARNED the hard way (what BIT us).

  Why a separate failure log? Because the most expensive mistakes are the ones
  the team repeats. Encoding them here means an agent reads "we tried X, it broke
  prod, do Y instead" before it re-discovers it at 2am. Keep entries short and
  dated. Never delete — strike through if superseded.

  Loaded into context like AGENTS.md. Reference entries from AGENTS.md with [[anchors]].
-->

## Decisions (ADR-lite)

<!-- One line per architectural decision. Link to a full ADR if one exists. -->

- `YYYY-MM-DD` — TODO decision and the one-line reason. (e.g. "Chose Postgres row-level security over app-layer auth checks — single source of truth.")

## Failure log (what bit us — do not repeat)

<!-- The highest-value section. Each entry: what happened → root cause → the rule now. -->

- `YYYY-MM-DD` — **What broke:** TODO. **Root cause:** TODO. **Rule now:** TODO.
  <!-- e.g. "What broke: a migration locked the users table for 40s in prod.
       Root cause: ALTER on a 20M-row table without CONCURRENTLY.
       Rule now: all index changes use CREATE INDEX CONCURRENTLY; never in a txn." -->

## Sharp edges / gotchas

<!-- Non-fatal but time-wasting. The 'oh, THAT's why' list. -->

- TODO (e.g. "Local Supabase resets seed data on `db reset`; re-run `pnpm seed`.")

## Performance / cost notes

<!-- Hard-won numbers worth remembering. -->

- TODO (e.g. "The /search endpoint N+1s if you don't `.preload(:tags)` — 200ms → 12ms.")
