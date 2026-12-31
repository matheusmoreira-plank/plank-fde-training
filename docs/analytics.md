# Analytics: a semantic layer, its tests, and an analyst that shows its SQL

Day 39. How WorkBot measures its own use with numbers a person can check.
D30 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md)
records the decision.

## The stack, sized to the data

| Part                    | The curriculum's       | WorkBot's today                                                                  | Why                                                                                        |
| ----------------------- | ---------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Operational truth       | Postgres               | Postgres                                                                         | Where the requests, documents and traces already live                                      |
| Where the analytics run | ClickHouse             | DuckDB in memory: Day 31's locked sandbox, now loading any tables (`withTables`) | 2 tenants and about 10,300 rows: a column store's speed is invisible, and its upkeep isn't |
| Metric definitions      | dbt, or the equivalent | SQL files in `content/analytics/metrics/`, versioned with the code               | One definition each, which the report, the analyst and the tests read                      |
| Data tests              | dbt's tests            | SQL files in `content/analytics/tests/`, each a query that must return no rows   | dbt's convention, without dbt                                                              |
| Dashboards              | Metabase               | `pnpm analytics report`, and `/admin/growth` for the growth numbers              | One reader today, an engineer; Metabase comes with the first person who isn't              |
| Notebooks               | Hex                    | None                                                                             | No analyst yet who needs SQL beside prose                                                  |

- **The sandbox's locks:** no files, no network, no extensions, its
  configuration locked, 512 MB of memory, one SELECT at a time, and each
  query stopped after its time limit.
- **What would make a warehouse worth running:**
  - **Scale:** events in the tens of millions, where a query takes
    seconds in memory.
  - **Concurrency:** many people querying at once.
  - **Freshness:** Day 33's event stream to ingest continuously, rather
    than a nightly copy.
- **Moving then:** ClickHouse would ingest the `events` table and a
  nightly copy of the operational tables, and Metabase would read it and
  Postgres. The metric files move as written: they use standard SQL
  (`date_trunc`, `count(distinct …)`, CTEs), which ClickHouse runs with
  `toStartOfWeek` in place of `date_trunc('week', …)`.

## The dataset

`src/lib/analytics-data.ts` makes WorkBot's use by 2 tenants, synthetic
but shaped like the real thing:

- **The people:** 300, as ids, never names. 180 are Fieldstone Supply's
  and 120 Harbor Dental's, joining between 1 September and 16 November 2026.
- **Their use:** about 10,300 rows of activity, a person's events of one
  kind on one day, to 27 December: chats, requests, documents and calls,
  each with the model's dollars from Day 34's unit costs.
- **Every value is the same on every run.** It is picked by a hash of the
  person, the day and what is decided (FNV-1a), never `random()`, so
  each row's draw is its own, and the known answers stay known.
- **Activity fades:** a person is active on 55% of days in their first
  week, 6 points less each week after, down to a floor of 12%, so the
  cohorts' retention falls as real ones do.

## The semantic layer and its tests

- **The 5 metrics,** each a file whose first line is its title, and the
  comment lines after it its meaning:
  - weekly active people, by tenant;
  - retention by weekly cohort;
  - use by kind, by month;
  - model spend per active person, by tenant and month;
  - new people, by tenant and week.
- **The 5 data tests,** each a query that passes when it returns no rows:
  - nobody active before the day they joined;
  - every activity a known person's, in that person's tenant;
  - every activity a known kind, with events, and spend never negative;
  - no cohort retaining more people than it had, or a share past 1;
  - no week's active people exceeding the people who had joined by then.
- **Tests that read the definitions:** a test names a metric as
  `{{its-name}}` and runs that metric's own query, so a wrong definition
  fails a test as a wrong row does.
- **The commands:**
  - `pnpm analytics test` runs the data tests, and `pnpm test` runs them
    too.
  - `pnpm analytics report` prints every metric's table.

## The analyst

`src/lib/analysis.ts` is an agent on the Day 11 loop, on the analyze
route.

- **It has one tool, `query`:** one SELECT on the sandbox, at most 50
  rows back, and a viewer's role, checked in code below the model.
- **Its limits:** 10 steps, $0.25 and 2 minutes a question.
- **It speaks the team's language:** the team's metric definitions are
  in its instructions, so "retention" means the team's.
- **It shows its work:**
  - every query it ran comes back with its answer, a refused one too;
  - its answer ends with the figure alone;
  - a figure with no query that succeeded is no answer.
- **The known answers:** 3 questions in `content/analytics/known.json`,
  each with hand-written SQL. `pnpm analytics check` asks the analyst
  each and compares, on 2026-12-31:

| Question                                                     | Known, from hand-written SQL | The analyst | Its query                                                           |
| ------------------------------------------------------------ | ---------------------------- | ----------- | ------------------------------------------------------------------- |
| How many people are in the data?                             | 300                          | 300         | `select count(*) …, count(distinct person) … from people`           |
| How many chats were there in September 2026?                 | 986                          | 986         | events by kind, from 1 September to 1 October                       |
| Harbor Dental's model spend per active person, November 2026 | $0.011                       | $0.011      | the spend-per-person metric's query, for harbor-dental and November |

- **3 of 3 matched,** in 2 steps each, at under a tenth of a cent a
  question.
- **The weekly report:** `pnpm analytics report --summary` ends with the
  analyst's 4 sentences, each figure from a query it shows, headed as a
  draft for a person to review before it goes anywhere. On 2026-12-31, it
  said:
  - 184 people were active in the week of 21 December, 108 at Fieldstone
    and 76 at Harbor.
  - The newest cohorts held 69 to 78% at week 6.
  - Chat led, with 1,222 events in December.
  - Spend was $0.0058 per active person in December.

## Not built

- **The analytics run on a synthetic dataset,** not production's own.
  The same metrics run on a nightly copy of production's tables once
  there is enough use to measure. That needs the events' person and
  kind, which today's tables hold under other names.
- **ClickHouse, Metabase and Hex:** each is waiting for the volume, or
  the reader, named above.
- **The weekly report has no schedule:** a person runs it and reads it.
  A scheduled job would put the draft in a reviewer's outbox, never
  straight to its readers.
