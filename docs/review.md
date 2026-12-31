# WorkBot, for a security review

One page for a customer's security reviewers. Each claim names where to
check it. The full answers are in [`docs/questionnaire.md`](questionnaire.md),
the detail in [`docs/security.md`](security.md) and
[`docs/isolation.md`](isolation.md), and the state of each control, run or
only written, in [`docs/release-checklist.md`](release-checklist.md).

## The architecture

A customer's own deployment, as `infra/gcp` writes it for Harbor Dental
(`harbor-dental.tfvars`): its own project, one host, and a private
database. The dashed lines are trust boundaries.

```mermaid
flowchart LR
  subgraph internet["The internet (untrusted)"]
    staff["Staff's browsers"]
    pages["Public pages the agent reads"]
  end
  subgraph project["The customer's project (its own network and key)"]
    lb["Load balancer, TLS, one host"]
    subgraph app["App tier: reached only from the load balancer"]
      web["Web and API (Cloud Run)"]
      rt["Realtime server"]
    end
    subgraph data["Data tier: no public address"]
      db[("Postgres (Cloud SQL), row-level security")]
      sm[("Secret Manager")]
    end
    kms["KMS key: encrypts the database and every secret"]
    egress["Egress proxy: allowlist, every request logged (built on the cluster; open on Google Cloud)"]
  end
  subgraph providers["Subprocessors"]
    model["Model provider (Anthropic; OpenAI behind it)"]
  end
  staff -- "HTTPS, a key or a session" --> lb
  lb --> web
  lb -- "/realtime" --> rt
  web -- "private network" --> db
  rt --> db
  web -- "its own identity" --> sm
  db -. "encrypted under" .-> kms
  sm -. "encrypted under" .-> kms
  web -- "every call out" --> egress
  egress -- "HTTPS" --> model
  egress -- "listed hosts only" --> pages
```

## Where the data goes

- **Into the database,** under the customer's key: requests, documents'
  records, conversations and the people who sign in. No public address
  reaches it (`infra/gcp/main.tf`).
- **To the model provider,** for each call: the conversation and the
  tools' results, nothing else, through the egress proxy. Traces keep no
  prompt or reply (`src/lib/tracing.ts`).
- **To the workflow engine,** Inngest Cloud unless it is self-hosted:
  each event's data, such as a document's id, and a channel message's
  text and the sender's phone (`src/inngest/events.ts`). Harbor's
  decision is a self-hosted engine, which isn't built yet
  (`docs/hosting.md`).
- **To the analytics:** events that name records, never a person
  (`src/lib/analytics.tsx`).
- **For embeddings and search,** when their keys are set: Voyage
  receives the person's question for the knowledge base's search, and
  Brave the research agent's queries.
- **The voice line** uses the browser's own speech recognition, which in
  Chrome sends the audio to Google (`src/lib/speech.ts`).
- **Nowhere else, on the cluster:** the proxy refuses every host not on
  its list, and logs every request (`infra/egress`). On Google Cloud,
  the services still reach the internet directly; making the proxy the
  only route there is open (`docs/isolation.md`).

## Who can read it

- **Staff,** by role: viewer, agent or admin, checked on every page,
  action, route and tool, below the model (`src/lib/auth.ts`,
  `src/lib/acting.ts`).
- **Other customers:** never. Every row carries its customer under a
  row-level security policy, and a regulated customer gets a stack of its
  own (`src/lib/schema.ts`, `docs/isolation.md`).
- **The services:** one identity per environment, which may read only
  its own secrets; every read is logged (`infra/gcp/main.tf`).
- **Operators:** whoever holds the cloud project's owner roles, which
  the customer grants.

## When someone tricks the AI

- **No fix in the prompt:** prompt injection has no foolproof fix there,
  so the defense is in code:
  - the model can call only the tools the person's role allows;
  - every write outside WorkBot asks the person first;
  - pages are read through a boundary that refuses private addresses,
    and then the proxy's allowlist.
- **The worst a tricked model can do:** what the person it acts for
  could do, and only after their yes (`docs/security.md`, Injection).
- **Tested:** 20 injection attempts run as an eval, and their smoke
  cases gate every change to a prompt, a tool or a model
  (`src/lib/eval-security.ts`).

## How long data is kept, and how it ends

- **Retention:** traces are kept 90 days, a document's bytes and a
  spreadsheet 30, sessions 7. A nightly job deletes what outlived its
  window and counts what it removed (`content/defaults.json`,
  `src/lib/retention.ts`).
- **What stays until deleted:** requests, records and conversations.
- **Ending a customer:** delete its project, which ends its database,
  backups and key with it. A customer on the shared deployment is
  deleted by hand, as no command does it yet.

## What this page doesn't cover

- **Nothing is applied in a cloud account yet.** The cloud controls are
  written and tested as plans, and run on a local cluster; the checklist
  marks each.
- **Not built:** multi-factor authentication, a log of who read which
  patient's record, TLS to the database inside the network, and a
  business associate agreement.
- **The model provider's own controls:** its terms and the contract
  govern them.
- **The customer's side:** its identity provider, its devices and its
  network.
