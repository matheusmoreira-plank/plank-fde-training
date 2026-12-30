#!/usr/bin/env bash
# infra/kubernetes/platform.sh: applies the cluster's platform with
# Terraform (Day 35). The model's key is read from the app's env file into
# an ephemeral variable, so it reaches the cluster's Secret and no state or
# plan; it is written only when keys_revision changes.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
state=${TF_STATE_CONN:-postgres://localhost/workbot_tfstate?sslmode=disable}

TF_VAR_anthropic_api_key=$(cd "$root/apps/web" && node --env-file-if-exists=.env.local -e 'process.stdout.write(process.env.ANTHROPIC_API_KEY ?? "")')
export TF_VAR_anthropic_api_key
terraform -chdir="$here" init -input=false -reconfigure -backend-config="conn_str=${state}" >/dev/null
terraform -chdir="$here" apply -input=false -auto-approve "$@"
