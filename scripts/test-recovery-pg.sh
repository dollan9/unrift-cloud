#!/usr/bin/env bash
# Synthetic UNRIFT recovery verification. Never connects to an existing database.
set -euo pipefail
cd "$(dirname "$0")/.."
docker image inspect postgres:17-alpine >/dev/null
container="unrift-recovery-pg-$(date +%s)-$$"
cleanup(){ docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
password="$(python3 -c 'import secrets;print(secrets.token_hex(18))')"
docker run --rm -d --name "$container" --cpus=1 --memory=256m -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=unrift_recovery_test postgres:17-alpine >/dev/null
for i in $(seq 1 30); do if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d unrift_recovery_test >/dev/null 2>&1; then break; fi; sleep 1; done
port="$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1://p')"
test -n "$port"
if [ "$#" -eq 0 ]; then
  set -- tests/integration/recovery-multi-agent.test.ts tests/integration/postgres-durability.test.ts
fi
env -u DATABASE_URL -u POSTGRES_URL -u UNRIFT_WORKSPACE_DIR -u UNRIFT_ADAPTER -u BLOB_READ_WRITE_TOKEN -u SESSION_SECRET \
  DATABASE_URL="postgresql://postgres:$password@127.0.0.1:$port/unrift_recovery_test" UNRIFT_RECOVERY_PG_TEST=1 \
  nice -n 19 ionice -c 3 npm test -- --maxWorkers=1 "$@"
