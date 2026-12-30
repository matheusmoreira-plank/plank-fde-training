#!/usr/bin/env bash
# infra/kubernetes/up.sh <tag>: the environment from nothing, in one
# sequence (Day 35): a kind cluster, the 2 images loaded into it, the
# platform applied by Terraform, and the tag released by infra/release.sh,
# ending with the health check through the Gateway. down.sh destroys it.
set -euo pipefail

tag=${1:?usage: up.sh <tag>}
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
state=${TF_STATE_CONN:-postgres://localhost/workbot_tfstate?sslmode=disable}

kind get clusters 2>/dev/null | grep -qx workbot ||
  kind create cluster --config "$here/kind.yaml" --wait 120s
kind load docker-image --name workbot "workbot-web:${tag}" "workbot-tools:${tag}"

"$here/platform.sh"

"$root/infra/release.sh" "$tag"

for _ in $(seq 1 60); do
  if curl -fsS http://localhost:8080/api/health; then echo; exit 0; fi
  sleep 2
done
echo "The Gateway never answered /api/health" >&2
exit 1
