#!/usr/bin/env bash
# Disposable local fixture only: no cloud credentials, remote deployment, or image push.
set -euo pipefail
cd "$(dirname "$0")/.."
name="lodgist-ci-${GITHUB_RUN_ID:-local}-$$"
image="$name:verify"
network="$name-net"
db="$name-db"
api="$name-api"
fixture=$(mktemp -d)
cleanup() {
  docker rm -f "$api" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
  rm -rf "$fixture"
}
trap cleanup EXIT
printf 'Candidate: '; git rev-parse HEAD
docker build --pull -f backend/Dockerfile -t "$image" .
test "$(docker image inspect --format '{{.Config.User}}' "$image")" = node
docker run --rm --network none --entrypoint node "$image" -e 'if (+process.versions.node.split(".")[0] !== 22) process.exit(1)'
docker run --rm --network none --workdir /app/backend "$image" node -e 'require.resolve("express")'
docker run --rm --network none --workdir /app/packages/db "$image" node -e 'require.resolve("@prisma/client"); require.resolve("@prisma/adapter-pg")'
# Give the actual API a trusted ephemeral CA and TLS hostname, never disable verification.
docker network create --internal "$network" >/dev/null
chmod 755 "$fixture"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 -subj /CN=Lodgist-Fixture-CA -keyout "$fixture/ca.key" -out "$fixture/ca.crt" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -subj /CN=lodgist-db -keyout "$fixture/server.key" -out "$fixture/server.csr" >/dev/null 2>&1
printf 'subjectAltName=DNS:lodgist-db\nextendedKeyUsage=serverAuth\n' > "$fixture/extensions.cnf"
openssl x509 -req -in "$fixture/server.csr" -CA "$fixture/ca.crt" -CAkey "$fixture/ca.key" -CAcreateserial -days 1 -sha256 -extfile "$fixture/extensions.cnf" -out "$fixture/server.crt" >/dev/null 2>&1
docker pull postgres:17-alpine
pg_user=$(docker run --rm --network none --entrypoint id postgres:17-alpine -u postgres)
pg_group=$(docker run --rm --network none --entrypoint id postgres:17-alpine -g postgres)
# Docker host runner is non-root on GitHub. The key is a throwaway fixture.
if [[ $(id -u) == 0 ]]; then chown "$pg_user:$pg_group" "$fixture/server.key"; else sudo chown "$pg_user:$pg_group" "$fixture/server.key"; fi
# Root-owned key is initially created mode 600; chmod before/after ownership via sudo.
if [[ $(id -u) == 0 ]]; then chmod 600 "$fixture/server.key"; else sudo chmod 600 "$fixture/server.key"; fi
chmod 644 "$fixture/ca.crt" "$fixture/server.crt"
docker run --name "$db" --network "$network" --network-alias lodgist-db -d \
  -e POSTGRES_PASSWORD=fixture-only-password -e POSTGRES_DB=lodgist \
  -v "$fixture/server.key:/certs/server.key:ro" -v "$fixture/server.crt:/certs/server.crt:ro" \
  postgres:17-alpine -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key >/dev/null
for _ in $(seq 1 45); do docker exec "$db" pg_isready -U postgres -d lodgist >/dev/null 2>&1 && break; sleep 1; done
docker exec "$db" pg_isready -U postgres -d lodgist >/dev/null
for f in packages/db/prisma/migrations/*/migration.sql; do
  docker exec -i "$db" psql -X -U postgres -d lodgist -v ON_ERROR_STOP=1 -1 < "$f" >/dev/null
done
# Perform all HTTP checks from inside the API container; no published host ports.
docker run --name "$api" --network "$network" -d \
  -e NODE_ENV=production -e JWT_SECRET=fixture-only-do-not-use-in-production \
  -e CORS_ORIGIN=https://fixture.invalid -e WEBAUTHN_RP_ID=fixture.invalid -e WEBAUTHN_ORIGIN=https://fixture.invalid \
  -e DATABASE_URL=postgresql://postgres:fixture-only-password@lodgist-db:5432/lodgist \
  -e NODE_EXTRA_CA_CERTS=/fixture/ca.crt -v "$fixture/ca.crt:/fixture/ca.crt:ro" "$image" >/dev/null
for _ in $(seq 1 45); do docker exec "$api" node backend/src/readiness.cjs && break; sleep 1; done
docker exec "$api" node backend/src/readiness.cjs
docker exec "$api" node -e 'fetch("http://127.0.0.1:8080/api/listings",{signal:AbortSignal.timeout(15000)}).then(async r=>{const b=await r.json();if(!r.ok||b.success!==true||!Array.isArray(b.data)||b.data.length!==0)process.exit(1)}).catch(()=>process.exit(1))'
# Existing public health contract returns 200/degraded for compatibility; the
# image's readiness command, not HTTP status alone, must reject unavailable DB.
docker stop "$db" >/dev/null
docker exec "$api" node -e 'fetch("http://127.0.0.1:8080/api/health",{signal:AbortSignal.timeout(25000)}).then(async r=>{const b=await r.json();if(r.status!==200||b.status!=="degraded"||b.database!=="disconnected")process.exit(1)}).catch(()=>process.exit(1))'
set +e
docker exec "$api" node backend/src/readiness.cjs
readiness_exit=$?
set -e
test "$readiness_exit" = 1
test "$(docker inspect --format '{{.State.Running}}' "$api")" = true
echo 'PASS: locked API image, non-root Node 22, migrated fixture, strict TLS, empty listings, fail-closed readiness'
docker image inspect --format 'image_id={{.Id}} user={{.Config.User}}' "$image"
