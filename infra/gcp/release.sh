#!/usr/bin/env bash
# infra/gcp/release.sh <tag> <environment>: releases a tag on Cloud Run
# (TENANT=harbor-dental for a tenant's own stack)
# (Day 35). The images were built and pushed once per commit, as
# <registry>/web:<tag> and <registry>/tools:<tag>, and promotion is the same
# tag released to staging and then production, unchanged.
#
#   1. The migration runs first, as a Cloud Run job on the new tools image:
#      the schema applies on a first query, forward only, before the new
#      version serves traffic.
#   2. The eval smoke suites run as jobs on the same image; a failed gate
#      stops the release before any traffic moves.
#   3. Both services move to the new images, and their traffic to the
#      latest revision, as a rollback pinned it. If either fails, both go
#      back to the revisions they served before.
set -euo pipefail

tag=${1:?usage: release.sh <tag> <environment>}
environment=${2:?usage: release.sh <tag> <environment>}
project=${PROJECT:?set PROJECT}
region=${REGION:-us-central1}
# A tenant's stack is named for it, as in Terraform (TENANT, such as
# harbor-dental), and its images are built with CUSTOMER set to it.
name="${TENANT:-workbot}-${environment}"
registry="${region}-docker.pkg.dev/${project}/${name}"
run=(--project="$project" --region="$region")

previous() {
  gcloud run services describe "$1" "${run[@]}" \
    --format='value(status.traffic[0].revisionName)'
}

job() {
  local job=$1
  shift
  gcloud run jobs deploy "$job" "${run[@]}" \
    --image="${registry}/tools:${tag}" \
    --service-account="${name}-run@${project}.iam.gserviceaccount.com" \
    --network="$name" --subnet="$name" --vpc-egress=private-ranges-only \
    --set-secrets="DATABASE_URL=${name}-database-url:latest,ANTHROPIC_API_KEY=${name}-anthropic-api-key:latest" \
    --set-env-vars="APP_ENV=production,COMMIT_SHA=${tag}" \
    --task-timeout=3600 --max-retries=0 \
    --command=node --args="$*"
  gcloud run jobs execute "$job" "${run[@]}" --wait
}

echo "Migrating with ${tag}"
job "${name}-migrate" --import,tsx,cli/migrate.ts

# Extraction's cases render their invoices in a browser, which Cloud Run
# has none of, so its gate runs on the cluster and in CI. A tenant whose
# customer has no eval sets of its own, as Harbor Dental's today, sets
# SMOKE_TASKS="": the first customer's cases name teams it doesn't have,
# so its gate would only ever be INCONCLUSIVE. The release then says it
# ran no gate.
tasks=${SMOKE_TASKS-chat triage security}
for task in $tasks; do
  echo "Running the ${task} smoke suite with ${tag}"
  job "${name}-smoke" --import,tsx,cli/eval.ts,--task,"$task",--smoke,--gate
done
[ -n "$tasks" ] || echo "No eval gate: SMOKE_TASKS is empty, so only the services' health will be checked" >&2

web_before=$(previous "${name}-web")
realtime_before=$(previous "${name}-realtime")

rollback() {
  echo "Restoring ${web_before} and ${realtime_before}" >&2
  gcloud run services update-traffic "${name}-web" "${run[@]}" --to-revisions="${web_before}=100"
  gcloud run services update-traffic "${name}-realtime" "${run[@]}" --to-revisions="${realtime_before}=100"
  exit 1
}

echo "Moving both services to ${tag}"
gcloud run services update "${name}-web" "${run[@]}" \
  --image="${registry}/web:${tag}" || rollback
gcloud run services update "${name}-realtime" "${run[@]}" \
  --image="${registry}/tools:${tag}" \
  --command=node --args=--import,tsx,cli/realtime.ts || rollback
gcloud run services update-traffic "${name}-web" "${run[@]}" --to-latest || rollback
gcloud run services update-traffic "${name}-realtime" "${run[@]}" --to-latest || rollback
echo "Released ${tag} to ${environment}"
