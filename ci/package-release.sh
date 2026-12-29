#!/usr/bin/env bash
set -euo pipefail
# Only package the images already exercised by smoke-images.sh in this job.
[[ $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $GITHUB_RUN_ID =~ ^[1-9][0-9]*$ && $GITHUB_RUN_ATTEMPT =~ ^[1-9][0-9]*$ ]] || exit 1
bun run build:edge
mkdir dist/release
cp dist/edge/index.js dist/release/edge.js
cd dist/release
for target in api web worker migrate; do
  docker image save --output "$target.tar" "funraise-ci:$target"
done
sha256sum api.tar web.tar worker.tar migrate.tar edge.js |
  jq -Rn --arg sha "$GITHUB_SHA" --arg run "$GITHUB_RUN_ID" --arg attempt "$GITHUB_RUN_ATTEMPT" '
    {sha:$sha, runId:$run, attempt:$attempt, api:"runtime",
      sha256: (reduce inputs as $line ({}; ($line|split("  ")) as $pair | .[$pair[1]]=$pair[0]))}' >release.json
