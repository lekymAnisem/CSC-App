FROM postgres:17-alpine

COPY database/pg_hba.conf /etc/examdesk/pg_hba.conf
COPY --chmod=755 database/10-app-role.sh /docker-entrypoint-initdb.d/10-app-role.sh
USER 70:70
