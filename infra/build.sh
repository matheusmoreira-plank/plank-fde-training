#!/usr/bin/env bash
# infra/build.sh <tag> [customer...]: builds WorkBot's images under the
# names the release scripts load and pull (Day 37): workbot-web,
# workbot-tools and workbot-browser, each <tag>, and a web image per
# customer named after it, such as workbot-web-harbor-dental, as a
# customer is inlined into the web build. The tag is the commit's, as
# promotion releases the same images unchanged.
#
#   infra/build.sh "$(git rev-parse --short HEAD)" harbor-dental
#
# PLATFORM=linux/amd64 builds for a cloud's machines from another kind,
# such as a Mac with Apple silicon.
set -euo pipefail

tag=${1:?usage: build.sh <tag> [customer...]}
shift
root=$(cd "$(dirname "$0")/.." && pwd)
platform=(${PLATFORM:+--platform "$PLATFORM"})

build() {
  local target=$1 image=$2
  shift 2
  echo "Building ${image}:${tag}"
  # The empty array is written so, as bash 3.2, macOS's, calls it unbound.
  docker build ${platform[@]+"${platform[@]}"} --target "$target" --build-arg COMMIT_SHA="$tag" "$@" -t "${image}:${tag}" "$root"
}

build web workbot-web
build tools workbot-tools
build browser workbot-browser
for customer in "$@"; do
  build web "workbot-web-${customer}" --build-arg CUSTOMER="$customer"
done
