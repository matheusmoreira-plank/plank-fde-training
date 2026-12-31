# Deploying WorkBot

Day 34. Steps for the account owner: each one creates billed resources in
someone's account, so whoever holds the accounts runs them, top to bottom.
[`docs/hosting.md`](hosting.md) says which platform fits which customer,
and what each costs. Every piece below was first proven on the stack in
[`compose.yaml`](../compose.yaml): the 2 images, Postgres with pgvector, a
self-hosted Inngest and a Playwright browser server.

## Proven on the stack

On 30 Dec 2026, `docker compose up -d --build` on one laptop, from commit
`bf6acee`:

- **The images:** `web` is 591 MB, and `tools` 3.2 GB.
  - The web container's `/api/health` answered `{"status":"ok","commit":"bf6acee","database":"ok"}`.
  - The self-hosted engine synced the app's 10 functions from
    `http://web:3000/api/inngest`, and rejects an event without its key.
- **The eval smoke gate,** run from the `tools` container, passed:
  - chat 0.98, extraction 1.00, triage 1.00 and security 1.00;
  - extraction rendered its invoices through the browser service;
  - $0.20.
- **The load test,** from the `tools` container against `web` and the
  self-hosted engine:
  - The 4 steady senders' 200 documents were done within 94 s, while the
    noisy sender's 300 took 381 s.
  - Its 100 broken PDFs are the 100 dead letters, and none was lost.
  - 900 model calls, $0.20.
  - Both event consumers moved on their 5-minute deliveries.
- **A realtime instance restarts in 0.2 s,** as it exits at once on
  SIGTERM rather than waiting out the platform's grace period.

## What any target must provide

- **Postgres 16 or later, with pgvector,** reached by a direct
  connection, not a transaction pooler. WorkBot:
  - sets its tenant and role at the start of each session's transaction;
  - takes advisory locks, around the schema and the ticket pulls;
  - holds a LISTEN for the realtime backplane.

  A pooler that lends a connection for one transaction at a time carries
  none of these. Where a platform sets both, WorkBot reads
  `DATABASE_URL_UNPOOLED` before `DATABASE_URL`. The role that connects
  owns the schema, which it applies on its first query, under a lock.

- **The `web` image,** or Vercel's own build, listening on `PORT` (3000),
  with `/api/health` for the platform's health check. It names the commit
  it was built from, given as `COMMIT_SHA` to the build.
- **The `tools` image** for the realtime server (`pnpm realtime`), on its
  own service with 2 or more instances. It must:
  - keep CPU allocated between requests, as its sockets ping every 30 s;
  - keep an idle timeout over 60 s on the load balancer;
  - be stopped with SIGTERM, on which it exits at once.
- **A job engine:** Inngest Cloud, whose Vercel integration sets
  `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`, or a self-hosted Inngest
  at `INNGEST_BASE_URL` with keys of its own.
- **Secrets,** in the platform's secret store, never in an image:
  - `ANTHROPIC_API_KEY`;
  - `SECRETS_KEY`, optional, for people's own tokens;
  - `REALTIME_SECRET`, shared by `web` and `tools`;
  - the Inngest keys;
  - `GITHUB_TOKEN`, `TWILIO_*` and `SLACK_*` where those integrations
    are on.
- **Settings:**
  - `CUSTOMER` at build, as a tenant is a build.
  - `APP_URL`, the public address Twilio signs.
  - `REALTIME_URL`, the realtime server's public `wss://` address.
  - `APP_ENV` outside Vercel.
  - `BROWSER_URL` where a browser service runs.
  - `COOKIE_DOMAIN` when the realtime server has a host of its own, so
    the session cookie reaches it. Serving both under one host, with a
    load balancer that routes `/realtime` to that service, avoids
    widening the cookie.
- **Guardrails before anything runs:**
  - an account or project per environment;
  - a budget with alerts, which alerts without capping the spend;
  - one identity for the services, which can read their secrets and
    nothing else;
  - labels on the resources that take them, for the bill.
- **The first admin,** made once against the new database with
  `pnpm users add "<name>" --role admin`, from the `tools` image.

## The neo-cloud: Vercel, Supabase, Inngest Cloud and Render

1. **Supabase.**
   1. Create a project on the Pro plan in an EU region, such as
      `eu-west-1`, for Fieldstone.
   2. In Database, Extensions, enable `vector`.
   3. Under Connect, copy the direct connection string. Supabase's direct
      connection is IPv6, and Vercel's functions reach it over IPv4 only
      with Supabase's IPv4 add-on, so turn the add-on on.
   4. Supabase's auth and storage aren't used: WorkBot signs people in
      itself (Day 30) and keeps documents in Postgres (`docs/hosting.md`).
2. **Neon for previews,** through Neon's Vercel integration.
   1. Connect it to the Vercel project with "Create a branch for each
      preview deployment". Each pull request then gets a copy-on-write
      branch, which shares its parent's storage until it changes, and the
      integration sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED` on the
      preview.
   2. Make the parent a schema-only branch, with no customer's data, so a
      preview never holds real records.
   3. The integration deletes a preview's branch when its Git branch is
      merged or deleted. This repository keeps its day branches, so their
      databases are deleted by hand, in Neon's console.
3. **Vercel.**
   1. Import the repository with `apps/web` as the root.
   2. Set `CUSTOMER`, `ANTHROPIC_API_KEY` (Sensitive), `REALTIME_URL`,
      `REALTIME_SECRET` (Sensitive) and `APP_URL`.
   3. Set production's `DATABASE_URL_UNPOOLED` to Supabase's direct string.
   4. Set the project's region beside the database, such as `fra1`.
4. **Inngest Cloud.**
   1. Install Inngest's Vercel integration, which sets the 2 keys and syncs
      the functions on every deploy.
   2. Take the paid plan: the domain events' delivery and the crons pass
      the free executions at any traffic.
5. **Render, for the realtime server.**
   1. Create a web service from the image registry, with the `tools`
      image, 2 instances, the command
      `node --import tsx cli/realtime.ts`, and `PORT` 3301.
   2. Set `DATABASE_URL` to the direct string, `REALTIME_SECRET`, `CUSTOMER`
      and `APP_ENV=production`.
   3. Give it a custom domain beside the app's, such as
      `realtime.workbot.example`, set `COOKIE_DOMAIN=workbot.example` on
      Vercel, and set `REALTIME_URL=wss://realtime.workbot.example`.
6. **Guardrails:**
   - a spend limit on Vercel;
   - a spend cap on Supabase;
   - a budget alert in Anthropic's console.
7. **First deploy.**
   1. Push to `main`, and check `/api/health` names the commit.
   2. Make the first admin, from a laptop with production's direct string
      as `DATABASE_URL`.
   3. Open a preview from a pull request, and check it has a branch of its
      own.

## Google Cloud: Cloud Run, Cloud SQL and Secret Manager

From Day 35, Terraform makes all of this (`infra/gcp`), and the one
ordered sequence from an empty project is in
[`docs/infrastructure.md`](infrastructure.md), From an empty project. The
steps below are Day 34's by hand, kept for what each resource is: their
names differ from Terraform's, which names a stack `<tenant or
workbot>-<environment>`, its registry included.

The commands were checked against Google Cloud SDK 586.0.0. Set the names
once:

```sh
PROJECT=workbot-harbor-prod REGION=us-central1 REPO=workbot
SA=workbot-run@$PROJECT.iam.gserviceaccount.com
```

1. **The project, its budget and its APIs.**

   ```sh
   gcloud projects create $PROJECT --labels=app=workbot,env=prod
   gcloud billing projects link $PROJECT --billing-account=<BILLING_ACCOUNT_ID>
   gcloud billing budgets create --billing-account=<BILLING_ACCOUNT_ID> \
     --display-name="WorkBot prod" --budget-amount=3000USD \
     --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 \
     --filter-projects=projects/$PROJECT
   gcloud services enable run.googleapis.com sqladmin.googleapis.com \
     secretmanager.googleapis.com artifactregistry.googleapis.com \
     servicenetworking.googleapis.com compute.googleapis.com --project=$PROJECT
   ```

2. **One identity for the services,** which reads their secrets and
   connects to Cloud SQL, and nothing else.

   ```sh
   gcloud iam service-accounts create workbot-run --display-name="WorkBot services" --project=$PROJECT
   gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/cloudsql.client
   ```

3. **A private address for Cloud SQL.**
   - Cloud Run reaches Cloud SQL through a socket path, which postgres.js
     3.4.9 couldn't take from a URL in the course's reference run; WorkBot
     runs postgres.js 4.3, untested on it. So the database gets a private
     address on the project's network, and the services reach it through
     Direct VPC egress.

   ```sh
   gcloud compute addresses create google-managed-services-default --global \
     --purpose=VPC_PEERING --prefix-length=16 --network=default --project=$PROJECT
   gcloud services vpc-peerings connect --service=servicenetworking.googleapis.com \
     --ranges=google-managed-services-default --network=default --project=$PROJECT
   ```

4. **Cloud SQL,** with a standby, backups and point-in-time recovery.
   - Labels go on from the console or the API: this SDK's
     `sql instances create` has no `--labels` flag.
   - pgvector ships with Cloud SQL's PostgreSQL. The schema creates the
     extension on its first query, as the instance's owner.

   ```sh
   gcloud sql instances create workbot-db --database-version=POSTGRES_17 \
     --edition=ENTERPRISE --tier=db-custom-2-7680 --region=$REGION \
     --availability-type=REGIONAL --storage-size=50 \
     --backup-start-time=03:00 --enable-point-in-time-recovery \
     --network=default --no-assign-ip --project=$PROJECT
   gcloud sql databases create workbot --instance=workbot-db --project=$PROJECT
   gcloud sql users create workbot --instance=workbot-db --password=<GENERATED> --project=$PROJECT
   ```

5. **The secrets,** each read only by the services' identity.

   ```sh
   for name in database-url anthropic-api-key realtime-secret inngest-event-key inngest-signing-key; do
     gcloud secrets create $name --replication-policy=automatic --data-file=- --project=$PROJECT
     gcloud secrets add-iam-policy-binding $name --member=serviceAccount:$SA \
       --role=roles/secretmanager.secretAccessor --project=$PROJECT
   done
   ```

   - Each value goes in from standard input, typed or piped by the
     account owner, never from a file left on disk.
   - `database-url` is
     `postgres://workbot:<password>@<private IP>:5432/workbot`.

6. **The images,** built for x86-64, as Cloud Run runs no other.

   ```sh
   gcloud artifacts repositories create $REPO --repository-format=docker --location=$REGION --project=$PROJECT
   gcloud auth configure-docker $REGION-docker.pkg.dev
   COMMIT_SHA=$(git rev-parse --short HEAD) IMAGES=$REGION-docker.pkg.dev/$PROJECT/$REPO
   docker build --platform linux/amd64 --target web --build-arg COMMIT_SHA=$COMMIT_SHA --build-arg CUSTOMER=harbor-dental -t $IMAGES/web:$COMMIT_SHA .
   docker build --platform linux/amd64 --target tools --build-arg COMMIT_SHA=$COMMIT_SHA --build-arg CUSTOMER=harbor-dental -t $IMAGES/tools:$COMMIT_SHA .
   docker push $IMAGES/web:$COMMIT_SHA && docker push $IMAGES/tools:$COMMIT_SHA
   ```

   - `CUSTOMER` is a build argument, inlined by `next.config.ts`, as a
     tenant is a build: Harbor's images are Harbor's.

7. **The self-hosted engine,** for a customer whose terms keep every
   vendor inside the project. Inngest Cloud is the alternative where its
   agreement is acceptable.
   - Run `inngest/inngest`'s `inngest start` on Cloud Run with
     `--sdk-url=https://<web URL>/api/inngest` and the 2 keys from Secret
     Manager.
   - Give it its own Postgres database and Redis, per Inngest's
     self-hosting guide, as its in-memory state doesn't survive a restart.

8. **The services.**

   ```sh
   COMMON="--region=$REGION --service-account=$SA --network=default --subnet=default --vpc-egress=private-ranges-only --labels=app=workbot,env=prod --project=$PROJECT"
   gcloud run deploy workbot-web --image=$IMAGES/web:$COMMIT_SHA $COMMON \
     --port=3000 --cpu=1 --memory=1Gi --min-instances=1 --max-instances=20 \
     --concurrency=80 --timeout=300 --allow-unauthenticated \
     --set-env-vars=APP_ENV=production,INNGEST_BASE_URL=<engine URL>,APP_URL=<web URL>,REALTIME_URL=wss://<realtime URL> \
     --set-secrets=DATABASE_URL=database-url:latest,ANTHROPIC_API_KEY=anthropic-api-key:latest,REALTIME_SECRET=realtime-secret:latest,INNGEST_EVENT_KEY=inngest-event-key:latest,INNGEST_SIGNING_KEY=inngest-signing-key:latest
   gcloud run deploy workbot-realtime --image=$IMAGES/tools:$COMMIT_SHA $COMMON \
     --port=3301 --cpu=1 --memory=512Mi --min-instances=2 --max-instances=4 \
     --no-cpu-throttling --session-affinity --timeout=3600 --allow-unauthenticated \
     --set-env-vars=APP_ENV=production \
     --set-secrets=DATABASE_URL=database-url:latest,REALTIME_SECRET=realtime-secret:latest
   ```

   - The realtime service keeps CPU allocated, as its sockets ping each
     30 s. Cloud Run sets `PORT` itself, from `--port`, and refuses it as
     an environment variable.
   - Cloud Run ends a request at `--timeout`, at most an hour, and a call's
     page reopens its socket after that.

9. **A browser service for the evals,** which render their invoices in a
   browser: Playwright's server, pinned to playwright-core's version,
   reachable only inside the project. The browsing agent never uses it
   (`src/lib/browser.ts`).

   ```sh
   gcloud run deploy workbot-browser --image=mcr.microsoft.com/playwright:v1.66.1-noble $COMMON \
     --port=3000 --cpu=1 --memory=2Gi --min-instances=0 --max-instances=2 \
     --ingress=internal --no-allow-unauthenticated \
     --command=npx --args=-y,playwright@1.66.1,run-server,--port,3000,--host,0.0.0.0
   ```

10. **Operator commands as Cloud Run jobs,** from the `tools` image: the
    first admin, the evals and the load test.

```sh
gcloud run jobs create workbot-tools --image=$IMAGES/tools:$COMMIT_SHA $COMMON \
  --task-timeout=3600 --command=node --args=--import,tsx,cli/eval.ts,--task,all,--smoke,--gate \
  --set-env-vars=APP_ENV=production,BROWSER_URL=wss://<browser URL>/ \
  --set-secrets=DATABASE_URL=database-url:latest,ANTHROPIC_API_KEY=anthropic-api-key:latest
gcloud run jobs execute workbot-tools --region=$REGION --wait --project=$PROJECT
gcloud run jobs execute workbot-tools --region=$REGION --wait --project=$PROJECT \
  --args=--import,tsx,cli/users.ts,add,<name>,--role,admin
```

- The first admin's key is printed once, in the job's log, which the
  account owner reads and then deletes.

11. **The checks:**
    - `/api/health` names the commit, with the database ok.
    - Inngest's dashboard shows the app's 10 functions synced.
    - The eval job passes its gate.
    - A document sent to `POST /api/documents` reaches the workflow.

## AWS, in brief

The same images run on ECS on Fargate:

- **Services:** `web` behind an Application Load Balancer. `tools` as the
  realtime service, under a path rule on the same load balancer, which
  avoids widening the cookie, with an idle timeout over 60 s.
- **Network:** private subnets, with a NAT gateway for the model's API.
- **Data:** RDS for PostgreSQL in Multi-AZ, with the `vector` extension
  enabled.
- **Secrets:** Secrets Manager, read by the task role alone.
- **Operator commands:** ECS run-task from `tools`.

A cloud queue (SQS) is left out, as Inngest already retries and orders the
work (`docs/hosting.md`). These steps are written as a map, not run: the
customers in `content/customers/` take the neo-cloud and Google Cloud.
