#!/usr/bin/env bash
# Every test in one run, one file at a time, against a throwaway Postgres that lives in memory (tests empty ~20 tables each time, which is
# slow on disk). The development database is never touched, and the container is removed at the end. Extra arguments go to vitest.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=ims-test-ram PORT="${TEST_DB_PORT:-5455}"
if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then echo "A test run is already going (container $NAME). Wait for it, or: docker rm -f $NAME" >&2; exit 1; fi
docker run -d --rm --name "$NAME" --memory 700m --tmpfs /var/lib/postgresql/data:size=500m -e POSTGRES_USER=ims -e POSTGRES_PASSWORD=ims -e POSTGRES_DB=ims_test \
  -p "127.0.0.1:$PORT:5432" postgres:16 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c min_wal_size=64MB -c max_wal_size=128MB >/dev/null
trap 'docker stop "$NAME" >/dev/null' EXIT
# The image starts Postgres once to set itself up, then again for real; only the second one listens on TCP.
for _ in $(seq 60); do docker exec "$NAME" pg_isready -h 127.0.0.1 -U ims -d ims_test -q && break; sleep 0.5; done
export TEST_DATABASE_URL="postgresql://ims:ims@localhost:$PORT/ims_test?schema=public"
DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy >/dev/null
NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1500}" npx vitest run "$@"
