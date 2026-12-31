# Hosting: where WorkBot runs, what it costs, and where it should run

Day 34. A customer asks where WorkBot should run in their world, what it
will cost and who will operate it. This note maps WorkBot onto a
neo-cloud and the 3 major clouds, prices it at 1,000 and 100,000 monthly
users, and recommends a platform for each customer in `content/customers/`.
[`docs/deploy.md`](deploy.md) has the steps for the account owner, and
D25 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md)
the decision.

WorkBot is 2 container images and a database
([`Dockerfile`](../Dockerfile)):

- **`web`:** the Next.js server, 591 MB.
- **`tools`:** the realtime server and the operator's commands, 3.2 GB.
  It carries the musl builds of every native package beside the glibc
  ones, as the lockfile doesn't record a package's C library.
- **Postgres with pgvector.**
- **Around them:** a job engine (Inngest), a browser service for the
  agent that browses, and the model's API.

## The map

| Part                      | Neo-cloud                       | AWS                               | Google Cloud                         | Azure                                 |
| ------------------------- | ------------------------------- | --------------------------------- | ------------------------------------ | ------------------------------------- |
| Web tier (`web` image)    | Vercel Functions                | ECS on Fargate, behind an ALB     | Cloud Run service                    | Container Apps                        |
| Realtime server (`tools`) | Render web service, 2 instances | ECS on Fargate, 2 tasks, ALB path | Cloud Run, CPU always allocated      | Container Apps, 2 replicas            |
| Postgres with pgvector    | Supabase (or Neon)              | RDS for PostgreSQL                | Cloud SQL for PostgreSQL             | Azure Database for PostgreSQL         |
| Preview databases         | A Neon branch per pull request  | A snapshot restored per preview   | A clone per preview                  | A restored server per preview         |
| Jobs and workflows        | Inngest Cloud                   | Inngest Cloud, or self-hosted     | Inngest Cloud, or self-hosted        | Inngest Cloud, or self-hosted         |
| Operator commands, crons  | Inngest's crons; a laptop       | ECS tasks from `tools`            | Cloud Run jobs from `tools`          | Container Apps jobs                   |
| Browser for the agent     | None (falls back to page text)  | Playwright server on Fargate      | Playwright server on Cloud Run       | Playwright server on Container Apps   |
| Secrets                   | Vercel and Render settings      | Secrets Manager                   | Secret Manager                       | Key Vault                             |
| Identity for the app      | Platform tokens                 | An IAM task role                  | A service account                    | A managed identity                    |
| Network                   | Public, TLS everywhere          | VPC, private subnets, NAT gateway | VPC with Cloud SQL's private address | VNet                                  |
| Model                     | Anthropic's API                 | Anthropic's API, or Bedrock       | Anthropic's API, or Vertex AI        | Anthropic's API, or Microsoft Foundry |

A regulated customer may accept a model only through its cloud's own
endpoint, such as Bedrock, Vertex AI or Microsoft Foundry, in a named
region. For each one, check where inference runs, who processes the data,
and which agreement covers it. WorkBot reaches a model through
`src/lib/providers.ts`, so a cloud's endpoint is one more provider there.

### Left out, and why

- **A cloud queue** (SQS, Pub/Sub, Service Bus) would duplicate Inngest,
  which already retries, orders the work per key and keeps dead letters
  ([`docs/execution.md`](execution.md)). Inngest can be self-hosted inside
  the cloud account when its terms require it.
- **Object storage** (S3, Cloud Storage, Blob Storage) can wait. Each
  document is about 100 KB and kept 30 days, which comes to about 20 GB at
  100,000 users. Postgres holds that without strain. Object storage arrives with large recordings, which a function's 4.5 MB body limit already sends elsewhere, or a retention measured in years.
- **A cache** (ElastiCache, Memorystore): the page cache and the chat's
  state live in Postgres, and nothing is slow enough to need one.
- **Kubernetes** (EKS, GKE, AKS): 2 images and 2 services don't need a
  cluster, and a managed container service runs them with less to operate.

## What it costs

### The 3 assumptions

- **Use:** a monthly user has 20 chat turns and sends 2 documents.
- **Model cost, on the small model (Haiku 5.5):**
  - **A document:** $0.0005 to read, from the traces of Day 33's load test
    (900 calls, $0.20, for 400 good documents).
  - **A turn:** $0.0008, from Haiku's prices for a turn of about 6,000
    input tokens and 300 output.
- **Server time:** a turn holds a server about 8 s, mostly waiting on the
  model. Traffic is concentrated in working hours, so a peak holds about 25
  turns at once at 100,000 users.

The model's bill follows from them: 20,000 turns and 2,000 documents a
month cost $17 at 1,000 users; 2,000,000 turns and 200,000 documents
cost $1,700 at 100,000. On the large model, at 40 times the list price
(37 times an answer, as Day 36's game day measured), the
100,000-user line would be about $34,000. That is why every task stays on
the small model unless its eval says otherwise (D16).

### The totals

These are planning estimates at list prices in December 2026. They are
not quotes: each line names its unit, so the owner can check it on the
platform's pricing page before signing.

**Neo-cloud: Vercel, Supabase, Inngest Cloud, Render, Neon previews**

| Line                                                       | 1,000 users | 100,000 users |
| ---------------------------------------------------------- | ----------- | ------------- |
| Vercel Pro, 1 seat; functions' active CPU and memory       | $20         | $145          |
| Supabase Pro; compute Micro, then Large; storage past 8 GB | $25         | $130          |
| Inngest: past the free executions, then usage              | $99         | $199          |
| Render: 2 realtime instances, Starter, then Standard       | $14         | $50           |
| Neon: a branch per pull request                            | $0          | $19           |
| Model                                                      | $17         | $1,700        |
| **Total**                                                  | **$175**    | **$2,243**    |

**Google Cloud: Cloud Run, Cloud SQL, Secret Manager, Inngest Cloud**

| Line                                                                    | 1,000 users | 100,000 users |
| ----------------------------------------------------------------------- | ----------- | ------------- |
| Cloud Run web: 1 minimum instance, then per request-second (8 s a turn) | $52         | $425          |
| Cloud Run realtime: 2 instances, CPU always allocated                   | $50         | $50           |
| Cloud SQL: 1 vCPU and 3.75 GB, then 2 vCPU, with a standby              | $52         | $217          |
| Load balancer, for one host over both services                          | $18         | $25           |
| Secret Manager, Artifact Registry, logging                              | $6          | $30           |
| Inngest                                                                 | $99         | $199          |
| Model                                                                   | $17         | $1,700        |
| **Total**                                                               | **$294**    | **$2,646**    |

**AWS: ECS on Fargate, RDS, ALB, Secrets Manager, Inngest Cloud**

| Line                                                    | 1,000 users | 100,000 users |
| ------------------------------------------------------- | ----------- | ------------- |
| Fargate web: 2 tasks of 0.5 vCPU, then 4 of 1 vCPU      | $36         | $144          |
| Fargate realtime: 2 tasks of 0.25 vCPU                  | $18         | $18           |
| Application Load Balancer                               | $22         | $40           |
| NAT gateway, for private tasks to reach the model's API | $35         | $45           |
| RDS: db.t4g.small, then db.m7g.large in Multi-AZ        | $27         | $263          |
| Secrets Manager, CloudWatch logs                        | $9          | $44           |
| Inngest                                                 | $99         | $199          |
| Model                                                   | $17         | $1,700        |
| **Total**                                               | **$263**    | **$2,453**    |

| Monthly total | 1,000 users | 100,000 users | Model's share at 100,000 |
| ------------- | ----------- | ------------- | ------------------------ |
| Neo-cloud     | $175        | $2,243        | 76%                      |
| Google Cloud  | $294        | $2,646        | 64%                      |
| AWS           | $263        | $2,453        | 69%                      |

- **At 1,000 users the platform is most of the bill,** and most of that
  is minimums that don't scale down:
  - Inngest's plan: the domain events' delivery every 5 minutes, and the
    crons, run at any traffic.
  - A database that runs all month.
  - On AWS, a load balancer and a NAT gateway.
  - On Google Cloud, a minimum instance kept warm.
- **At 100,000 users the model dominates,** and the platforms are within
  about 18% of each other.
  - The first line to move is Cloud Run's per request-second billing.
    It charges a turn's whole 8 s of waiting, where Vercel bills active
    CPU apart from memory and Fargate bills the task, not the request.
  - A turn that holds a server longer moves Cloud Run's line first; more
    turns per user move the model's.
- **What the bill doesn't show:** the people who run it. On AWS and
  Google Cloud, someone owns the network, the IAM policies and the
  database's upgrades.
- **Splitting the bill:** a project or account per environment, and labels
  on the resources that take them, split the platform bill by app,
  environment and tier. The traces already split the model's bill by
  tenant and task (`/admin/traces`).

## Recommendations

### Fieldstone Supply: the neo-cloud

**Decision:** run Fieldstone on Vercel, Supabase, Inngest Cloud and Render,
in EU regions, with a Neon branch per pull request.

1. **Nobody at Fieldstone runs a network.** It is a software company of
   2 offices with no cloud estate, landing zone or platform team. A
   neo-cloud has no VPC, NAT gateway or IAM policy for anyone to own, and
   its previews come with a database each.
2. **The move to a major cloud is a runbook, not a rebuild.** The images
   and Postgres go anywhere, and `docs/deploy.md` has the Google Cloud
   steps. At Fieldstone's size, the neo-cloud is also the cheapest of the 3.

**What it gives up:**

- **A database standby:** Supabase Pro has none.
- **Private networking** to Fieldstone's own systems.
- **One contract:** the bill comes from 4 vendors, not 1.

**The answer changes when** a customer of Fieldstone's asks for its data in
Fieldstone's own cloud account, Fieldstone takes on a regulated data
class, or someone there comes to own a cloud estate.

### Harbor Dental: Google Cloud

**Decision:** run Harbor on Google Cloud, in a US region, with Cloud Run,
Cloud SQL with a standby, and Secret Manager. Inngest is self-hosted in
the project, and the model is reached under Google's terms.

**What is built today is less** (Day 37's security review): `infra/gcp`
calls Anthropic's own API with its key, and uses Inngest Cloud's keys,
whose events carry a channel message's text and the sender's phone. No
self-hosted engine and no Vertex AI provider are built. Until they are,
Harbor's patient data needs a BAA with Anthropic and Inngest as well as
Google, or isn't sent.

1. **Patient data needs a business associate agreement from every
   vendor that touches it.** On the neo-cloud, that is 4 or 5 vendors,
   several of them only on enterprise plans. Google signs one BAA, which
   would cover the services above once the engine and the model run
   inside the project, as the decision intends. Before signing, check each one against
   Google's list of HIPAA-covered services: Cloud Run, Cloud SQL, Secret
   Manager, and the model on Vertex AI.
2. **The bill is close at Harbor's size,** and a standby database, a
   private network and audit logs come with the platform.

**What it gives up:**

- **Simplicity:** someone owns the project's network, IAM and upgrades.
- **Previews:** they cost more than a Neon branch.
- **Inngest Cloud:** it is replaced by a self-hosted engine, which Harbor
  runs and watches.

**The answer changes when** Harbor's group has an AWS or Azure estate
already, as an existing agreement and security review outweigh the rest.
The same images then go to ECS or Container Apps.
