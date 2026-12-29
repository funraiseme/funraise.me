#!/usr/bin/env bash
set -euo pipefail
script="$PWD/ci/package-release.sh"
# An operator can also exercise a trusted, local infrastructure checkout.
receiver=${1:-}
if [[ -n $receiver && $receiver != /* ]]; then receiver=$PWD/$receiver; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
GITHUB_SHA=$(printf "%040d" 7)
export GITHUB_SHA GITHUB_RUN_ID=37 GITHUB_RUN_ATTEMPT=2
cat >docker <<'END'
#!/usr/bin/env bash
set -eu
[[ $1 == image && $2 == save && $3 == --output && $5 == "funraise-ci:${4%.tar}" ]] || exit 1
printf '%s' "$5" > "$4"
END
cat >bun <<'END'
#!/usr/bin/env bash
set -eu
[[ $* == 'run build:edge' ]] || exit 1
mkdir -p dist/edge
echo worker > dist/edge/index.js
END
chmod +x bun docker
export PATH="$work:$PATH"
if GITHUB_RUN_ATTEMPT=0 bash "$script"; then exit 1; fi
bash "$script"
cd dist/release
jq -e '.sha==env.GITHUB_SHA and .runId=="37" and .attempt=="2" and .api=="runtime" and
  (.sha256|keys)==["api.tar","edge.js","migrate.tar","web.tar","worker.tar"]' release.json >/dev/null
verify() {
  local name
  for name in api.tar web.tar worker.tar migrate.tar edge.js; do
    [[ $(sha256sum "$name" | cut -d' ' -f1) == "$(jq -r --arg name "$name" '.sha256[$name]' release.json)" ]] || return 1
  done
}
handoff() (
  # shellcheck disable=SC1090
  source "$receiver"
  export ARTIFACT_ID=42 SOURCE_SHA="$GITHUB_SHA" SOURCE_RUN_ID="$GITHUB_RUN_ID" SOURCE_ATTEMPT="$GITHUB_RUN_ATTEMPT"
  mkdir "$1"
  zip -q "$1/source.zip" api.tar edge.js migrate.tar release.json web.tar worker.tar
  cd "$1"
  SOURCE_CHECKSUM=$(sha256sum source.zip | cut -d' ' -f1)
  export SOURCE_CHECKSUM
  unpack_source
  for name in api.tar edge.js migrate.tar release.json web.tar worker.tar; do
    cmp "../$name" "package/$name" || exit 1
  done
)
verify
if [[ -n $receiver ]]; then handoff accepted; fi
echo changed > web.tar
if verify; then exit 1; fi
if [[ -n $receiver ]]; then
  if handoff rejected 2>refusal; then exit 1; fi
  grep -Fx 'Source refused: component checksum' refusal
fi
