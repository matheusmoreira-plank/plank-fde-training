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
- **Scale.** 2,000 accounts a day, about 4 sources each: 8,000 page reads a
  night. Each time zone's run gets 5 hours, so the reads go at up to about 27
  a minute. That needs a queue and a limit per website, not a fleet:
  Inngest's concurrency keys give both.
- **Latency.** Nothing is real time. A rep needs the digest by 08:00 in
  their time zone, with each signal's brief and draft already made. So the
  watch and the engage loop run at night, in each rep's time zone, and the
  small model does the bulk of it. Only a brief a rep asks for on demand runs
  while they wait, up to 2 minutes.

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

- **Watch** runs on `cron` at 01:00 in each rep's time zone, as
  `TZ=Asia/Tokyo 0 1 * * *` for a rep in Tokyo, and fans out one run per
  account, with a concurrency limit per website. Each source is read, and a page whose
  text has the same hash as last night's stops there, with no model call.
  A changed page's facts are extracted to a schema with a confidence per
  field (Day 17), and code compares them with the last snapshot. Only facts
  that changed reach the classifier, so a quiet company costs a few page
  reads and no model call at all. The account's score is code: each signal
  type has a weight, and a signal fades over 30 days.
- **Engage** starts when an account's score crosses its bar, still in the
  night's run, so the digest arrives with the work done. The analyst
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

| Agent          | Pattern                                                   | Model              | Tools                                                                                                                              | Limits                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extractor      | Single structured call per source                         | Small (Haiku 5.5)  | None: the page's text in, a schema out                                                                                             | One call, one retry with the validation error                                                                                                                                                 |
| Classifier     | Single structured call per change                         | Small              | None: the diff and its source in; type, confidence, quote and URL out                                                              | One call; under 0.7 confidence, the change is dropped and logged                                                                                                                              |
| Analyst        | Orchestrator with 2 specialists, shared findings (Day 15) | Large (Sonnet 5.5) | The specialists and `save_finding`                                                                                                 | 12 steps, $0.25 and 120 seconds a brief                                                                                                                                                       |
| Web specialist | Agent with tools                                          | Small              | `read_url`, a news search, `browse_site` kept to the account's public pages                                                        | 8 steps, $0.05, 60 seconds                                                                                                                                                                    |
| CRM specialist | Agent with read-only tools                                | Small              | Account history, open deals, past emails, contacts' roles                                                                          | 6 steps, $0.03, 30 seconds                                                                                                                                                                    |
| Writer         | Single structured call, grounded in the brief             | Large              | None: the brief, the signal and the brand's guide in; email and note out, each claim tagged with the id of the finding it rests on | One call; one rewrite when the judge fails it                                                                                                                                                 |
| Judge          | Single structured call                                    | Small              | None: draft, brief and rules in; score and reasons out                                                                             | One call. A program first fails a draft with a price or a discount, a claim with no finding id, or an id the brief doesn't have; the judge then checks each claim against its finding's quote |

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

| Need                                            | Choice                                                                                              | Build or buy, and why                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| App: review queue, digest, settings             | Next.js on Vercel, WorkBot's stack                                                                  | Build: the review queue is where reps meet the product                        |
| Workflows, schedules, waits, webhooks           | Inngest                                                                                             | Buy: durable steps, cron fan-out and concurrency keys per site                |
| Data                                            | Postgres and pgvector on Neon; object storage for page text                                         | Buy the database; own the schema and the data                                 |
| Models                                          | Claude: Haiku for extraction, classification and judging; Sonnet for briefs and drafts              | Buy: no model of our own pays back at 2,000 accounts                          |
| Company data: funding, firmographics, job posts | A data provider's API, such as Crunchbase or a job-posting feed                                     | Buy: a commodity, and licensed, unlike scraping                               |
| Company pages: careers, news, pricing           | WorkBot's scraper and `browse_site` (Day 14); robots.txt checking is new work on top of the scraper | Build, on parts we have                                                       |
| Sending and deliverability                      | The company's sequencer, such as Outreach, Salesloft or HubSpot sequences                           | Buy: deliverability, unsubscribes and reps' habits are already there          |
| CRM                                             | HubSpot or Salesforce, through their APIs                                                           | Keep: the reps' system of record                                              |
| Signals, scoring, evals                         | WorkBot's traces, prompts and golden set (Day 19)                                                   | Build: the signal definitions and the eval set are what set the product apart |

The rule behind the build-or-buy calls is Martin Fowler's utility against
strategic split: buy what doesn't set the business apart, and build what
does. Here, that is the signals, their weights and the eval set built from
the reps' own edits.

### Tradeoffs

- **A nightly workflow over an agent that browses at will**, because the
  watch is the same steps for every account and its cost must be
  predictable, at the price of code for each new kind of source.
- **A diff of extracted facts over asking a model what's new**, because a
  diff is exact and cheap, and a quiet company costs no model call, at the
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

## 2. Feature proposal

The goal is the founder's: reps who reach the right account at the right
moment, with a message about that moment. The pain is the reps' 2 hours a
day of reading, and outreach that arrives as a template. AI earns its place
where a rule can't do the job: reading a careers page or a press release
into facts, telling a real buying signal from noise, and writing about it
in the company's voice. Feasibility is what the weekly audit and the golden
set say, not what a demo shows.

| #   | Feature                                                                                                                                                                                                                | Impact                                            | Effort         | Lands     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------- | --------- |
| 1   | **The nightly digest:** each rep's accounts with new signals by 08:00, each with its quote and source. 3 signal types first: hiring for the roles the product serves, a funding round, a new leader in the buying team | High: the research hours back, and the timing     | Medium         | Week 3    |
| 2   | **The account brief:** what the company does, what changed and why it matters for the product, with every finding's source, from the analyst                                                                           | High: a rep starts a call or an email from facts  | Medium         | Week 4    |
| 3   | **Judged drafts in a review queue:** an email and a LinkedIn note per signal, checked by the judge, edited and approved by the rep, and sent through the sequencer                                                     | High: personal outreach at a volume templates had | Medium to high | Week 5    |
| 4   | **Engagement attribution:** each open, reply and meeting tied back to its signal and draft, in a weekly report                                                                                                         | Medium: which signals convert                     | Medium         | Week 7    |
| 5   | **The learning loop:** signal weights, bars and the writer's prompt tuned from replies and the reps' edits, each change behind the golden set                                                                          | Medium now, high later                            | High           | Week 8 on |

**The MVP is features 1 to 3**, by week 5: the signals, the brief and the
draft, which together replace the 2 hours of reading. Attribution and
learning need weeks of replies before they say anything, so they follow.

**The timeline.**

- **Week 1:** CRM and sequencer access, the target list synced, the sources
  per account, and a golden set from 50 won deals' first emails, labeled with
  a rep lead. Nothing reaches a rep.
- **Week 2:** the watch on 200 accounts and 3 signal types, audited daily
  with the rep lead, 30 minutes a day. This is the gate: a signal type that
  scores under 8 in 10 at the end of the week stays in audit, and week 3 ships
  the types that pass.
- **Week 3:** the digest for all 8 reps and 2,000 accounts. Hiring comes
  from the companies' own careers pages; funding and new leaders come from
  their newsrooms and a news search at first, and from the data feed once
  it's chosen.
- **Week 4:** briefs. **Week 5:** drafts in the queue, sent through the
  sequencer on approval.
- **Weeks 6 and 7:** attribution, with half the accounts held out as the
  control. **Week 8 on:** the learning loop.

**What to promise**, because it can be measured and shown:

- A digest by 08:00 in every rep's time zone, every signal with its quote and
  a link to the page it came from.
- From week 3, at least 8 in 10 signals that a rep agrees are real, on a
  weekly audit of 50, and at least 7 in 10 of the signals the rep lead finds
  by hand on 20 accounts sampled each week, so the first number can't be met
  by raising the bar. Both are shown on a page.
- The research time measured, not assumed: each rep logs a week of research
  time before week 1 and again in week 5.
- From week 5, each signal's brief and draft ready when the digest arrives
  (the brief alone in week 4), and a brief asked for on demand within 2
  minutes.
- No message sent without a rep's approval, and none to a contact who opted
  out.
- A model cost under $15 a day at 2,000 accounts, on the traces page.

**What to caveat:**

- **A lift in replies is an outcome, not a setting.** It is measured against
  the held-out accounts from week 7, and promised before then by no one.
- **Public data is thin for some companies.** A quiet company produces no
  signals, and that is the right answer, not a failure.
- **The model is wrong sometimes.** The judge, the rep's approval and the
  weekly audit catch it, and the audit's number is the honest measure.
- **No LinkedIn scraping.** Its terms forbid it, so LinkedIn signals come
  from a licensed feed or not at all.
- **Privacy law is the company's call.** Writing to people in the EU or the
  UK needs a lawful basis, such as legitimate interest, assessed by the
  company's counsel, and an opt-out in every message, which the sequencer
  provides.

**The numbers, with their assumptions.** Prices are from
`apps/web/src/lib/providers.ts`: Haiku 5.5 at $0.10 and $0.50 per million
tokens in and out, and Sonnet 5.5 at $2 and $10.

| Step                   | Assumption                                                                                                         | A day     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ | --------- |
| Extract changed pages  | 2,000 accounts × 4 sources, a quarter changed: 2,000 Haiku calls of 3,000 in and 300 out, $0.00045 each            | $0.90     |
| Classify changed facts | A tenth of those: 200 calls of 1,500 and 200, $0.00025 each                                                        | $0.05     |
| Briefs for signals     | 2% of accounts a day: 40 briefs, each 6 Sonnet calls of 4,000 and 400 plus 10 Haiku calls of 3,000 and 300, $0.077 | $3.06     |
| Briefs on demand       | 2 per rep a day: 16                                                                                                | $1.22     |
| Drafts                 | 56, each a Sonnet call of 5,000 and 500, a fifth rewritten: $0.018                                                 | $1.01     |
| Judgments              | 56, Haiku, 4,000 and 300, a fifth twice                                                                            | $0.04     |
| The weekly eval        | 50 golden cases, a draft and a judgment each, spread over the week                                                 | $0.11     |
| **Total**              |                                                                                                                    | **$6.39** |

That is about $192 a month in model cost, $0.80 per rep a day, and under
$0.10 per account a month. The budget is $15 a day: retries, cache writes,
re-run briefs and busy days are the margin. At 10,000 accounts and the same 8 reps, it
grows to about $25 a day: the watch, the signals and their drafts grow with
the accounts, while the briefs on demand and the eval grow with the reps. The data feed, the sequencer's seats and hosting are
separate, and the feed is the largest of them; its price depends on the
provider and the volume, so the founder gets quotes in week 1.

## 3. The pitch

Five minutes, as if to the founder, in 6 parts.

1. **The problem, in your numbers (45 seconds).** Your 8 reps work 2,000
   accounts, and each spends about 2 hours a day reading sites, news and job
   posts to find who might buy. That is 16 hours a day of research, and most
   of what goes out is still a template, because there's no time to write
   2,000 personal emails.
2. **A rep's morning with it (45 seconds).** At 08:00, a rep opens 6 accounts
   that changed overnight. One is hiring 3 people for the job your product
   does. The brief says what changed, why it matters to you, and links every
   fact. The draft opens with that hiring post, the rep edits a line, and
   approves it in 30 seconds.
3. **How it works (75 seconds).** 3 loops.
   - **Watch** reads every account's pages each night and keeps only what
     changed: the research hours come back.
   - **Signals** are scored by rules you can read: your reps reach accounts
     when they're hiring or funded, not at random.
   - **Briefs with sources and drafts in your voice**, learned from your won
     deals: personal outreach at the volume of a template.
   - **The judge and the rep's approval** stand between the model and your
     prospects: no message leaves unchecked, and none goes out alone.
   - **Learn** ties every reply to the signal behind it: you'll know which
     signals sell, and stop writing to the ones that don't.
4. **What you get, and when (45 seconds).** Week 3, the digest for every rep,
   for the signal types that passed week 2's audit. Week 4, briefs. Week 5,
   drafts in the queue, sent through the sequencer you already use. Week 7, which signals turn into replies, measured against
   accounts held out.
5. **Cost, and what it won't do alone (45 seconds).** About $6.40 a day in
   model cost, under $15 budgeted, shown on a page. The data feed comes on top,
   and it's the largest cost, so you'll have its quotes in week 1.
   It won't send without a rep, write to anyone who opted out, offer a price
   or a discount, scrape LinkedIn, or state a fact it can't link to.
6. **The ask (45 seconds).** API access to your CRM and sequencer, your target
   list and ideal customer, 50 won deals with their first emails, a brand
   voice guide, a rep lead's time to audit signals (30 minutes a day in week
   2, then 2 hours a week), a data feed
   budget, and your counsel's sign-off on the outreach rules. With those, the
   digest is in your reps' inboxes in 3 weeks.

**Questions to expect.**

- **"Will it email prospects on its own?"** No. It drafts, and a rep
  approves every send. The automation is the research and the writing.
- **"How accurate are the signals?"** We promise 8 in 10 on a weekly audit of
  50, with your rep lead labeling them, and show the number every week, with
  the misses the rep lead finds on 20 sampled accounts beside it.
- **"What if it makes something up?"** The writer tags each claim with the
  finding it rests on, and a program fails a draft with a claim that has no
  finding, or with a price or a discount. The judge checks each claim
  against its finding's quote, and the rep reads the draft before it goes.
  The weekly audit counts anything that still slips through.
- **"Why not buy Apollo or 6sense?"** Buy their data if it covers your
  market; this sits on top. What they don't have is your signals, tuned to
  your customer, and drafts learned from your won deals.
- **"What about LinkedIn and GDPR?"** No scraping: a licensed feed or
  nothing. EU and UK contacts need your counsel's lawful basis, and every
  message carries the sequencer's opt-out.
- **"When will replies go up?"** We'll measure it from week 7 against the
  held-out accounts. We won't promise a number before we've seen one.
- **"What does it cost at 10,000 accounts?"** About $25 a day in model cost
  with the same 8 reps, plus the feed, which grows with the accounts too.
- **"Can we pause it?"** Each signal type and each rep can be paused, and
  nothing sends while paused, since a person sends.
