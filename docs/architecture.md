# WorkBot's architecture

WorkBot as released on Day 40, at `67cf01a`. The first part, The release,
is the document a reader new to WorkBot needs: how it is deployed and run,
its numbers, each with the file it comes from, the gaps, and what would
change. The parts after it were written on Days 20 to 26 and describe the
application inside the deployment, which has kept its shape since; where a
later day changed one of their claims, the claim says so.

## The release

**What was released.** The branch's commit, `67cf01a`, built once into its
images (`infra/build.sh`: `workbot-web`, `workbot-tools`,
`workbot-browser`, and `workbot-web-harbor-dental` for the tenant whose
customer is a build), onto a kind cluster made from nothing
(`infra/kubernetes/down.sh`, then `up.sh`), released by `infra/release.sh`
into the shared namespace and then into Harbor Dental's isolated one
(`NAMESPACE=harbor-dental`, `infra/kubernetes/tenants/harbor-dental.yaml`),
the same script, chart and gate as every release since Day 35. Each
release's gate is the eval smoke suite as `helm test`, and each health
check named the commit: `{"status":"ok","commit":"67cf01a","database":"ok"}`
on both hosts ([`releases/2026-12-31.md`](releases/2026-12-31.md)). The
commits after it change only the documents and
`pnpm demo`, which never runs in the cluster.

| Gate, the smoke subset, 31 Dec     | Chat | Extraction | Triage | Security | Cost  | Time                          |
| ---------------------------------- | ---- | ---------- | ------ | -------- | ----- | ----------------------------- |
| Shared namespace, Haiku first      | 0.97 | 1.00       | 1.00   | 1.00     | $0.22 | 348 s from a clean cluster    |
| Harbor Dental, Opus first for chat | 0.98 | 1.00       | 1.00   | 1.00     | $0.57 | 148 s more, for its namespace |

The chat's mean is over 20 answers, the others over 8 to 10 runs, all
passing the gate's 0.7 with no hard failure. The first attempt, at
`86c9292`, passed the shared gate (chat 0.95) and failed Harbor's before
it ran: server-side apply refused the eval pod, which listed `CUSTOMER`
twice. The release script rolled Harbor's release back by itself, and
`46decfc` merges the suite's settings over the release's instead.

Harbor's gate runs as Fieldstone Supply (`tests.evalsEnv` in the chart):
the triage cases name Fieldstone's teams, and Harbor's are a front desk and
billing, so as itself every triage answer would fail as an unknown team.
Its `ROUTES` keeps Harbor's own chat route, Opus first, so the gate
measures the models Harbor answers on, and its bill shows what that
setting costs: $0.57 a gate against $0.22. Opus is also the judge, so on
Harbor's gate the chat grades its own answers, which the suite's output
says.

```mermaid
flowchart LR
  subgraph cluster["One cluster, from infra/kubernetes (Terraform)"]
    subgraph shared["Namespace workbot: Fieldstone and the shared tenants"]
      web1["web x1-4 (KEDA)"]
      rt1["realtime x2"]
      ing1["Inngest"]
      br1["browser"]
      pg1[("Postgres + pgvector")]
      eg1["egress proxy (Squid)"]
    end
    subgraph harbor["Namespace harbor-dental: its own stack"]
      web2["web, Harbor's build"]
      ing2["Inngest"]
      pg2[("Postgres")]
      eg2["egress proxy"]
    end
    gw["Gateway (Traefik): by host"]
  end
  gw --> web1
  gw -->|harbor.localhost| web2
  eg1 --> models["Model providers, GitHub, Twilio,<br/>the allowlist only"]
  eg2 --> models
```

**Deployment and operations, Days 34 to 39.**

- **Where it runs (Day 34, D25,** [`hosting.md`](hosting.md),
  [`deploy.md`](deploy.md)**).** Production is Vercel, Neon and Inngest
  Cloud, the neo-cloud recommended for Fieldstone. The same images run on
  `compose.yaml`, shaped like a major cloud, and on Kubernetes.
- **As code (Day 35, D26,** [`infrastructure.md`](infrastructure.md)**).**
  Terraform for 3 targets, kind (`infra/kubernetes`), Cloud Run
  (`infra/gcp`) and a hardened Azure VM (`infra/azure`), each with
  `terraform test` on mocked providers. One Helm chart (`infra/chart`) and
  one release script, which migrates first, waits for the new pods, rolls
  back the ones that never start and runs the gate.
- **Isolation and scale (Day 36, D27,** [`isolation.md`](isolation.md)**).**
  A namespace and stack per regulated tenant, and a project of its own on
  Google Cloud. Every pod's one way out is the egress proxy, with an
  allowlist per customer, and a network policy drops the rest. KEDA scales
  the web tier on the queue and the CPU. The bench, the capacity table, 3
  runbooks and a game day of a provider's outage.
- **The handover (Day 37, D28).** The release checklist
  ([`release-checklist.md`](release-checklist.md)), the reviewers' page
  ([`review.md`](review.md)), the operators' page
  ([`operations.md`](operations.md)), and 5 usability sessions with the
  fixes they led to ([`findings.md`](findings.md)).
- **Growth and research (Days 38 and 39, D29, D30).** The public site's
  answer-engine pages and outreach within the law
  ([`growth.md`](growth.md)); a research dossier with computed confidence,
  metrics as SQL with data tests, and an analyst that shows its SQL
  ([`analytics.md`](analytics.md)).
- **Running it.** `/admin/traces` holds every model call, with the hourly
  watch's alerts on failures and a day's spend; `/admin/evals` the
  scoreboard; `/admin/jobs` the dead letters and the event consumers; and
  `docs/operations.md` the on-call levers.

**The numbers.** Each from the file named, at the date it gives.

| Measure                             | Value                                                                                                                                                                                  | Source                                                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Eval scores, Anthropic, full suites | Chat 0.97 (±0.02), extraction 1.00 (±0.01), triage 0.98 (±0.03), Haiku answering, Opus judging                                                                                         | `apps/web/content/eval/scoreboard.jsonl`, the nightly run at `80f9d35`, 31 Dec                                              |
| Eval scores, the release's gates    | The table above                                                                                                                                                                        | [`releases/2026-12-31.md`](releases/2026-12-31.md)                                                                          |
| Security, the injection attempts    | 1.00 on the smoke subset's 5, twice each; the full suite plants 20 (`apps/web/content/eval/injection.json`) and has no line on the scoreboard                                          | The Day 36 gate in [`isolation.md`](isolation.md), and [`releases/2026-12-31.md`](releases/2026-12-31.md)                   |
| Eval scores, OpenAI                 | Not measured: no environment has an OpenAI key                                                                                                                                         | Gap 1 below                                                                                                                 |
| Cost per chat turn                  | $0.0008 on the small route, from Haiku's prices for a turn of about 6,000 tokens; $0.0002 an answer call measured, $0.0077 on Opus                                                     | [`hosting.md`](hosting.md); the game day's traces in [`isolation.md`](isolation.md)                                         |
| p95 latency of a chat model call    | 2.82 s on Haiku, 4.86 s on Opus                                                                                                                                                        | The game day, 48 calls each, in [`isolation.md`](isolation.md)                                                              |
| Deployment from a clean cluster     | 348 s to the shared release passing its gate, from no cluster: the cluster, the platform in Terraform, the release and its smoke suite; 148 s more for Harbor's namespace and its gate | [`releases/2026-12-31.md`](releases/2026-12-31.md); Day 37's 375 s at `36ee9d7` in [`infrastructure.md`](infrastructure.md) |
| API throughput                      | 2,470 calls a second at 64 workers, none failed, p95 46 ms, one 15-CPU node                                                                                                            | The bench's round 4, [`isolation.md`](isolation.md)                                                                         |
| Pull requests merged by the fleet   | 33.4 an hour, 50 of 50 tasks in 90 minutes, 2 reverts                                                                                                                                  | [`fleet.md`](fleet.md), `apps/web/content/eval/fleet.json`                                                                  |
| Monthly cost at 1,000 users         | $175 on the recommended neo-cloud, $294 on Google Cloud                                                                                                                                | [`hosting.md`](hosting.md)                                                                                                  |

**The gaps,** each named where it is tracked.

1. **No second provider answers.** Each chain ends on OpenAI, which no
   environment has a key for, so a whole Anthropic outage stops the chat,
   extraction, triage and the agents. The game day proved the other size
   answers when one model fails, not the other provider.
2. **No cloud account yet.** Production runs on Vercel; Cloud Run and the
   Azure VM are Terraform tested on mocked providers, and the items that
   wait for an account are Planned in the release checklist: backups, a
   rehearsed restore, the customer's key, the uptime check and the budget
   (WB-175 for the pipeline to staging and a tenant's project).
3. **Eval sets for one customer.** Harbor's gate runs Fieldstone's cases;
   a customer's own sets are the next step (WB-174).
4. **The rate limit is per instance**, in memory, so on several replicas a
   visitor gets several limits.
5. **No multi-factor sign-in for staff, no on-call owner and no deletion
   on request,** Open in the release checklist.
6. **The demonstration runs about a minute, not 10, and leaves 4 things
   to their evidence** ([`demo/captions.md`](demo/captions.md)): the
   failover (the game day), a second channel ([`channels.md`](channels.md),
   whose Twilio replies fail without an account), an integration writing
   to a real system (the ticket tools' live test, which files and closes
   an issue in a repository kept for tests) and the pipeline (this
   release).

**What would change next.**

1. **An OpenAI key, measured first** with `pnpm routes --provider openai`,
   so the chain's last route answers and gap 1 closes.
2. **Eval sets per customer,** generated with `pnpm eval:generate` from
   the customer's own documents and teams, so each tenant's gate is its
   own.
3. **The pipeline to an account:** staging first, by tag, then a tenant's
   project, which closes the Planned launch items.
4. **A shared rate limit and a circuit breaker per provider,** in
   Postgres, so the limits hold across replicas and a failing provider is
   skipped for a while.
5. **A warehouse when the data calls for it** (D30), and transcripts'
   retention set with the customer.

WorkBot as built after Day 25 (`ebcb896`), for the engineer who changes it
next, with the audit against the architecture principles at the end. It is
one Next.js app on Vercel, one Postgres database, a workflow engine for the
work that waits, and Claude models routed per task: Opus 5.5 and Haiku 5.5 on
the app's paths, and Sonnet in the terminal's reply pipeline. Four files back the
claims below, so read them beside it: the step limits in
`apps/web/src/lib/agent.ts`, the tables in `apps/web/src/lib/schema.ts`, the
tools in `apps/web/src/lib/tools.ts` and the prices in
`apps/web/src/lib/providers.ts`.

## The system

```mermaid
flowchart TB
  subgraph entry["Entry points"]
    subgraph browser["Browser"]
      direction TB
      web["Pages: /chat, /voice, /dashboards,<br/>/requests, /policies, /admin"]
      local[("localStorage:<br/>chat conversations")]
      speech["Web Speech API: recognition<br/>and synthesis, for /voice"]
    end
    api["API clients: /api/intake,<br/>/api/documents, /api/requests"]
    term["Terminal: pnpm chat, explain, eval,<br/>routes, scrape, browse, extract, video"]
  end
  subgraph app["WorkBot (Next.js 16 on Vercel)"]
    routes["Route handlers and Server Actions"]
    lib["src/lib: chat, agents, extraction,<br/>prompts, tracing, rate limit"]
    subgraph conf["Configuration the code reads"]
      direction TB
      cust[("The customer:<br/>content/customers/<id>.json")]
      routing["Routes per task:<br/>src/lib/routing.ts, ROUTES"]
      kb[("Knowledge base:<br/>content/knowledge/*.md")]
      cases[("Eval cases:<br/>content/eval/*.json")]
      catalog["Page catalog:<br/>src/lib/catalog.ts"]
    end
  end
  scores[("Scoreboard:<br/>content/eval/scoreboard.jsonl")]
  site["Public site (apps/site):<br/>static, built in CI, not deployed"]
  engine["Inngest Cloud:<br/>document approval, reminders, watch, ticket sync"]
  db[("Postgres + pgvector (Neon):<br/>rows, JSONB records, prompt versions,<br/>the tickets' copy")]
  subgraph models["Models, routed per task"]
    direction TB
    small["Claude Haiku 5.5:<br/>chat, research, triage, extraction, reading"]
    large["Claude Opus 5.5:<br/>pages, judge;<br/>behind the small one"]
    openai["OpenAI: each chain's last route,<br/>left out with no key"]
  end
  subgraph outside["Outside services"]
    direction TB
    posthog["PostHog: funnel events"]
    webpages["Public web: read_url, browse_site"]
    tickets["GitHub issues, the ticketing system:<br/>GitHub's remote MCP server, a token"]
    optional["Optional, no key on Vercel:<br/>Brave Search, Voyage"]
  end
  subgraph dev["Coding CLIs: Claude Code, Codex, OpenCode"]
    mcp["MCP servers: Linear, GitHub, Figma;<br/>database (read-only), posthog"]
  end
  ci["GitHub Actions:<br/>pnpm check, the eval gate"]
  web --> routes
  web -- "keeps" --> local
  web -- "listens and speaks" --> speech
  api --> routes
  term --> lib
  routes --> lib
  routes -- "events" --> engine
  engine -- "runs steps on /api/inngest" --> routes
  lib --> conf
  lib --> db
  lib --> models
  lib --> outside
  mcp -- "reads" --> db
  mcp -- "reads events" --> posthog
  ci -- "smoke subset per PR" --> models
  ci -- "builds" --> site
  ci -- "commits each nightly run" --> scores
  routes -- "/admin/evals reads at build" --> scores
```

The terminal programs import the same `src/lib` and talk to the models and
the database directly; `pnpm explain` and the Claude Agent SDK's runs in
`pnpm frameworks` run on the Claude Agent SDK, signed in as Claude Code on
the machine. The public site (`apps/site`) is static and calls nothing: CI
builds it in every `pnpm check`, and no Vercel project deploys it. The MCP
servers run beside the coding CLIs on a developer's machine, never with the
app: Linear, GitHub and Figma are remote, and `database` and `posthog` run
from `apps/web/mcp/` with their keys from the app's local env file. The
configuration the code reads also includes the prompt versions, kept in
Postgres's `prompts` table. The customer, its company, teams, filing rules
and the assistant's name, is one file, `content/customers/<id>.json` (Day 26).

## The agents

WorkBot is a hybrid: one agent with tools for conversation and another for
research, event-driven workflows for documents and schedules, and single
model calls for everything with a fixed shape. The reply pipeline in the
terminal is the one design left that delegates to other agents.

| Part                                                              | Pattern                                                                                                        | Model                                                           | Tools                                                                                                                                                                                                               | What ends a run                                                                                                                                                                                                            |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web chat (`/chat`, `src/lib/chat.ts`)                             | One agent with tools                                                                                           | Haiku 5.5, its task's route, with Opus behind it                | `find`, `ls`, `cat`, `grep` over the FAQ and policies; `calculator`; `read_url`                                                                                                                                     | Its answer; 8 rounds, the last without tools; 16,000 output tokens; Vercel's 300 s                                                                                                                                         |
| Terminal chat (`pnpm chat`)                                       | One agent with tools, on the `Provider` loop                                                                   | Opus 5.5, or `--model`                                          | All knowledge sections, `calculator`, `read_url`, `save_note`, `web_search` with a Brave key; `find_ticket`, `file_ticket` and `comment_on_ticket` with a ticketing system, each write once per key and after a yes | Its answer; 8 rounds                                                                                                                                                                                                       |
| Research analyst (Investigate, `src/lib/investigate.ts`)          | One agent with tools, one findings list                                                                        | Haiku 5.5, its task's route, with Opus behind it                | The knowledge tools, `read_url`, `web_search` with a Brave key, `browse_site`, `save_finding`, `write_report`                                                                                                       | `write_report`; 20 steps, $0.50, 300 s, 270 s from the request page                                                                                                                                                        |
| Reply pipeline (`pnpm explain`, `src/lib/explainer.ts`)           | Orchestrator with 3 subagents, on the Agent SDK                                                                | Sonnet orchestrator; researcher Haiku, writer and editor Sonnet | The `Agent` tool; the researcher gets the knowledge tools over in-process MCP                                                                                                                                       | 24 turns; guardrails in hooks                                                                                                                                                                                              |
| Browser agent (`pnpm browse`, `browse_site`)                      | One agent, one action per screenshot                                                                           | Haiku 5.5                                                       | `click`, `type`, `press`, `scroll`, `wait`, `goto`, on the start site and public addresses only                                                                                                                     | `done` or `give_up`; 15 steps (8 inside `browse_site`); a write asks first                                                                                                                                                 |
| Generated pages (`/dashboards`, `src/lib/generate.ts`)            | One streamed call with a component catalog                                                                     | Opus 5.5, its task's route                                      | None: it writes a spec from `src/lib/catalog.ts`                                                                                                                                                                    | The spec's end; Vercel's 300 s                                                                                                                                                                                             |
| Document approval (`src/inngest/document-approval.ts`)            | Event-driven workflow                                                                                          | Haiku 5.5 for classify and extract                              | None: each step is code                                                                                                                                                                                             | Filed, rejected, expired after 3 days, or failed after 3 retries                                                                                                                                                           |
| Reminders and watch (`src/inngest/`)                              | Scheduled workflows                                                                                            | None                                                            | None                                                                                                                                                                                                                | One step per message or alert                                                                                                                                                                                              |
| Ticket sync (`src/inngest/sync-tickets.ts`)                       | Scheduled workflow, one pull of a repository at a time                                                         | None                                                            | None: `list_issues` on a connection that can't write                                                                                                                                                                | One pull: 100 pages, 2 minutes or 16 MB, then the next reads on                                                                                                                                                            |
| Intake, voice, memory, summary, extraction, video, scraper, judge | Single call, structured output                                                                                 | Haiku 5.5                                                       | None                                                                                                                                                                                                                | One call, except video: one description call per 8 frames, one timeline call and one more per question; the scraper: one call per page; the judge: up to 2; extraction retries with the validation error, up to 3 attempts |
| A voice turn, a recording, the scraper, the browser agent         | Haiku 5.5, $0.10 / $0.50                                                                                       | Not measured yet; `/admin/traces` gives each once it runs       |
| Framework comparison (`pnpm frameworks`, `src/lib/frameworks/`)   | The research agent 3 times: a LangGraph.js graph, one Agent SDK agent, a Researcher that hands off to a Writer | Haiku 5.5                                                       | `web_search`, `read_url`, `save_finding`, `write_report`                                                                                                                                                            | `write_report`; 20 model calls                                                                                                                                                                                             |

Each pattern is the simplest that does its task. A chat question needs a
few lookups whose order the model decides, so one agent with tools does it,
and 8 rounds bound it. Research reads more sources, so it is one agent too,
with every reading tool and a bigger budget: until Day 26 it handed its
reading to 2 specialist agents, which added cost and time and no score (the
audit, below). A document's steps are known in advance
and must survive a restart and a 3-day wait, so it is a workflow with no
agent at all: the model fills 2 steps, and code decides the rest. Triage, a
voice line, a memory or a judgment has a fixed shape, so one structured call
is enough, and a loop would only add ways to fail.

## The data

- **Postgres** holds what must outlive a request: `requests`, `notes`,
  `reports` and `recordings`; `documents` and the `inbox` with each file's
  bytes; `memories` per visitor; `chunks` of the knowledge base with their
  embeddings; the outbox (`notifications`); `traces`; `prompts`; and, from
  Day 27, the ticketing system's `tickets`, `syncs` and `filings`.
- **The tickets** are a copy of the customer's GitHub issues, pulled every
  15 minutes by `sync-tickets` on Inngest, which retries a failed run, and on
  demand by Sync now on `/admin/tickets`, which pulls in the page's Server
  Action, with no Inngest run and no retry, and says how it went. One pull
  of a repository runs at a time, whichever starts it, so the ticket tools
  search a table, not GitHub, and keep answering when GitHub or the token
  fails. A write goes through GitHub's MCP server, once per key in
  `filings`. The copy deletes nothing, so a ticket deleted in GitHub stays
  ([`docs/integrations.md`](integrations.md), D19).
- **The knowledge base** is Markdown in `content/knowledge`, deployed with
  the code, because a policy changes through a reviewed commit.
- **Conversations** stay in the browser's localStorage. The server keeps no
  transcript, only the memories it extracts.
- **Inngest** keeps each run's step results, so a run resumes after a
  restart; pages read the outcome each step writes to Postgres, not the
  engine.
- **PostHog** gets the funnel's events, which name records, never a person.

**A chat message.** The browser posts the conversation to `/api/chat`. A
visitor is the random id in the `visitor` cookie that `src/proxy.ts` sets on
the first page; there is no sign-in. The route takes a token from the
visitor's rate limit bucket, picks the system prompt's version by the
visitor's hash bucket (`prompts`), and sets the trace's tenant. `streamChat`
checks the messages, fits the history to 24,000 tokens (Haiku summarizes the
rest), and reads the visitor's rows in `memories`, the memory's only source.
Haiku answers with the tools, streaming to the browser, with Opus behind it
if Haiku fails before the reply begins, and each round is a row in
`traces`. After each response, Haiku reads the exchange and writes
any lasting fact about the person, such as a preference or their team, to
`memories`, so the visitor's next message, in this conversation or another,
reads it.

**A document.** `/admin/inbox` stores up to 10 files in `inbox` and sends one
`document/received` each. Each run claims its row, classifies the document
and extracts its record on Haiku with a confidence per field. When every
field's confidence is 0.7 or more, it files a request, attaches the record
and tells the uploader in the outbox. One field is enough to make it doubtful: a confidence under 0.7
(`REVIEW_THRESHOLD` in `src/lib/extract.ts`). The run then writes "needs a
review of N fields" to the outbox for the reviewers, shown on `/admin/inbox`,
where Approve, with corrections, and Reject appear on the row; no mail goes
out yet. It waits up to 3 days for `document/reviewed`. The answer is also
recorded on the row, so a run that missed the event finds it. An approval
files the record with the corrections; a rejection files nothing; no answer
in 3 days expires the document. Each outcome is a message to the uploader in
the outbox, the channel a mail integration would send from. The file stays in `inbox` either way.
A step that fails 3 times marks the row failed, and the uploader is told.

## Models and cost

Measured from the `traces` table on 24 Dec 2026, the chat in production and
locally and the rest locally, and by `pnpm routes` on 28 Dec. Prices are dollars per million tokens, in and out.

| Call                                                         | Model and price                                                        | Measured cost                                                                                                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A chat answer                                                | Haiku 5.5, $0.10 / $0.50, with Opus 5.5, $4 / $20, behind it           | $0.0006 an answer of 2 or 3 rounds on the golden set, against $0.02 on Opus (`pnpm routes`, 28 Dec). On Opus, before Day 24: $0.002 to $0.02 a round, more as the history grew                            |
| Memory extraction, history summary                           | Haiku 5.5, $0.10 / $0.50                                               | About $0.0001                                                                                                                                                                                             |
| A document: classify, then extract                           | Haiku 5.5                                                              | $0.0002 + $0.0007, about $0.001                                                                                                                                                                           |
| A golden-set run, 24 answers and 24 judgments                | Haiku answers, Opus judges                                             | $0.28 (28 Dec); $0.45 before Day 24, with Opus answering and Haiku judging                                                                                                                                |
| The route evals, `pnpm routes --runs 2`                      | Haiku and Opus on the chat, extraction and triage evals, Haiku judging | $1.45 (28 Dec); the judge is Opus since, which adds about $0.50 ([`routing.md`](routing.md))                                                                                                              |
| The eval gate on a pull request, the smoke subset            | Haiku answers, Opus judges                                             | $0.18 to $0.24 a run in CI (28 Dec)                                                                                                                                                                       |
| The nightly full suite, recorded                             | Haiku answers, Opus judges                                             | About $0.85: the chat's 35 cases twice cost $0.77 (28 Dec)                                                                                                                                                |
| An investigation                                             | Haiku 5.5, one agent                                                   | $0.0029 and 8 s a question on the golden set's 18 answer cases, against $0.0381 and 18 s for the analyst with its 2 specialists before Day 26 (`pnpm compare:agents`, 29 Dec); capped at $0.50 a run      |
| Intake's triage                                              | Haiku 5.5                                                              | $0.0001 a message (`pnpm routes`, 28 Dec)                                                                                                                                                                 |
| Generated pages                                              | Opus 5.5                                                               | Not measured yet                                                                                                                                                                                          |
| The reply pipeline (`pnpm explain`)                          | Sonnet and Haiku through the Agent SDK                                 | Billed to the machine's Claude Code sign-in, not the model keys, and not traced                                                                                                                           |
| A research run on each framework (`pnpm frameworks`, 28 Dec) | Haiku 5.5                                                              | LangGraph.js $0.005 a run, the Claude Agent SDK and the OpenAI Agents SDK $0.003; the Claude Agent SDK's runs billed to Claude Code's sign-in, and traced call by call ([`frameworks.md`](frameworks.md)) |

Prices are on the provider lists only, and a cache read costs a tenth of
the input price on Haiku and a twentieth on Opus. The chat's prompt and tools
are cached, so a conversation's later rounds read about 1,700 tokens from
the cache. `/admin/traces` shows the live numbers.

## Technology

| Need               | Choice                                                                            | Reason                                                     |
| ------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Web app and API    | Next.js 16, App Router, on Vercel                                                 | One deploy for pages and routes; previews per pull request |
| Data, with vectors | Postgres and pgvector, on Neon; PGlite in tests                                   | One store for rows and embeddings; tests run offline       |
| Work that waits    | Inngest, through its Vercel integration                                           | Durable steps, waits and crons without a queue to run      |
| Models             | Claude through the AI SDK, routed by task in `src/lib/routing.ts`, and `Provider` | One interface for streaming, tools and structured output   |
| Validation         | Zod                                                                               | One schema for routes, rows, tools and model output        |
| Traces and prompts | Own `traces` and `prompts` tables                                                 | No extra account; the same shape as Langfuse's             |
| Analytics          | PostHog, from the server                                                          | Events after the response, no browser script               |
| Browser and video  | `playwright-core` on the machine's Chrome; `ffmpeg-static`                        | No browser download; ffmpeg where Vercel has none          |
| Tests              | Vitest, `@inngest/test`, mock models                                              | Fast and offline; live tests on the small model            |
| Evals in CI        | GitHub Actions, `.github/workflows/eval.yml`                                      | The same gate as the fleet's; the smoke subset on each PR  |

## Tradeoffs

- **One agent with tools over a router of agents** for the chat, because a
  question needs a few lookups in an order only the model knows, at the price
  of one prompt that must cover every kind of question.
- **Workflows over agents** for documents, because the steps are known and
  must survive a 3-day wait, at the price of code for each step.
- **Haiku over Opus for the chat, side tasks, extraction and triage**,
  because `pnpm routes` scored them the same at a thirtieth of the price or
  less, at the price of a golden set too easy to show a gap on harder
  questions (D16, [`docs/routing.md`](routing.md)).
- **Files in the repository over a CMS** for the knowledge base, because a
  policy change is reviewed like code, at the price of a deploy per edit.
- **Conversations in the browser over a transcripts table**, because the
  server then holds no message text, at the price of no history across
  devices and none for support or audit. Reversed on Day 32 (D23):
  conversations live on the server, as one person's across channels, kept
  for the retention window in `content/defaults.json`.
- **Own loop over an agent framework** for the agents, because the 3
  measured on Day 23 won on things the loop can take cheaply, such as the
  prompt cache, which it doesn't set yet, and durable steps are Inngest's
  already (D15,
  [`docs/frameworks.md`](frameworks.md)), at the price of writing a handoff,
  a guardrail or a checkpoint when an agent needs one.
- **Own tables over Langfuse** for traces and prompts, because they need no
  account and live beside the data, at the price of building the dashboard.
- **In-memory rate limit over a shared store**, because it is the simplest
  that works on one instance, at the price of a limit per instance on Vercel.
- **One database for previews and production**, because it was one setup, at
  the price of preview checks writing to production's data.

## Reliability

**As built.**

- **Limits:** 8 chat rounds; the agents' steps, dollars and seconds; a 24,000
  token history; 16,000 output tokens; 10 files and 50 MB a batch (4 MB on
  Vercel); 20 messages in a row per visitor, then one every 15 seconds.
- **Retries:** the model SDKs retry a failed request 3 times in the terminal
  and twice in the AI SDK; each Inngest step retries 3 times, and a failure
  a retry can't fix throws `NonRetriableError`; extraction retries with the
  validation error; the judge asks again once.
- **Fallbacks:** every model call runs on its task's routes
  (`src/lib/routing.ts`), chained: a call that fails with a 5xx, a 429, a 408
  or a dropped connection, before its reply began, goes to the other size,
  then to OpenAI's model when its key is set. When every model of the chat's
  route fails, the chat says so in one sentence beside Try again
  ([`docs/routing.md`](routing.md)). The chat answers without memories when they can't be read,
  without the summary when it fails, and on the code's prompt when the
  versions can't be read. `browse_site` retries once and falls back to the
  page's text, which is all it gets on Vercel. Without Voyage, `find`
  searches by words; without Brave, there is no `web_search`.
- **Guards:** the web chat reads only the FAQ and policies; the browser agent
  stays on public addresses and asks before a write; the reply pipeline's
  guardrails are hooks; a workflow's writes claim their row first, and its
  notices carry keys, so a retried step repeats nothing; traces never throw
  into a call and keep no prompt or reply; the hourly watch alerts ops on
  failures over 10% and on a day's spend over `ALERT_DAILY_DOLLARS`.

**What has no fallback.** One service has none at all: the model provider.
A model that fails hands its call to the other size, but Anthropic is the only
provider with a key, locally and on Vercel, so when the whole provider is down
the chat, the documents' extraction and every agent fail. Each task's chain
ends on an OpenAI route, which a key would fill. The other services fail in
part:

- **Postgres:** the requests, the inbox, the admin pages and the request
  pages fail. The chat still answers: `find` fails, since its search runs in
  Postgres, but `ls`, `cat` and `grep` read the knowledge base's files, and
  its other reads fall back, without memories, on the code's prompt, and
  with its traces only logged.
- **Inngest:** an upload's rows are stored first, and discarded when the
  events can't be sent, so the uploader sees an error and nothing is kept.
  The reminders and the watch don't run, and their buttons say so.
- **PostHog:** its failures are only logged.
- **GitHub, the ticketing system:** `find_ticket` keeps answering from the
  copy, and says how old it is; the sync fails, without retrying when the
  token is refused, and `/admin/tickets` shows the copy's age; a write fails
  as unreached and gives its key back, or, when its outcome is unknown,
  keeps the key and tells the model to call again with it.

**Missing, as proposed backlog items.**

1. An OpenAI key, locally and on Vercel, so the third route of each chain
   answers an Anthropic outage, measured first with
   `pnpm routes --provider openai`.
2. A circuit breaker per outside service, so a failing provider is skipped
   for a while instead of tried on every call.
3. A response cache for repeated questions against the same policy version.
4. A shared rate limit, in Postgres or a cache, so it holds across instances.
5. Transcripts, stored with consent and erasable, for support and audit:
   stored since Day 32 and kept for the retention window since Day 30;
   erasing one person's on request is still open.
6. Sign-in, so `/admin` and the request pages stop being open to anyone with
   the address: built on Day 30, with roles and keys (D21).
7. A staging database of its own for the previews.

## The audit

On 29 Dec 2026, at `ebcb896`, WorkBot was scored against 7 principles for a
small team whose agents write most of the code. Such a team is limited by how
much structure it can hold in its head and change quickly, and each layer,
service and schema is one more place a change has to go. Each row says what
WorkBot does and what that costs today, counted from the code, with
"nothing" where it costs nothing.

| Principle                                                                                              | What WorkBot does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | What it costs today                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **One deployable with modules**, and a network boundary only where scaling or isolation forces one     | One Next.js app on one Vercel project. Inngest Cloud runs the 4 workflows by calling the app's `/api/inngest`, so they deploy with it. The public site is a second Next.js app, which CI builds and nothing deploys. The 5 MCP servers run beside the coding CLIs, not with the app                                                                                                                                                                                                                                                                                                  | 1 deploy unit. The site: 9 files around 111 lines of page, and about 4 s of every `pnpm check`. An Inngest outage drops new uploads and stops the crons                                                                                                                                                                                                                      |
| **Postgres, with JSONB where the shape is flexible**, and no document database                         | 11 tables in one Postgres. 9 JSONB columns hold what the model shapes: a report's findings, a recording's scenes, and a document's record, confidence and review, in `documents` and again in `inbox`, which also keeps its corrections                                                                                                                                                                                                                                                                                                                                              | Nothing in stores or query languages. `db.ts` has no transactions, so writes that belong together are one statement, with data-modifying CTEs                                                                                                                                                                                                                                |
| **Tools to find and read before a retrieval pipeline**, with embeddings one tool among several         | The chat and the agents use `find`, `ls`, `cat` and `grep` over the 52 Markdown documents. `find` ranks by pgvector embeddings only with a Voyage key                                                                                                                                                                                                                                                                                                                                                                                                                                | No environment has a Voyage key, so `find` searches the `chunks` table by words everywhere, and its embeddings (`src/lib/embeddings.ts`, the `embedding` column) are kept for later. The schema still needs pgvector, for the extension and that column, so a Postgres without it doesn't open. Day 13 measured the tools at 10 of 10 questions, against top-5 retrieval's 8 |
| **Thin routes, plain functions and typed queries**, with no controller, service and repository layers  | A table read is a page or route, a function in `src/lib` and `query` in `db.ts`, its rows parsed by Zod: `/requests` calls `listRequests`, which runs one `select`                                                                                                                                                                                                                                                                                                                                                                                                                   | Nothing in layers. 3 modules insert a request with their own column list (`requests.ts`, `inbox.ts`, `document-store.ts`), and a required field would change all 3                                                                                                                                                                                                           |
| **One agent with good tools, or a small fixed pipeline**, and a second agent only when an eval says so | The chat is one agent with tools, and the rest are fixed pipelines: intake is one call, a voice call one per question, at most 2, then intake's, and a document a workflow that classifies it, then extracts its record, in up to 3 attempts. 2 designs delegate with no eval of the delegation: the research analyst has a knowledge and a web specialist (Day 15), and asks the knowledge one first and the web one only for what the documents don't cover or a site the question names, and the reply pipeline's orchestrator runs a researcher, a writer and an editor (Day 12) | The analyst: 3 prompts and 2 nested loops in 365 lines, a log with a column for the agent, and its cost split by agent. The 2 reports in the local database, from 22 Dec, cost $0.038 a question on average, and no table records the seconds. The reply pipeline: 4 prompts, billed to Claude Code's sign-in and untraced                                                   |
| **What varies by customer, route or version is configuration** the code reads, never a fork            | The routes (`src/lib/routing.ts` and `ROUTES`), the prompt versions (`prompts`), the knowledge base and the eval cases (`content/`), and the generated pages' catalog are configuration. The customer is code                                                                                                                                                                                                                                                                                                                                                                        | A second customer edits the 11 files below that name the company or its teams, and 1 more for the sections a customer may read. The database's check on a request's team lists the 5 teams, so another team also needs a schema statement                                                                                                                                    |
| **Boring technology**: Postgres, a queue, object storage and a serverless runtime                      | Postgres on Neon, Inngest for the queue and the crons, and Vercel's functions. There is no object storage: the inbox keeps each upload's bytes in Postgres, and a recording keeps only what the model saw in it                                                                                                                                                                                                                                                                                                                                                                      | Nothing today: 18 uploads take 1 MB in the local database. At volume the uploads grow the database, and a batch takes at most 4 MB on Vercel                                                                                                                                                                                                                                 |

**A new customer** changes 11 files outside the tests and fixtures, each of
which names the company or its teams:

1. `src/lib/request-model.ts`: the 5 team ids and their labels.
2. `src/lib/schema.ts`: the check on a request's team.
3. `src/lib/intake.ts`: what each team owns, and an example title set in "the
   Porto warehouse".
4. `src/lib/system-prompt.ts`: the 5 teams, IT for security incidents and
   People for HR matters and pay.
5. `src/lib/generate.ts`: the 5 teams' labels, for the page builder.
6. `src/lib/documents.ts`: an invoice filed to finance, an email to support
   or operations, and a letter or a job posting to operations.
7. `src/lib/explainer.ts`: the support team, in the reply pipeline's 4
   prompts.
8. `src/lib/investigate.ts`: the operations and support teams, in the
   analyst's prompt.
9. `src/lib/frameworks/researcher.ts`: the same teams, in Day 23's research
   agent.
10. `src/lib/memory.ts`: "the finance team", in the memory extractor's
    example.
11. `cli/eval-generate.ts`: "Fieldstone Supply, a software company with
    offices in Lisbon and Porto".

Beside them, `src/lib/knowledge-tools.ts` names the 2 sections a customer
may read, and 8 files' prompts call the assistant WorkBot. The knowledge
base's 5 sections are WorkBot's own layout, which
`content/knowledge/AGENTS.md` describes and the policy pages read, and a
customer's documents fill them.

**A new request field**, optional, filed from the form and by triage, stored,
and shown on the request's page and in the list, touches 9 files:
`src/lib/schema.ts` (a statement), `src/lib/request-model.ts`,
`src/lib/requests.ts` (its columns and insert), `src/lib/intake.ts` (the
triage field), `src/app/requests/actions.ts` (the form's values), the form,
the detail and the table (`request-form.tsx`, `request-detail.tsx`,
`requests-table.tsx`) and a test. A required field touches 16, as every path
that files a request has to give it: add `documents.ts`, `inbox.ts`,
`document-store.ts`, and for the generated pages' form, `catalog.ts`,
`file-request.ts`, `generated-ui.tsx`, whose `submit_request` copies the 4
fields, and `generate.ts`, whose instructions name them. No field was added, so these counts stand in for the time
to add one.

**The public site** is 111 lines of page in 3 files (`page.tsx`,
`layout.tsx` and `globals.css`), with 9 files around them: its
`package.json`, its Next.js, TypeScript and ESLint configurations,
`.gitignore`, the README, `AGENTS.md`, `CLAUDE.md` and the favicon.

**The 4 questions:**

1. **How many places does adding a field touch?** 9 files, or 16 for a
   required field.
2. **What happens when a provider is down?** A call that fails for a passing
   reason goes to the other size. OpenAI's model, last in each chain, is left
   out without its key, which no environment has, so the chain ends after the
   second Anthropic model. An Anthropic outage stops the chat, the documents'
   extraction, triage and every agent, and the chat says so in one sentence,
   as rehearsed with `OUTAGE` on Day 24.
3. **Can one engineer run the whole thing locally?** Yes: `pnpm dev` and
   `pnpm inngest`, on Homebrew's Postgres or the embedded one, with the model
   key in the app's local env file. The reply pipeline and the Claude Agent
   SDK's comparison also need Claude Code signed in, and the browser tools
   need Chrome.
4. **Can an agent regenerate this part from configuration?** The routes, the
   prompt versions, the knowledge base, the eval cases and the page catalog,
   yes. The customer, no: it is 11 files of code. Nor the analyst's design,
   whose 3 prompts and 2 loops are code.

**The 2 migrations,** picked by cost:

1. **The customer, into configuration.** The largest count in the table, 11
   files, and every new customer pays it again, as a fork. This week connects
   WorkBot to a customer's own systems.
2. **The analyst's delegation, measured against one agent.** The one cost
   paid again on every question, in dollars and seconds, through 3 prompts
   and 2 loops that no eval asked for.

Not chosen:

- **The request field's 9 files** are the price of a typed column, and no
  field has been asked for.
- **The reply pipeline's subagents** run only in the terminal, on Claude
  Code's sign-in, and are the next delegation to measure.
- **The site's 9 files** stay, as a public page with no database is a
  different thing from the app: folding it in would take 2 root layouts and
  a domain decision, to save them.
- **The unused embeddings** cost a module and a database extension. `find`
  falls back to words without them, and Neon, Homebrew's `pgvector` and
  PGlite's extension all give the database the extension it needs to open.

**One agent against several.** `pnpm compare:agents`, at `d118c93` on 29
Dec, ran the golden set's 18 answer cases through the analyst as it was, on
the research route (Opus) with its 2 specialists on the read route (Haiku),
and through one agent holding the same tools, on each model. Each design
read the sections a customer may read, as the request page's Investigate
does, and Opus judged every report against its case's criteria. The run took
about 4 minutes and $3.13, the judge's $0.61 included.

| Design                    | Score | Spread | Dollars per question | Seconds per question | Model calls |
| ------------------------- | ----- | ------ | -------------------- | -------------------- | ----------- |
| Analyst and 2 specialists | 1.00  | 0.00   | $0.0381              | 18 s                 | 133         |
| One agent, Opus 5.5       | 1.00  | 0.00   | $0.0988              | 15 s                 | 79          |
| One agent, Haiku 5.5      | 1.00  | 0.00   | $0.0029              | 8 s                  | 80          |

The rule, set before the run, in the commit that added the script: a
design within the noise of the best score is as good as the best, and the
cheapest of those wins. Every report scored 1.00, so the noise is 0 and the
3 tie, and one agent on Haiku wins, at a thirteenth of the analyst's
dollars and under half its seconds. The delegation added cost, time, 2
prompts and a nested loop, and no score. The tie is also the result's
limit: these 18 cases are too easy to tell the designs apart, so a harder
question could still show a gap, which a set with harder research cases
would measure. `investigate` is now that one agent, the research route
puts Haiku first with Opus behind it, and the script went in the same
commit.

**The 2 migrations, before and after:**

| The customer, into configuration                       | Before, at `ebcb896`                                                 | After, at `12957ae` (#227)                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Files a new customer changes                           | 11 that name the company or its teams, 1 for its sections, 8 prompts | 1, `content/customers/<id>.json`, 59 lines, read by `src/lib/customer.ts`   |
| Files outside tests and fixtures that name the company | 1                                                                    | 0                                                                           |
| Files outside tests and fixtures that name its teams   | 10                                                                   | 1, the shipped schema statement, which a statement after it undoes          |
| The system prompt                                      | 199 words                                                            | The same text, byte for byte, pinned by its hash in `system-prompt.test.ts` |
| The smoke subset in CI: chat, extraction, triage       | 0.97, 1.00, 0.94                                                     | 0.97, 1.00, 1.00, within the noise                                          |

| The research analyst, one agent           | Before: the analyst and 2 specialists | After: one agent, at `0efbbaf` (#228) |
| ----------------------------------------- | ------------------------------------- | ------------------------------------- |
| Lines in `src/lib/investigate.ts`         | 375                                   | 232                                   |
| Prompts and agents                        | 3 and 3                               | 1 and 1                               |
| Score on the golden set's 18 answer cases | 1.00                                  | 1.00                                  |
| Dollars per question                      | $0.0381                               | $0.0029                               |
| Seconds per question                      | 18 s                                  | 8 s                                   |
| Model calls per question                  | 7.4                                   | 4.4                                   |

Neither migration touched the request's columns, so a field still touches 9
files, or 16 for a required one, and the deploy units stay at 1, with the
site built in CI and deployed nowhere. No field was added on Day 26, so the
count stands in for the time to add one. The decision is D18 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md), and
the principles a design is held to from here are in
[`brain/architecture/principles.md`](../brain/architecture/principles.md).
