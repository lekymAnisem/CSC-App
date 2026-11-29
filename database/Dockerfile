FROM postgres:17-alpine

COPY pg_hba.conf /etc/examdesk/pg_hba.conf
COPY --chmod=755 10-app-role.sh /docker-entrypoint-initdb.d/10-app-role.sh