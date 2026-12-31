# Running WorkBot

Day 37. For the people who run WorkBot day to day: the operations lead,
the on-call engineer and the finance manager. Day 37's usability sessions
had each look for what they needed and find it only in engineering
documents or the code (`docs/findings.md`); this is where it lives now.
The incident runbooks are in [`docs/isolation.md`](isolation.md), and the
platform's commands in [`docs/infrastructure.md`](infrastructure.md).

## The admin pages

Sign in at `/sign-in` with your key. An admin makes yours, and the first
admin is made from a terminal (On call, below).

| Page            | What it shows                                                                                      | What you do there                                   |
| --------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `/admin/inbox`  | Every document received, newest first: its name, sender, kind, status, and why it failed           | Review what waits for a reviewer; upload a document |
| `/admin/jobs`   | The runs that gave up, each with its document and sender, and why, in words; the events' consumers | Send a run back, once, after fixing its cause       |
| `/admin/traces` | The last 24 hours of model calls: their cost, their failures by model, and the alerts              | See what is spending, and what is failing           |
| `/admin/users`  | The people and services who sign in, and their keys                                                | Add a person, issue or revoke a key                 |
| `/admin/evals`  | The eval scores by release, and the day's failovers between models                                 | Check a release's quality                           |

## A document that was never filed

A supplier says it sent an invoice that was never filed, or paid.

1. **Find it on `/admin/inbox`** by its name or its sender. Its status
   says where it is:
   - **Waiting for a reviewer:** it was read and is held, such as an
     invoice over $5,000. Review it there.
   - **Stored, with a request:** it was filed; the name links to it.
   - **Failed:** its run gave up. The row says why, in words, with the
     error below it, and its run is kept on `/admin/jobs`.
   - **Not there at all:** it never reached WorkBot. Ask the sender how
     they sent it, and to which address.
2. **For a failed document, read the reason:**
   - **The file isn't a PDF the reader can open:** the file itself is
     broken. Sending the run back reads the same file and fails again.
     Ask the sender for the document again, or upload a good copy on
     `/admin/inbox`.
   - **The model provider was busy or down:** the file may be fine. Send
     the run back on `/admin/jobs` once the provider answers again; check
     `/admin/traces` for the failures.
   - **Another reason:** it says what to do, such as splitting a
     document that is too long.
3. **On `/admin/jobs`, find the same document** by its name and sender.
   Each run can be sent back once.
4. **Tell the sender** what happened, and what you need from them.

No alert says a run gave up yet: the dead letters are seen when someone
opens `/admin/jobs` (backlog, WB-170).

## On call

- **Getting into the admin pages at night:** an admin key, made on the
  cluster, is printed once:
  `kubectl -n workbot exec deploy/realtime -- node --import tsx cli/users.ts add "<your name>" --role admin`.
- **Finding what spends:** `/admin/traces` sums the last 24 hours by
  model. The spend alert's day is that rolling 24 hours, so it
  stays over its limit for a day after the spend stops.
- **The levers, from the least to the most taken away:**

  | To                                                                                                  | Run                                                                                                                          | What it gives up                                                                                                                         |
  | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
  | Stop one looping run or import                                                                      | Cancel its runs on Inngest's dashboard (`kubectl -n workbot port-forward svc/inngest 8288:8288`, then http://localhost:8288) | Those runs, or that sender's queued documents                                                                                            |
  | Stop paying for the large model in an outage                                                        | `kubectl -n workbot set env deployment/web FALLBACK=off`                                                                     | While the small model is down, its calls fail instead of costing about 37 times as much                                                  |
  | Stop every call to Anthropic, which bills the model; with an OpenAI key set, set `FALLBACK=off` too | `kubectl -n workbot set env deployment/web OUTAGE=anthropic`                                                                 | Every model feature: the chat, extraction, triage, voice and replies fail at once, at no cost; runs retry, then wait in the dead letters |
  | Undo either                                                                                         | `kubectl -n workbot set env deployment/web OUTAGE- FALLBACK-`                                                                |                                                                                                                                          |

- **A switch that holds spend without stopping the assistant** doesn't
  exist yet, such as a cap that queues the work above it (backlog,
  WB-168).
- **The next release drops these settings,** as they aren't in its
  values: tell whoever releases next, or put them in the environment's
  values file.
- **Don't restart the `inngest` pod** to unstick it: the cluster's
  self-hosted engine keeps its runs inside its container, so a restart
  loses the documents waiting for a reviewer (backlog, WB-169).

## The budget

- **Where finance's figure goes:** `monthly_budget`, in US dollars, in
  the environment's variable file on Google Cloud, such as
  `infra/gcp/harbor-dental.tfvars` for Harbor Dental's own project.
  Without it, the default is $100 for staging and $400 for production.
  An engineer applies the file; the pipeline applies only
  `production.tfvars` today.
- **Who hears:** the budget alerts at 50, 90 and 100% of the month's
  actual spend, to `alert_email` and the billing account's own admins.
  Make `alert_email` a list that includes finance. A budget alerts; it
  never stops a service.
- **What it doesn't cover:** the model, which Anthropic bills directly.
  Set a budget in Anthropic's console too. WorkBot's own alert on the
  day's model spend, `ALERT_DAILY_DOLLARS` ($5 by default), shows on
  `/admin/traces` and goes to the outbox for `ops`.
- **What to plan on:** `docs/hosting.md` estimates Google Cloud at $294
  a month for 1,000 users. Its database is a small one, while
  production's has a standby, which it prices at $217 rather than $52,
  so plan on the larger figure (`docs/findings.md`).
