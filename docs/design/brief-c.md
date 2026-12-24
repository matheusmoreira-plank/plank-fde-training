# Brief C: an AI sales intelligence tool

The course's Brief C: a business-to-business (B2B) SaaS company wants an AI
that monitors prospect companies, identifies buying signals, drafts
personalized outreach and tracks engagement. This design reuses WorkBot's
parts (`docs/architecture.md`) and is written for the founder and the 2
engineers who would build it.

**The company, as this design assumes it.** A B2B SaaS company sells to
mid-size firms, with 8 sales reps working 2,000 target accounts from their
CRM. A rep spends about 2 hours a day reading company sites, news and job
posts, and most outreach goes out as a template. The founder wants reps to
reach the right account at the right moment with a message about that
moment, without losing the brand's voice or breaking a privacy law.

**What quality means here.** On a weekly audit of 50 signals, a rep agrees
that at least 8 in 10 are real buying signals. Every claim in a draft traces
to a source the rep can open. And no message leaves without a rep's
approval: the system drafts, and a person sends.

## 1. Architecture

### The decision framework

- **Task complexity.** Watching a company is the same steps every day: fetch
  its pages, extract the facts, compare them with yesterday's. So it is a
  workflow, not an agent. Writing about a signal needs research whose path
  depends on what turns up, so that part gets Day 15's analyst and
  specialists. A draft and its check have a fixed shape: one call each.
- **Team size.** 2 engineers, so few moving parts. The data feeds, the email
  sending and the CRM are bought, and the team builds only what sets the
  product apart.
- **Scale.** 2,000 accounts a day, about 4 sources each: 8,000 page reads,
  roughly 6 a minute over a day. That needs a queue and a limit per website,
  not a fleet: Inngest's concurrency keys give both.
- **Latency.** Nothing is real time. A rep needs the digest by 08:00 in their
  time zone, and a brief and a draft within a minute of opening a signal. So
  the watch runs at night, and the small model does the bulk of it.

### Three loops

```mermaid
flowchart TB
  subgraph watch["1. Watch: nightly, per account"]
    direction LR
    fetch["Fetch sources:<br/>careers, news, pricing, blog"] --> hash["Same text as last night?<br/>(code: stop)"]
    hash --> extract["Extract facts<br/>(small model, schema)"]
    extract --> diff["Diff with yesterday<br/>(code)"]
    diff --> classify["Classify changes<br/>(small model)"]
    classify --> score["Score the account<br/>(code rules)"]
  end
  subgraph engage["2. Engage: when a signal clears the bar"]
    direction LR
    research["Account brief<br/>(analyst + specialists)"] --> draft["Draft<br/>(large model)"]
    draft --> judge["Judge the draft<br/>(small model)"]
    judge --> review["Rep reviews,<br/>edits, approves"]
    review --> send["Send through the sequencer<br/>(code, behind rules)"]
  end
  subgraph learn["3. Learn: weekly"]
    direction LR
    events["Opens, replies, meetings<br/>(webhooks)"] --> attribute["Attribute to signal<br/>and draft"]
    attribute --> evals["Golden set from<br/>reps' edits"]
    evals --> tune["Tune weights,<br/>bars and prompts"]
  end
  score -- "signal over the bar" --> research
  send --> events
  tune -.-> score
  tune -.-> draft
```

- **Watch** runs on `cron` at 01:00 UTC and fans out one run per account,
  with a concurrency limit per website. Each source is read, and a page whose
  text has the same hash as last night's stops there, with no model call.
  A changed page's facts are extracted to a schema with a confidence per
  field (Day 17), and code compares them with the last snapshot. Only facts
  that changed reach the classifier, so a quiet company costs a few page
  reads and no model call at all. The account's score is code: each signal
  type has a weight, and a signal fades over 30 days.
- **Engage** starts when an account's score crosses its bar. The analyst
  writes a brief with sources, the writer drafts an email and a short
  LinkedIn note from it, and the judge checks the draft. The rep sees the
  signal, the brief, the draft and the judge's notes in one queue, and the
  run waits up to 3 days for their answer (Day 18's `waitForEvent`). An
  approved draft goes to the sequencer as a step, behind the send rules.
- **Learn** takes the sequencer's webhooks, and ties each reply or meeting
  to the signal and the draft behind it. Each rep's edit to a draft becomes a
  golden case (Day 19), and the weekly eval runs before any prompt or weight
  change gets traffic.

### The agents

| Agent          | Pattern                                                   | Model              | Tools                                                                       | Limits                                                                                     |
| -------------- | --------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Extractor      | Single structured call per source                         | Small (Haiku 5.5)  | None: the page's text in, a schema out                                      | One call, one retry with the validation error                                              |
| Classifier     | Single structured call per change                         | Small              | None: the diff and its source in; type, confidence, quote and URL out       | One call; under 0.7 confidence, the change is dropped and logged                           |
| Analyst        | Orchestrator with 2 specialists, shared findings (Day 15) | Large (Sonnet 5.5) | The specialists and `save_finding`                                          | 12 steps, $0.25 and 120 seconds a brief                                                    |
| Web specialist | Agent with tools                                          | Small              | `read_url`, a news search, `browse_site` kept to the account's public pages | 8 steps, $0.05, 60 seconds                                                                 |
| CRM specialist | Agent with read-only tools                                | Small              | Account history, open deals, past emails, contacts' roles                   | 6 steps, $0.03, 30 seconds                                                                 |
| Writer         | Single call, grounded in the brief                        | Large              | None: the brief, the signal and the brand's guide in; email and note out    | One call; one rewrite when the judge fails it                                              |
| Judge          | Single structured call                                    | Small              | None: draft, brief and rules in; score and reasons out                      | One call. A program first fails a draft with a price, a discount or a claim with no source |

The sender is not an agent. It is code that refuses a send without a rep's
approval, to an address on the suppression list or that opted out, past a
rep's daily cap, outside the recipient's business hours, or to a contact
already in a live thread. Nothing in a prompt can send a message.

### The data

- **The CRM** stays the system of record for accounts, contacts and deals.
  The tool reads the target list from it each night, and writes each send,
  reply and meeting back as an activity, because the reps work there.
- **Postgres** holds what the tool owns: `sources` per account, `snapshots`
  of extracted facts with a hash per source, `signals` with type,
  confidence, quote and URL, `briefs` with their findings and sources,
  `drafts` with their versions, judge scores and the rep's edits, `sends`,
  `engagement` events, and WorkBot's `traces`, `prompts` and golden cases.
  The signals and the edits are the product's memory, so they stay in the
  company's own database.
- **Object storage** keeps each page's text for 30 days, so a rep or an
  auditor can open the evidence behind a signal after the page has changed.
- **pgvector** holds the company's own positioning, case studies and past
  winning emails, which the writer retrieves by the signal's topic.
- **No personal data beyond the CRM's**: the tool stores a contact's name,
  role and email as the CRM has them, keeps no scraped personal profiles, and
  erases a contact everywhere when the CRM does.

### Technology, and what to build or buy

| Need                                            | Choice                                                                                 | Build or buy, and why                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| App: review queue, digest, settings             | Next.js on Vercel, WorkBot's stack                                                     | Build: the review queue is where reps meet the product                        |
| Workflows, schedules, waits, webhooks           | Inngest                                                                                | Buy: durable steps, cron fan-out and concurrency keys per site                |
| Data                                            | Postgres and pgvector on Neon; object storage for page text                            | Buy the database; own the schema and the data                                 |
| Models                                          | Claude: Haiku for extraction, classification and judging; Sonnet for briefs and drafts | Buy: no model of our own pays back at 2,000 accounts                          |
| Company data: funding, firmographics, job posts | A data provider's API, such as Crunchbase or a job-posting feed                        | Buy: a commodity, and licensed, unlike scraping                               |
| Company pages: careers, news, pricing           | WorkBot's scraper and `browse_site` (Day 14), robots.txt respected                     | Build, on parts we have                                                       |
| Sending and deliverability                      | The company's sequencer, such as Outreach, Salesloft or HubSpot sequences              | Buy: deliverability, unsubscribes and reps' habits are already there          |
| CRM                                             | HubSpot or Salesforce, through their APIs                                              | Keep: the reps' system of record                                              |
| Signals, scoring, evals                         | WorkBot's traces, prompts and golden set (Day 19)                                      | Build: the signal definitions and the eval set are what set the product apart |

The rule behind the build-or-buy calls is Martin Fowler's utility against
strategic split: buy what doesn't set the business apart, and build what
does. Here, that is the signals, their weights and the eval set built from
the reps' own edits.

### Tradeoffs

- **A nightly workflow over an agent that browses at will**, because the
  watch is the same steps for every account and its cost must be
  predictable, at the price of code for each new kind of source.
- **A diff of extracted facts over asking a model what's new**, because a
  diff is exact and cheap and a quiet company costs one extraction, at the
  price of keeping the extraction schemas up to date.
- **A rep's approval for every send over sending automatically**, because a
  wrong claim to a prospect costs the brand and can break a privacy law, at
  the price of about 30 seconds of a rep's time per draft. The product
  automates the research and the writing, not the sending.
- **Licensed data feeds over scraping LinkedIn**, because LinkedIn's terms
  forbid scraping and the feeds are reliable, at the price of a subscription.
- **The small model for extraction, classification and judging over the
  large one**, because they run on every page every night, at the price of
  missed signals, which the weekly audit measures.
- **The company's sequencer over sending our own email**, because
  deliverability and unsubscribes are hard and already solved there, at the
  price of its API's limits and one more integration.
- **One Postgres with pgvector over a separate vector database**, because the
  data is small and the team is 2, at the price of tuning the database for
  both.
