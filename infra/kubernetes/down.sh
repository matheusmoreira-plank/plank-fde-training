#!/usr/bin/env bash
# infra/kubernetes/down.sh: destroys the environment up.sh made (Day 35):
# the release, the platform, and the cluster.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
state=${TF_STATE_CONN:-postgres://localhost/workbot_tfstate?sslmode=disable}

for tenant in harbor-dental workbot; do
  helm uninstall workbot --kube-context kind-workbot --namespace "$tenant" --wait 2>/dev/null || true
done
terraform -chdir="$here" init -input=false -reconfigure -backend-config="conn_str=${state}" >/dev/null
TF_VAR_anthropic_api_key=unused terraform -chdir="$here" destroy -input=false -auto-approve
kind delete cluster --name workbot
