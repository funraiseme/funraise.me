#!/usr/bin/env bash
set -euo pipefail
script="$PWD/ci/package-release.sh"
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
verify
echo changed > web.tar
if verify; then exit 1; fi
