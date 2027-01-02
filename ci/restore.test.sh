#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=ci/restore.sh
source ci/restore.sh

scratch=$(mktemp -d "${TMPDIR:-/var/tmp}/restore.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
unset PG_CONTAINER
DATABASE_URL=postgres://localhost/voucha-tmp-fixtures
failure=''
expected_origin=postgres://localhost
log="$scratch/tools"

postgres_tool() {
  echo "$*" >> "$log"
  if [[ $1 == "$failure" ]]; then return 1; fi
  case "$1" in
    psql)
      local query
      query=$(cat)
      if [[ $query == *interrupted_release_probe* ]]; then
        [[ $* == *voucha-tmp-restore-* && $query == *BEGIN* && $query != *COMMIT* && $failure != interrupt ]]
        return
      fi
      if [[ $query == *pg_tables* ]]; then
        echo 'users|2|digest'
        if [[ $failure == table && $* == *voucha-tmp-restore-* ]]; then echo altered; fi
        return 0
      fi
      printf '%s\n' charges entries grant_transfers grants disputes refunds reviews decisions
      if [[ $query == *'FROM grant_transfer_releases'* && $failure != missing_evidence ]]; then
        echo grant_transfer_releases
      fi
      if [[ $failure == mismatch && $* == *voucha-tmp-restore-* ]]; then echo changed
      elif [[ $failure != incomplete ]]; then echo deliveries; fi ;;
    pg_restore)
      cat >/dev/null
      if [[ $failure == corrupt && $* == *--file=* ]]; then return 1; fi
      if [[ $failure == write && $* == *--dbname=* ]]; then return 1; fi ;;
    pg_dump) if [[ $failure != empty ]]; then echo archive; fi ;;
    createdb|dropdb) ;;
    *) return 1 ;;
  esac
}

docker() {
  [[ $* == "port abcdef123456 5432/tcp" ]]
  echo '0.0.0.0:54321'
}

verify_catalog() {
  [[ $failure != catalog ]]
}

bun() {
  echo "bun $* $DATABASE_URL" >> "$log"
  [[ $* == 'run db:migrate' && $DATABASE_URL == "$expected_origin"/voucha-tmp-restore-* && $failure != migrate ]]
}

reject() {
  : > "$log"
  # Capture status without calling the rehearsal in an if, which disables errexit.
  set +e
  (set -e; rehearse) >/dev/null 2>&1
  local result=$?
  set -e
  if [[ $result == 0 ]]; then echo "Unexpected restore success: $failure" >&2; exit 1; fi
}
for url in postgres://localhost/production postgres://example.org/voucha-tmp-preview \
  'postgres://localhost/voucha-tmp-test?dbname=production' 'postgres://localhost/voucha-tmp-test/other'; do
  DATABASE_URL=$url reject
  [[ ! -s $log ]]
done
PG_CONTAINER='' reject
[[ ! -s $log ]]
for failure in incomplete missing_evidence createdb; do
  reject
  if grep -Eq '^(dropdb|pg_dump|bun)' "$log"; then exit 1; fi
done

verify_cleanup() {
  local name
  name=$(awk '/^createdb / { print $NF }' "$log")
  [[ $name =~ ^voucha-tmp-restore-[0-9]+-[0-9]+$ ]]
  [[ $(tail -1 "$log") == "dropdb --maintenance-db=$DATABASE_URL $name" ]]
}
for failure in pg_dump pg_restore interrupt migrate catalog mismatch table corrupt empty write; do
  reject
  verify_cleanup
done
failure=''
: > "$log"
rehearse
verify_cleanup
[[ $(grep -c '^bun run db:migrate ' "$log") == 2 ]]
PG_CONTAINER=abcdef123456
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54320/voucha-tmp-funraise-ci
reject
[[ ! -s $log ]]
expected_origin=postgres://postgres:postgres@127.0.0.1:54321
DATABASE_URL=$expected_origin/voucha-tmp-funraise-ci
rehearse
grep -q '^dropdb --maintenance-db=voucha-tmp-funraise-ci voucha-tmp-restore-' "$log"
echo 'Restore safeguards passed'
