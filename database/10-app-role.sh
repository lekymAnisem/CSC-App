#!/bin/sh
set -eu
# Local Compose can use its development bootstrap user.
[ -n "${APP_DATABASE_PASSWORD:-}" ] || exit 0
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv runtime_password APP_DATABASE_PASSWORD
CREATE ROLE examdesk_app LOGIN PASSWORD :'runtime_password';
REVOKE CONNECT ON DATABASE examdesk FROM PUBLIC;
GRANT CONNECT ON DATABASE examdesk TO examdesk_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO examdesk_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO examdesk_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO examdesk_app;
SQL
