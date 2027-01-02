#!/usr/bin/env bash
set -euo pipefail

# Use the pinned service's own PostgreSQL tools in Actions.
postgres_tool() {
  if [[ -n ${PG_CONTAINER:-} ]]; then
    docker exec -i -u postgres "$PG_CONTAINER" "$@"
  else
    "$@"
  fi
}

payment_snapshot() {
  postgres_tool psql -XqAt --set=ON_ERROR_STOP=1 --dbname="$1" <<'SQL'
SET TIME ZONE 'UTC';
WITH records AS (
  SELECT 'charges' AS kind, to_jsonb(t)::text AS payload FROM payment_charges t
  UNION ALL SELECT 'entries', to_jsonb(t)::text FROM payment_entries t
  UNION ALL SELECT 'grant_transfers', to_jsonb(t)::text FROM grant_transfers t
  UNION ALL SELECT 'grant_transfer_releases', to_jsonb(t)::text FROM grant_transfer_releases t
  UNION ALL SELECT 'grants', to_jsonb(t)::text FROM grant_requests t
  UNION ALL SELECT 'disputes', to_jsonb(t)::text FROM dispute_releases t
  UNION ALL SELECT 'refunds', to_jsonb(t)::text FROM refund_releases t
  UNION ALL SELECT 'reviews', to_jsonb(t)::text FROM payment_notice_reviews t
  UNION ALL SELECT 'decisions', to_jsonb(t)::text FROM admin_decision_events t
  UNION ALL SELECT 'deliveries', to_jsonb(t)::text FROM payment_notification_deliveries t
)
SELECT kind, count(*), encode(sha256(convert_to(string_agg(payload, E'\n' ORDER BY payload COLLATE "C"), 'UTF8')), 'hex')
FROM records GROUP BY kind ORDER BY kind;
SQL
}

# Compare only fingerprints. Stable row ordering keeps physical layout irrelevant.
all_tables() {
  postgres_tool psql -XqAt --set=ON_ERROR_STOP=1 --dbname="$1" <<'SQL'
SET TIME ZONE 'UTC';
SELECT format($query$
  SELECT %L, count(*), encode(sha256(convert_to(coalesce(string_agg(digest, '' ORDER BY digest COLLATE "C"), ''), 'UTF8')), 'hex')
  FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')), 'hex') AS digest FROM public.%I t) hashes
$query$, tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"
\gexec
SQL
}

restore_archive() (
  local scratch
  scratch=$(mktemp -d "${TMPDIR:-/var/tmp}/restore-archive.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  postgres_tool pg_dump --format=custom --no-owner --no-acl --dbname="$1" > "$scratch/backup"
  [[ -s $scratch/backup ]] || exit 1
  # Decode every block before connecting the restore process to the target.
  postgres_tool pg_restore --exit-on-error --file=/dev/null < "$scratch/backup"
  postgres_tool pg_restore --single-transaction --no-owner --no-acl --dbname="$2" < "$scratch/backup"
)

verify_catalog() (
  local scratch
  scratch=$(mktemp -d "${TMPDIR:-/var/tmp}/restore-catalog.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  bunx --no-install no-mistakes --lock-timeout 180 postgres catalog --connection-env DATABASE_URL --schema public \
    --current-database funraise --coverage complete --output "$scratch/catalog.json"
  cmp backend/data-stores/psql/schema-snapshot/no-mistakes-catalog.json "$scratch/catalog.json"
)

rehearse() (
  local pattern='^postgres(ql)?://(postgres:postgres@)?(localhost|127\.0\.0\.1)(:[0-9]{1,5})?/(voucha-tmp-[a-zA-Z0-9_-]{1,52})$'
  if [[ ! ${DATABASE_URL:-} =~ $pattern ]]; then
    echo 'Restore requires a disposable local voucha-tmp- database' >&2
    exit 1
  fi
  local source_name=${BASH_REMATCH[5]} target_name="voucha-tmp-restore-$$-$RANDOM"
  local target_url="${DATABASE_URL%/*}/$target_name" before after
  local source_db=$DATABASE_URL target_db=$target_url
  unset PGHOSTADDR PGSERVICE PGSERVICEFILE
  if [[ ${PG_CONTAINER+x} ]]; then
    [[ $PG_CONTAINER =~ ^[a-f0-9]{12,64}$ ]] || exit 1
    local port=${DATABASE_URL%/*}
    [[ $DATABASE_URL == "postgres://postgres:postgres@127.0.0.1:${port##*:}/voucha-tmp-funraise-ci" ]] || exit 1
    docker port "$PG_CONTAINER" 5432/tcp | grep -Fx -e "0.0.0.0:${port##*:}" -e "127.0.0.1:${port##*:}" >/dev/null
    source_db=$source_name
    target_db=$target_name
  fi

  before=$(payment_snapshot "$source_db")
  if [[ $(wc -l <<< "$before") -ne 10 ]]; then
    echo 'Run the complete preview browser suite before restoring. Missing payment fixtures.' >&2
    exit 1
  fi
  postgres_tool createdb --maintenance-db="$source_db" --template=template0 "$target_name"
  # Arm cleanup only after successful creation. A name collision must never drop an existing database.
  trap 'postgres_tool dropdb --maintenance-db="$source_db" "$target_name"' EXIT
  local baseline recovered
  baseline=$(all_tables "$source_db")
  restore_archive "$source_db" "$target_db"
  # Simulate a migration process disappearing before COMMIT on the restored
  # copy only. The independent connection below must see the original schema.
  postgres_tool psql -XqAt --set=ON_ERROR_STOP=1 --dbname="$target_db" <<'SQL'
BEGIN;
CREATE TABLE public.interrupted_release_probe (id integer PRIMARY KEY);
INSERT INTO public.interrupted_release_probe VALUES (1);
\q
SQL
  recovered=$(all_tables "$target_db")
  if [[ -z $baseline || $baseline != "$recovered" ]]; then
    echo 'Full restore verification failed' >&2
    exit 1
  fi
  echo "Verified $(wc -l <<< "$baseline") restored tables in $SECONDS seconds"
  export DATABASE_URL="$target_url"
  bun run db:migrate
  bun run db:migrate
  verify_catalog
  after=$(payment_snapshot "$target_db")
  if [[ $before != "$after" ]]; then
    echo 'Restored payment data differs from the source' >&2
    exit 1
  fi
  echo 'Restored and verified nine payment tables and the decision log'
)

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then rehearse; fi
