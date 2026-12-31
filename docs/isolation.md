# Isolation, keys and scale

Day 36. This hardens WorkBot for a regulated customer, Harbor Dental, whose
conversations carry patient data. It keeps the customer's data apart from
other customers and from the internet, puts its keys where they can be
accounted for, and shows how the system holds up under growth and failure.
D27 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md)
records the decision, and [`docs/questionnaire.md`](questionnaire.md)
answers a vendor review from what is built.

## The network: 3 tiers and one way out

| Tier                    | On Google Cloud (`infra/gcp`)                                               | On the cluster (`infra/kubernetes`, `infra/chart`)                                 | Reached from                   |
| ----------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------ |
| Edge, the public tier   | The load balancer and its certificate, the only public address              | Traefik, serving the Gateway                                                       | The internet                   |
| App, the private tier   | Cloud Run, whose ingress is the internal load balancer only                 | Each tenant's namespace, whose policy admits only itself, the gateway and KEDA     | The edge                       |
| Data, the isolated tier | Cloud SQL with no public address, on private service access                 | Each tenant's own Postgres, in its namespace                                       | The app tier                   |
| Google's own services   | Private Google Access on the subnet, Google's counterpart of a VPC endpoint | None needed                                                                        | The app tier                   |
| The way out             | Not built: the services reach the internet directly (open items)            | The egress proxy, Squid, under a policy that leaves every other pod no other route | The app tier, to its allowlist |

- **The egress proxy** (`infra/egress`) is the one way out:
  - **What passes:** the hosts WorkBot calls (`allowlist.txt`), and the
    hosts each customer asked the agent to read
    (`customers/<id>.txt`).
  - **What's refused:** anything else gets a 403. A listed name that
    resolves to a private address is refused too.
  - **The log:** every request is logged, allowed or not.
- **Every call out goes through it:**
  - The chart gives each container `HTTPS_PROXY` with
    `NODE_USE_ENV_PROXY=1`, so Node's own fetch, the model SDKs' included,
    goes through it.
  - The pages WorkBot reads (`src/lib/web.ts`) check the address first,
    then go through the proxy.
  - The browser agent's boundary (`src/lib/browser-bounds.ts`) tunnels
    through it for every host but the start site.
- **Squid's configuration:**
  - Its rules run top to bottom, the first match decides, and the list
    ends with `deny all`.
  - It drops its privileges before opening its logs, so the log is a file,
    which the image's entrypoint follows onto the container's output.
  - It sizes its table of open files to the process's limit. Under
    containerd that limit is about a billion, so Squid ran out of memory at
    its first start; `max_filedescriptors 4096` fixed it.
- **The evidence, on kind:**
  - From a pod, `api.anthropic.com` answered 401 through the proxy, and
    `example.com` was refused with 403. Both are in the proxy's log:
    `TCP_TUNNEL/200 CONNECT api.anthropic.com:443` and
    `TCP_DENIED/403 CONNECT example.com:443`.
  - A direct connection to `1.1.1.1:443`, around the proxy, timed out
    under the network policy.
  - The release's smoke suite passed with every model call through the
    proxy: chat 0.97, extraction, triage and security 1.00, $0.21.

## Keys and their audit

- **A key per environment.** On Google Cloud, each environment has its
  own KMS key, rotated every 90 days.
- **Envelope encryption.** Cloud SQL and every Secret Manager secret are
  encrypted under that key. Each service's data keys are encrypted by a
  key that never leaves KMS, and the secrets are replicated in the
  environment's region alone.
- **The agent's credentials.** A person's integration tokens are sealed
  with `SECRETS_KEY` (Day 30, `src/lib/secrets.ts`), which is one of those
  secrets, so the same key covers them.
- **The audit.** Secret Manager's and KMS's data-access logs, which are
  off by default, are on, so every read of a secret and every use of the
  key is logged with who and when.
- **The test.** `terraform test` plans each environment on mocked
  providers and checks the rotation, the database and every secret under
  the key, both logs, and Private Google Access. It passes 4 of 4,
  Harbor Dental's run included.
- **On the cluster,** the keys are Kubernetes Secrets written through
  write-only arguments, with no KMS. A managed cluster would encrypt them
  under the cloud's KMS, as GKE's application-layer secrets encryption
  does.

## A stack for one customer

| Option                                  | What keeps the tenant apart                                   | What it costs to run                                   |
| --------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------ |
| A tenant column with row-level security | Postgres's policies (Day 30), in a database the tenants share | Nothing more: the default for most customers           |
| A namespace and a database per tenant   | A network policy, and a Postgres and Secrets of its own       | A second stack's pods on the cluster, and its upgrades |
| A project per tenant                    | Google Cloud's own boundary: its network, database and key    | A whole environment, its bill and its pipeline         |

- **On Google Cloud,** `infra/gcp/harbor-dental.tfvars` sets one more
  variable, `tenant`, and gives Harbor Dental its own project, network,
  database, key, identity and host, from the same root.
- **On the cluster,** `infra/kubernetes` makes a namespace per tenant
  (`infra/kubernetes/tenant`), with its own Secrets and a policy that
  admits traffic only from the namespace itself, the gateway and KEDA.
  Moved blocks carried Day 35's namespace and Secrets to the shared
  tenant with no rewrite.
- **Why a policy:** a namespace alone keeps nothing apart, as every pod
  reaches every other until a policy says otherwise.
- **Harbor's release:**
  `NAMESPACE=harbor-dental CUSTOMER=harbor-dental VALUES=infra/kubernetes/tenants/harbor-dental.yaml infra/release.sh <tag>`
  releases its stack into its namespace, with its web image built with
  `CUSTOMER=harbor-dental`, on its own host.
- **The evidence, on kind:**
  - `harbor.localhost` serves Harbor's assistant, Molar, and the shared
    host serves WorkBot's, both healthy through the one Gateway.
  - From the shared namespace, a connection to Harbor's database timed
    out; from Harbor's own pod, it connected.

## Capacity for 10 times the load

Today's line is Day 34's 1,000 users, so 10 times is 10,000. The volumes
come from Day 34's assumptions (`docs/hosting.md`): a monthly user has 20
chat turns and sends 2 documents. A turn is about 6,000 input tokens and
300 output, and the peak holds 25 turns at once at 100,000 users, so 2.5
at 10,000.

| Resource                         | At 10,000 users, at the peak                                                      | The limit                                                                                    | What gives first                                                           |
| -------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| The model provider's rate limits | 2.5 turns at once, 8 s each: 0.3 turns/s, 112,500 input tokens a minute           | The organization's tier, on Anthropic's Console and in each answer's `anthropic-ratelimit-*` | A tier too low; the chain then falls to the large model                    |
| The queue                        | 20,000 documents a month: under 0.1 a second at the peak, 2 to 3 model calls each | Inngest's 10 steps at once, and 2 per sender                                                 | A tenant's import, held to its own 2 slots (runbook 2)                     |
| Database connections             | Up to 10 per process: 4 web, 2 realtime with a listener each, a job               | Postgres's 100; Cloud SQL sets its own by the machine's memory                               | 7 web replicas: 70, with the realtime servers' 22 and a job's 10, past 100 |
| Worker memory                    | 122 to 175 MiB a web pod after the bench                                          | 1 GiB a pod                                                                                  | Not near                                                                   |
| The API                          | Every request's list and filing                                                   | 2,470 calls a second on one machine, measured below                                          | The bench's own process, on that machine                                   |
| Egress cost                      | About 24 KB a turn to the model: 200,000 turns, about 5 GB a month                | About $0.12 a GB out of Google Cloud                                                         | Not near                                                                   |

- **What to watch:** each bottleneck's saturation, with an alert on the
  trend as well as the threshold:
  - the share of failing calls and the day's spend, which the watch
    already alerts on (`src/lib/alerts.ts`);
  - the documents still `received`, which KEDA reads;
  - the web pods' CPU against what they request;
  - the database's connections against its limit.

### The bench, to the first bottleneck and past it

`pnpm bench` (`apps/web/cli/bench.ts`) creates and lists requests on a
running deployment with 4, 8, 16, 32 and 64 workers, 30 s a level.

- **Where it ran:** as a helm test, in the cluster it loads.
- **When a level breaks:** over 1% of its calls fail, its p95 passes 2 s,
  or it does fewer calls a second than the level before.
- **The machine:** one kind node, with 15 CPUs and 8 GB, runs the bench,
  Postgres and every replica.

| Round | Best calls/s | Workers at the best | What broke                                                                                          | How we knew                                                                                                     | The fix                                                                    |
| ----- | ------------ | ------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1     | 280          | 4                   | The list returned every row                                                                         | Each list grew from 375 KB to 1.5 MB; 8 workers did 136 calls/s, 32 did 90                                      | `GET /api/requests` returns the newest 100                                 |
| 2     | 1,412        | 8                   | One web replica took every request                                                                  | KEDA scaled on the queue alone, which requests never fill: 1 replica throughout, and 16 workers did less than 8 | A CPU trigger beside the queue's, at 70%, and metrics-server for it        |
| 3     | 1,434        | 16                  | Every call by one key rewrote the key's `used_at`, so an integration's calls queued on one row lock | 4 replicas did no better than 1, while no pod used a full core and the node used 6 of its 15                    | A key is marked used at most once a minute, in the statement that reads it |
| 4     | 2,470        | 64                  | Nothing failed: 32 and 64 workers did the same                                                      | The bench's one process used a full core, and Postgres 2.3                                                      | Next: several bench processes, on a machine of their own                   |

Round 4 is 8.8 times round 1, with no call failing at any level. The
p95 at 64 workers was 46 ms. The schema's statements, which a reference
run found deadlocking with inserts as new replicas started, never showed
here: each starts under an advisory lock in one transaction (Day 33),
and the requests' list already has its index.

## Runbooks

### 1. A model provider down for an hour

- **The signs:**
  - The watch's alert to `ops`: over 10% of the last hour's calls
    failing.
  - `/admin/traces` shows the errors by model, and `/admin/evals` shows
    the day's failovers.
  - The chat's "WorkBot cannot reach its model right now" appears only
    when every model of its route has failed.
- **First checks:**
  - Are the errors one model's or one provider's? `/admin/traces`
    groups them.
  - Are they a passing kind (5xx, 429, 408, no connection), which the
    chain hands on, or a 400 or 401, which it doesn't?
  - What does the provider's status page say?
- **Actions:**
  - **The chain falls back by itself:** the other size, then the other
    provider when its key is set.
  - **Watch the spend:** on the large model, each answer costs about 37
    times as much (the game day below). The watch alerts past
    `ALERT_DAILY_DOLLARS`.
  - **For an outage expected to last,** pin the task to the provider
    that answers with `ROUTES`, such as `chat=openai/small`, instead of
    paying for the large model.
  - **Tell the customer** if replies are slower: the p95 doubled in the
    rehearsal.
- **Over when:** the failing share stays under 10% for an hour, the
  failovers stop, and `ROUTES` is back as it was.

### 2. A tenant that imports a million records

- **The signs:**
  - The documents still `received` climb.
  - KEDA holds the web tier at its maximum.
  - One sender fills `/admin/jobs`.
- **First checks:**
  - Is it one sender? Each sender has 2 of Inngest's 10 slots (Day 33),
    so the others should still finish; check their last done times.
  - Are the failures piling up as dead letters?
  - Is the spend climbing, at about $0.0005 a document?
- **Actions:**
  - **Leave the per-sender cap as it is:** it is what keeps the other
    tenants moving.
  - **If the import is a mistake,** cancel that sender's runs on
    Inngest's dashboard, and ask the tenant to send in batches.
  - **If it is real,** estimate its cost (a million documents is about
    $500) and its time at 2 slots, and agree both with the tenant first.
  - **Send the dead letters back** only once the cause is fixed.
- **Over when:** the queue is back to its usual depth, KEDA back to one
  replica, and the dead letters accounted for.

### 3. A worker in a loop

- **The signs:**
  - The day's spend alert, with no rise in traffic.
  - `/admin/traces` shows one name's calls repeating.
  - One run's steps keep climbing on Inngest's dashboard.
- **First checks:**
  - Which function and which run? The trace's name and tenant give
    both.
  - Is it a retry loop (the same step failing), or an agent loop (tool
    calls with no end)?
- **Actions:**
  - **Cancel the run** on Inngest's dashboard.
  - **Make the failure final:** a failure no retry fixes should throw
    `NonRetriableError`, or go through `failFast`, so it stops at once.
  - **For an agent,** check its step and tool limits in
    `src/lib/agent.ts` held.
  - **Fix the cause and deploy,** then send the run's dead letter back
    once.
- **Over when:** the spend is flat again and no run of that function has
  more steps than its kind needs.

## The game day: the small model down

The provider outage was rehearsed with `OUTAGE=claude-haiku-5-5`. That
fails every call to Haiku 5.5 with a 503 before the network. Then:

```
pnpm eval --task chat --smoke --fallback
```

`--fallback` lets the chain hand each failed call on, as production
does. The baseline is the same suite with no outage, run just before. The
answers' traces give each model's calls, latency and cost.

| Run              | Answered by | Chat mean (noise) | Answer calls                                | p50    | p95    | Cost of the run, judge included | Per answer call |
| ---------------- | ----------- | ----------------- | ------------------------------------------- | ------ | ------ | ------------------------------- | --------------- |
| Baseline         | Haiku 5.5   | 0.93 (±0.12)      | 48 ok                                       | 1.37 s | 2.82 s | $0.21                           | $0.0002         |
| Small model down | Opus 5.5    | 0.98 (±0.04)      | 48 to Haiku, failed at once; 48 to Opus, ok | 1.90 s | 4.86 s | $0.58                           | $0.0077         |

- **What the fallback does:**
  - **Quality:** it holds; 0.98 against 0.93 is within the baseline's
    noise.
  - **Latency:** the p95 rises by 2 s.
  - **Cost:** each answer costs about 37 times as much.
- **No reply failed:** every failed call went on to Opus within the same
  step, as a 503 is a passing failure.
- **What the rehearsal found that the runbook didn't say:**
  - **The next model is the large one:** the route's next model is the
    other size, not the other provider, so an outage of the small model
    is a cost incident before it is a quality one. The runbook now says
    to pin the task with `ROUTES` for a long outage.
  - **The eval misnamed its model:** its first line named the model
    under test, not the chain. With `--fallback` it now says that calls
    are handed on.

## Open items

- **A database made before Day 36 isn't under the key:** Cloud SQL
  takes its key only when an instance is made. Such an environment sets
  `database_key = false` until it moves: export, a new instance under the
  key, import, then the cutover.
- **A managed database is reached around the proxy:** the proxy carries
  HTTP alone. `egress.direct` names its address and port, and nothing
  else goes around.

- **On Google Cloud, the proxy isn't the only way out.** The services
  send private ranges through the VPC and reach the internet directly.
  Making it so needs all their traffic through the VPC, and Squid on a VM
  behind Cloud NAT as the only route out.
- **The cluster's Secrets aren't under a KMS:** kind has no KMS. A
  managed cluster's application-layer encryption would put them under
  one.
- **Inside the VPC, the database connection has no TLS:** it runs on
  the private network only. Cloud SQL's server certificate, with
  `sslmode=verify-full`, would add it.
- **Harbor's release runs no evals:** the eval sets are the first
  customer's, so it runs none until Harbor has its own.
- **Two pages still read every request:** `/requests` and `/admin`. The
  API is capped; the pages need their counts and filters in SQL.
- **The page reads' refusals are vague:** a page the proxy refuses reads
  as "Request was cancelled", not as the proxy's refusal.
