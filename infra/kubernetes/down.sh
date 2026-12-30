#!/usr/bin/env bash
# infra/kubernetes/down.sh: destroys the environment up.sh made (Day 35):
# the release, the platform, and the cluster.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
state=${TF_STATE_CONN:-postgres://localhost/workbot_tfstate?sslmode=disable}

helm uninstall workbot --kube-context kind-workbot --namespace workbot --wait || true
terraform -chdir="$here" init -input=false -reconfigure -backend-config="conn_str=${state}" >/dev/null
TF_VAR_anthropic_api_key=unused terraform -chdir="$here" destroy -input=false -auto-approve
kind delete cluster --name workbot
