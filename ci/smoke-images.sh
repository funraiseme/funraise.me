#!/usr/bin/env bash
set -euo pipefail

# All services share one isolated loopback interface. No published ports or external network.
images=${1:?expected local image repository}
for target in migrate api worker web; do
  platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$images:$target")
  if [[ $platform != linux/arm64 ]]; then
    echo "Expected Linux ARM64 for $target, found $platform" >&2
    exit 1
  fi
done

cleanup() {
  local id
  for id in "${containers[@]}"; do
    if [[ $1 != 0 ]]; then docker logs --tail 40 "$id" >&2 || true; fi
    docker rm -fv "$id" >/dev/null || true
  done
}

db=$(docker run --detach --network none --env POSTGRES_PASSWORD=postgres \
  --env POSTGRES_DB=voucha-tmp-images "${POSTGRES_IMAGE:?}")
containers=("$db")
trap 'cleanup "$?"' EXIT
network="container:$db"
cache=$(docker run --detach --network "$network" "${VALKEY_IMAGE:?}")
containers=("$cache" "$db")

wait_ready() {
  local attempt
  for ((attempt=1; attempt<=45; attempt++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "Readiness check failed for $1" >&2
  return 1
}

wait_ready docker exec "$db" pg_isready -h 127.0.0.1 -U postgres -d voucha-tmp-images
wait_ready docker exec "$cache" valkey-cli ping
settings=(--network "$network" --env DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/voucha-tmp-images
  --env VALKEY_URL=redis://127.0.0.1:6379 --env FUNRAISE_PREVIEW=1)
docker run --rm "${settings[@]}" "$images:migrate"
api=$(docker run --detach "${settings[@]}" "$images:api")
containers=("$api" "${containers[@]}")
worker=$(docker run --detach "${settings[@]}" "$images:worker")
containers=("$worker" "${containers[@]}")
web=$(docker run --detach --network "$network" --env API_ORIGIN=http://127.0.0.1:3200 "$images:web")
containers=("$web" "${containers[@]}")

worker_ready() {
  docker logs "$worker" 2>&1 | grep -F 'Payment worker ready'
}
wait_ready worker_ready
wait_ready docker exec "$web" bun -e 'const r = await fetch("http://127.0.0.1:3200/health"); if (!(await r.json()).ok) process.exit(1)'
wait_ready docker exec "$web" bun -e 'const r = await fetch("http://127.0.0.1:3100/"); if (!r.ok || !(await r.text()).includes("Pine &amp; Peak")) process.exit(1)'
docker exec "$web" bun -e 'const r = await fetch("http://127.0.0.1:3100/api/v1/petitions/repair"); if (!r.ok || (await r.json()).petition.charities.length !== 2) process.exit(1)'
test "$(docker inspect --format '{{.State.Running}}' "$worker")" = true
echo "ARM64 migration, API, GlideMQ worker, web rendering and API rewrite passed"
