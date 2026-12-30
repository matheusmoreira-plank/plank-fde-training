#!/usr/bin/env bash
# infra/release.sh <tag>: releases a tag of WorkBot on a cluster (Day 35),
# the same images promoted unchanged from staging to production.
#
#   1. helm upgrade migrates first, in a pre-upgrade hook, then waits for
#      the new pods to become ready; if they never do, Helm restores the
#      previous release (--rollback-on-failure), and the old pods served
#      throughout.
#   2. helm test runs the eval smoke suite inside the cluster; if it
#      fails, the release rolls back to the revision before it.
set -euo pipefail

tag=${1:?usage: release.sh <tag>}
namespace=${NAMESPACE:-workbot}
context=${KUBE_CONTEXT:-kind-workbot}
chart="$(dirname "$0")/chart"
helm=(--kube-context "$context" --namespace "$namespace")

before=$(helm history workbot "${helm[@]}" --max 1 -o json 2>/dev/null |
  python3 -c 'import json,sys; h=json.load(sys.stdin); print(h[-1]["revision"] if h else 0)' 2>/dev/null || echo 0)

echo "Releasing ${tag} over revision ${before}"
helm upgrade --install workbot "$chart" "${helm[@]}" \
  --set image.tag="$tag" \
  ${IMAGE_REPO:+--set image.web="$IMAGE_REPO/web" --set image.tools="$IMAGE_REPO/tools"} \
  ${EXTRA_SET:+--set "$EXTRA_SET"} \
  --wait --rollback-on-failure --timeout "${TIMEOUT:-5m}"

if ! helm test workbot "${helm[@]}" --filter name=evals --timeout 15m --logs; then
  echo "The eval smoke suite failed on ${tag}: rolling back to revision ${before}" >&2
  if [ "$before" -gt 0 ]; then helm rollback workbot "$before" "${helm[@]}" --wait; fi
  exit 1
fi
echo "Released ${tag}"
