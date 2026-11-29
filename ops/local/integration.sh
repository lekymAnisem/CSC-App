#!/bin/sh
set -eu
if [ "$(docker compose exec -T postgres psql -U examdesk -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='examdesk_integration'")" != 1 ]; then
  docker compose exec -T postgres createdb -U examdesk examdesk_integration
fi
docker compose exec -T -e EXAMDESK_INTEGRATION=true -e REQUIRE_EMAIL_VERIFICATION=false -e S3_BROWSER_ENDPOINT=http://storage:9000 api sh -ec '
  export DATABASE_URL="${DATABASE_URL%/*}/examdesk_integration"
  export REDIS_URL="${REDIS_URL%/}/1"
  /app/node_modules/.bin/prisma migrate deploy
  node dist/prisma/seed.js
  node --test dist/src/flows.integration.js
'
