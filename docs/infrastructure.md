# Infrastructure as code: Terraform, a chart, and 3 targets

Day 35. Day 34's deployments were steps for a person to type
([`docs/deploy.md`](deploy.md)). Here they are code that a machine
applies, so a deployment can be repeated, reviewed and rolled back. One
repository and the 2 images of the [`Dockerfile`](../Dockerfile) serve 3
targets. D26 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md)
records the decision.

## The targets

| Target                          | What it is for                                                                                       | Its code                                                               | How it was proven                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Cloud Run, with Cloud SQL       | The default: managed containers, no nodes, for a customer with no platform team (Harbor Dental, D25) | `infra/gcp`, `infra/modules/cloud-run-service`, `infra/gcp/release.sh` | `terraform test` plans staging and production on mocked providers; no account was applied                               |
| Kubernetes, with the Helm chart | A customer whose platform team already runs a cluster (EKS, GKE, AKS) and wants WorkBot on it        | `infra/kubernetes`, `infra/chart`, `infra/release.sh`                  | Run for real on kind: released, scaled on the queue, rolled back, destroyed and recreated                               |
| An Azure VM                     | A customer whose policy allows only VMs it hardens itself                                            | `infra/azure`                                                          | A mocked plan, cloud-init's schema and `systemd-analyze verify` on Ubuntu 24.04, and the unit's container run read-only |

- **The order of preference:**
  1. Managed containers first.
  2. Kubernetes when the customer's platform team runs it.
  3. A VM when policy demands one.
- **What the next one down costs the customer's team:**
  - From Cloud Run to Kubernetes, a cluster to upgrade, its add-ons
    (Traefik, KEDA, the Gateway API's resource types) and its capacity.
  - From Kubernetes to a VM, the operating system's patches, the image's
    hardening, and scaling by hand.
- **The neo-cloud** deployment (Vercel, Supabase, Render) stays as Day 34's
  steps: its platforms configure through their own consoles and
  integrations.

## From an empty project, in order

The one sequence a platform engineer follows, without the vendor present.
Day 37's delivery test had someone else follow it (`docs/findings.md`).
Run each command from the repository's root; `TAG` is the commit's short
hash, `git rev-parse --short HEAD`.

### On a cluster: kind, or a stand-in for an empty account

1. **Install the tools:**
   - Docker, kind 0.33, kubectl, Helm 4 and Terraform 1.17;
   - a Postgres for the platform's state, with a database named
     `workbot_tfstate` (`createdb workbot_tfstate`), or its address in
     `TF_STATE_CONN`;
   - the model's key, as `ANTHROPIC_API_KEY` in `apps/web/.env.local`,
     which `infra/kubernetes/platform.sh` reads into the cluster's Secret.
2. **Build the images:** `infra/build.sh "$TAG" harbor-dental`. This gives
   `workbot-web`, `workbot-tools` and `workbot-browser`, and a web image
   for each customer named.
3. **Make the cluster and release:** `infra/kubernetes/up.sh "$TAG"`, in
   about 7 minutes. It makes the cluster, loads the images, applies the
   platform, releases the shared tenant, and runs its smoke gate. It ends
   with health through the Gateway at http://localhost:8080/api/health.
4. **A tenant's own stack:**
   `kind load docker-image --name workbot "workbot-web-harbor-dental:$TAG"`,
   then
   `NAMESPACE=harbor-dental CUSTOMER=harbor-dental VALUES=infra/kubernetes/tenants/harbor-dental.yaml infra/release.sh "$TAG"`.
   It answers on `harbor.localhost:8080`. It runs no eval gate, as its
   customer has no eval sets yet, and the release says so.
5. **The first admin:**
   `kubectl -n workbot exec deploy/realtime -- node --import tsx cli/users.ts add "<name>" --role admin`,
   which prints the key once. Sign in at `/sign-in` with it.
6. **To take it all down:** `infra/kubernetes/down.sh`.

### On Google Cloud: staging in an empty project

1. **Sign in:** `gcloud auth login` and
   `gcloud auth application-default login`.
2. **Make the project, and link its billing:**
   `gcloud projects create "$PROJECT"`, then
   `gcloud billing projects link "$PROJECT" --billing-account="$BILLING"`.
3. **Enable what Terraform needs first:**
   `gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com storage.googleapis.com --project="$PROJECT"`.
   Terraform enables the other 10 itself (`infra/gcp/apis.tf`).
4. **Make the state's bucket,** the one thing made by hand:
   `gcloud storage buckets create "gs://$BUCKET" --project="$PROJECT" --location=us-central1 --uniform-bucket-level-access --public-access-prevention`,
   then turn on its versioning with
   `gcloud storage buckets update "gs://$BUCKET" --versioning`.
5. **Apply:** set `project` and `domain` in `infra/gcp/staging.tfvars`,
   or a copy for a tenant with `tenant` set. Then:

   ```
   terraform -chdir=infra/gcp init -backend-config="bucket=$BUCKET" -backend-config="prefix=workbot/staging"
   terraform -chdir=infra/gcp apply -var-file=staging.tfvars -var="billing_account=$BILLING" -var="alert_email=$ON_CALL"
   ```

   The services start on Google's placeholder image, which passes their
   probes.

6. **Point the domain:** an A record at the `load_balancer_ip` output.
   The managed certificate becomes active only once it resolves, in up
   to an hour.
7. **Set the secrets' values:**
   `printf %s "$VALUE" | gcloud secrets versions add "<stack>-<name>" --data-file=- --project="$PROJECT"`, where the stack is `workbot-staging`, or the tenant's, such as `harbor-dental-staging`,
   for each of `anthropic-api-key`, `realtime-secret`, `secrets-key`,
   `inngest-event-key` and `inngest-signing-key`. Terraform made each
   with a placeholder version.
8. **Build and push the images,** for the cloud's machines, to the
   `registry` output's address:
   `PLATFORM=linux/amd64 infra/build.sh "$TAG"`, with the tenant's customer for its stack, such as `harbor-dental`. Then tag `workbot-web:$TAG`, or the tenant's `workbot-web-harbor-dental:$TAG`, as `<registry>/web:$TAG`, and `workbot-tools:$TAG` as `<registry>/tools:$TAG`, and push them after
   `gcloud auth configure-docker us-central1-docker.pkg.dev`.
9. **Release:** `PROJECT="$PROJECT" infra/gcp/release.sh "$TAG" staging`.
   It migrates, runs the smoke gates (chat, triage and security), then
   moves both services. Add `TENANT=harbor-dental SMOKE_TASKS=""` for
   Harbor's stack until its customer has eval sets.
10. **Check:** `curl https://<domain>/api/health` answers
    `{"status":"ok",…}` with the tag, once the certificate is active.

Not yet run in a real account: each step was checked against the
installed tools and the mocked plans, never applied.

## Terraform

- **State is remote and locked, one per environment:**
  - Google Cloud: a GCS bucket, made by hand before Terraform runs, with
    a prefix per environment.
  - The cluster's platform: Postgres outside the cluster (the `pg`
    backend).
  - Azure: a storage account.
- **One module per unit made more than once:** the web and realtime
  services both come from `infra/modules/cloud-run-service`.
- **Staging and production are the same root.** Their differences live in
  one map in `infra/gcp/main.tf`, and each `.tfvars` file names its
  environment and its project. Only production has a database standby,
  deletion protection and a web instance kept warm.
- **No secret is in a plan or a state:**
  - The database password is an ephemeral value, written through
    `password_wo` and `secret_data_wo`.
  - The cluster's keys arrive as an ephemeral variable, written through
    the Secret's `data_wo`.
  - The API keys' secrets on Google Cloud and the Key Vault on Azure are
    made empty, and the account owner sets each value outside Terraform.
- **Services start on Google's placeholder image,** and Terraform ignores
  the image and the command after that. A first apply needs no image in
  the registry, and releases own what runs.

## The chart, and the cluster

- **Every service from one template.** `infra/chart` loops over
  `values.yaml`: web, the realtime server, the engine, the browser, and
  Postgres for a cluster that stands alone.
- **The Gateway API, which replaces Ingress,** serves the app on one host
  and the realtime server under `/realtime`, so the session cookie reaches
  both.
- **Pod settings:**
  - Every pod sets `enableServiceLinks: false`. Kubernetes would give each
    pod an `INNGEST_PORT=tcp://…`, which Inngest reads as its port.
  - WorkBot's containers run as user 1000, by number, on a read-only root
    with every capability dropped.
- **The platform** (`infra/kubernetes`) applies the Gateway API's resource
  types directly, as they are too large for a Helm release, which keeps
  its record in one Secret of at most 1 MiB. Then Traefik, which needs
  those types at v1.7.0 or later, KEDA, the namespace and the keys.
- **Scaling on the queue:** KEDA counts the documents still `received` and
  runs one web replica per 20, from 1 to 4. The web tier is the worker,
  as Inngest calls it for each step, and Inngest runs 10 steps at once,
  so the cap and the maximum go together. KEDA reads the queue from its
  own namespace, so it is given the database's full service name.
- **Releases** (`infra/release.sh <tag>`):
  - The migration runs in a pre-upgrade hook, forward only, before the
    new version serves traffic. On a first install, where the chart's own
    Postgres doesn't exist yet, it runs after.
  - Helm then waits for the new pods and restores the previous release
    if they never become ready.
  - `helm test` runs the eval smoke suite in the cluster, and a failure
    rolls back.
- **The first start on a fresh cluster.** The realtime server came up
  before Postgres. Its listener's first connection failed, and the process
  lingered with no socket. Compose had hidden it by starting the database
  first. The backplane now tries its first connection again for a minute,
  and the server exits on a failed start, so Kubernetes restarts it.

## The evidence

All of it on kind 0.33, with Helm 4.3.3 and Terraform 1.17.3, on
2026-12-30.

- **Destroyed and recreated from nothing, timed:**
  - `infra/kubernetes/down.sh` took **20 s**: the release, the platform's
    6 resources, then the cluster.
  - `infra/kubernetes/up.sh f92695c` took **400 s**, in 4 parts:
    1. the cluster and the 2 images loaded, then the platform's 7
       resources, in about 100 s;
    2. the install, with its migration, in about 170 s;
    3. the smoke suite in the cluster, in 121 s;
    4. health through the Gateway: `{"status":"ok","commit":"f92695c","database":"ok"}`,
       and `/realtime` answering 426 from the WebSocket server.
- **Day 37's delivery test, by someone else:** following the runbook
  from nothing, the browser couldn't start, as it downloaded Playwright
  at every start, which Day 36's egress policy refuses. With its own
  image (`infra/build.sh`), the environment came down in 61 s and back
  from nothing in 375 s at `36ee9d7`, with the gate passing
  (`docs/findings.md`).
- **Every eval gate passed inside the cluster:** chat, extraction,
  triage and security each at 1.00, PASS, $0.22. An earlier release,
  `38a5d99`, scored chat 0.95, extract 1.00, triage 0.94 and security
  1.00.
- **Scaling on the queue,** with the Day 33 load test as a helm test in
  the cluster, sampled every 5 s:
  - 500 documents went in within 2 s.
  - At **4 web replicas within 5 s**, with 500 waiting.
  - Empty at 383 s. None of the 500 was lost, and the 100 broken
    documents were the dead letters. The steady senders finished within
    94 s, behind a noisy one.
  - Back to **1 replica at 651 s**, 268 s after the queue emptied, as
    the autoscaler waits through 5 minutes of lower readings and steps
    down a replica at a time (3 at 610 s, 2 at 635 s).
- **The broken release never took traffic:**
  - A release of the same tag with the web container's command set to
    `sh -c "exit 1"` (`EXTRA_SET`, 2-minute timeout) failed in 124 s.
  - Health through the Gateway, asked each second throughout, answered
    200 all 120 times.
  - The new ReplicaSet never had a ready pod, only back-offs.
  - The history shows revision 2 failed, then **revision 3, "Rollback to
    1"**, deployed.
- **Google Cloud and Azure on mocked providers:**
  - `terraform test` passes 3 of 3 on `infra/gcp`: staging, production,
    and an unknown environment refused.
  - It passes 1 of 1 on `infra/azure`: one inbound rule, on the app's
    port, a probe on `/api/health`, the VM's own identity, and Key
    Vault by role.
- **The VM's first boot, on Ubuntu 24.04 in Docker:**
  - cloud-init's schema is valid, and `systemd-analyze verify` finds
    nothing in the unit.
  - With no Key Vault to reach, the key script fails after its 10 s
    limit and writes no keys.
  - The unit's own `docker run` line, against Postgres, served health
    read-only as user 1000, with every capability dropped.

## The pipeline

- **`.github/workflows/infra.yml`, on every pull request that touches
  `infra/`:**
  - It formats and validates each root, runs the mocked tests where a
    root has them, and lints and renders the chart. None of it needs an
    account.
  - Once Google Cloud is connected by 7 repository variables
    (`GCP_PROJECT`, `GCP_WORKLOAD_IDENTITY_PROVIDER`,
    `GCP_SERVICE_ACCOUNT`, `TF_STATE_BUCKET`, `GCP_DOMAIN`, the app's host,
    `GCP_BILLING_ACCOUNT` and `GCP_ALERT_EMAIL`, for the budget and the
    alerts), the pull request also posts the real plan.
  - A merge applies it in the `production` environment, which waits for a
    reviewer.
  - It signs in through workload identity federation, so no cloud key is
    kept in GitHub.
- **`.github/workflows/release.yml`, on a `v*` tag:**
  - It builds the 2 images once, tagged by the commit.
  - It runs each connected target's release script: Cloud Run's when
    Google Cloud is connected, and a cluster's when `IMAGE_REPO`,
    `CLUSTER_VALUES` (the environment's values file, with its public
    host) and the registry's and cluster's secrets are set.
  - Promotion is the same images released to the next environment,
    unchanged.
- **Connecting an account** is setting those variables and secrets, and
  making the state bucket and the identity pool once. No code changes.

## Not built, and open

- **Neither Google Cloud nor Azure was applied:** both are plans against
  mocked providers. The first real apply is the account owner's, with the
  pipeline's reviewer in front of it.
- **The Azure VM's cloud-init has run only in a container,** not on a VM.
- **A cluster release needs its images in a registry** the cluster
  pulls from; kind loads them from the machine.
- **The chart's own Postgres** is for a cluster that stands alone. A
  production cluster uses a managed database, set as `DATABASE_URL` in
  the keys' Secret with `postgres.enabled=false`, which KEDA then reads
  too. Its password is a Secret of its own (`workbot-database`), as
  Postgres applies it only when it makes its data directory.
- **Cloud Run's release gates on chat, triage and security,** not
  extraction, whose cases render their invoices in a browser that Cloud
  Run doesn't have. The cluster and CI run all 4.
- **The VM serves plain HTTP** on the app's port, as the plan admits
  nothing else, so a browser drops the `Secure` session cookie and no
  one stays signed in. A real VM needs TLS in front, at an Application
  Gateway or a proxy on the VM.
- **The in-cluster smoke suite costs its model calls** on every release,
  about $0.20 a run.
