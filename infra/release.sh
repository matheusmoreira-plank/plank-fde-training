#!/usr/bin/env bash
# infra/release.sh <tag>: releases a tag of WorkBot on a cluster (Day 35),
# the same images promoted unchanged from staging to production.
#
#   1. helm upgrade migrates first, in a pre-upgrade hook, then waits for
#      the new pods to become ready; if they never do, Helm restores the
#      previous release (--rollback-on-failure), and the old pods served
#      throughout.
#   2. helm test runs the eval smoke suite inside the cluster; if it
#      fails, the release rolls back to the revision before it, or, on a
#      first install, is removed.
#
# VALUES names a values file for the environment, such as the app's public
# address and a managed database, IMAGE_REPO a registry to pull from, and
# CUSTOMER the customer whose allowlist the egress proxy takes
# (infra/egress/customers/, fieldstone-supply by default), and WEB_IMAGE a
# tenant's own web image in that registry, built with its CUSTOMER, such
# as web-harbor-dental.
set -euo pipefail

tag=${1:?usage: release.sh <tag>}
namespace=${NAMESPACE:-workbot}
context=${KUBE_CONTEXT:-kind-workbot}
root=$(cd "$(dirname "$0")/.." && pwd)
chart="$root/infra/chart"
helm=(--kube-context "$context" --namespace "$namespace")

# The revision serving now, the one to restore; 0 on a first install.
before=$(helm history workbot "${helm[@]}" -o json 2>/dev/null |
  python3 -c 'import json,sys; h=[r["revision"] for r in json.load(sys.stdin) if r["status"] == "deployed"]; print(h[-1] if h else 0)' 2>/dev/null || echo 0)

echo "Releasing ${tag} over revision ${before}"
helm upgrade --install workbot "$chart" "${helm[@]}" \
  --set-string image.tag="$tag" \
  ${IMAGE_REPO:+--set image.web="$IMAGE_REPO/${WEB_IMAGE:-web}" --set image.tools="$IMAGE_REPO/tools" --set image.browser="$IMAGE_REPO/browser"} \
  ${VALUES:+--values "$VALUES"} \
  --set-file egress.config="$root/infra/egress/squid.conf" \
  --set-file egress.allowlist="$root/infra/egress/allowlist.txt" \
  --set-file egress.customer="$root/infra/egress/customers/${CUSTOMER:-fieldstone-supply}.txt" \
  ${EXTRA_SET:+--set "$EXTRA_SET"} \
  --wait --rollback-on-failure --timeout "${TIMEOUT:-5m}" || {
  # Helm restores the previous release itself, unless it lost the cluster
  # meanwhile, as when the API server stops answering: a release left
  # pending would block every later one, so it is restored here.
  status=$(helm status workbot "${helm[@]}" -o json 2>/dev/null |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["info"]["status"])' 2>/dev/null || echo unknown)
  if [ "${status#pending}" != "$status" ] && [ "$before" -gt 0 ]; then
    echo "The release was left ${status}: restoring revision ${before}" >&2
    helm rollback workbot "$before" "${helm[@]}" --wait
  fi
  exit 1
}

if ! helm test workbot "${helm[@]}" --filter name=evals --timeout 15m --logs; then
  echo "The eval smoke suite failed on ${tag}: rolling back to revision ${before}" >&2
  if [ "$before" -gt 0 ]; then
    helm rollback workbot "$before" "${helm[@]}" --wait
  else
    # A first install has nothing to go back to, so it takes no traffic.
    helm uninstall workbot "${helm[@]}" --wait
  fi
  exit 1
fi
if helm get hooks workbot "${helm[@]}" 2>/dev/null | grep -q "name: evals$"; then
  echo "Released ${tag}"
else
  # A release with no eval suite, as a tenant without eval sets of its
  # own, passed nothing but its health: it says so, rather than
  # "Released".
  echo "Released ${tag} with no eval gate: tests.evals is off, so only its health was checked" >&2
fi
