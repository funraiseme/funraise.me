#!/usr/bin/env bash
set -euo pipefail
bunx --no-install playwright install "$BROWSER"
if node dev/probe-browser.mts; then exit 0; fi
bash node_modules/vouchington-tooling/scripts/gha/wait-for-apt-locks.sh
bunx --no-install playwright install-deps "$BROWSER"
node dev/probe-browser.mts
