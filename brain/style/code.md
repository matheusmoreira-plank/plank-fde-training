# How we write code

[`AGENTS.md`](../../AGENTS.md)'s Code conventions are the rules: one config
module, one database module, one model interface, atomic layers, theme
tokens. This note is the habits around them, which a reviewer expects
without a lint rule to say so.

## Comments

- A comment says why, in full sentences, above the code it explains: the
  constraint, the failure it prevents, the number's source. What the code
  does is the code's job.
- A limit or a threshold is a named, exported constant with its unit in the
  name, and its comment says where the value came from:
  `REVIEW_THRESHOLD = 0.7`, `REMIND_AFTER_HOURS = 24`, `MAX_REVISIONS = 2`.
- A workaround names what it works around, and the check that shows it, so
  the next person can tell when to remove it.

## Boundaries

- Everything that enters from outside, such as a request body, a database
  row, a model's output or a file's front matter, is parsed through a Zod
  schema before use. Inside, the types are trusted.
- An error that leaves the module keeps its kind and drops its text when the
  text could quote a customer or a reply, as `traceError` in
  [`src/lib/tracing.ts`](../../apps/web/src/lib/tracing.ts) does.
- A write that must happen once checks for itself, because a workflow step
  can run twice ([`src/lib/inbox.ts`](../../apps/web/src/lib/inbox.ts)'s
  `fileRequest`).

## Tests

- A test sits beside the file it tests and is named by the behavior it
  shows: "skips the agents' instructions for writing a policy", not "test
  isPolicyFile".
- `pnpm test` runs offline, on an in-memory database. A test that calls a
  real API is a `*.live.test.ts`, run by `pnpm test:live`.
- A fix comes with the test that failed without it.

## Shape

- Small modules with one job, and functions that return data rather than
  print it, so the terminal programs and the pages share them.
- Names say what a thing is in the domain (`fileRequest`, `promptOf`,
  `checkAlerts`), not how it works.
