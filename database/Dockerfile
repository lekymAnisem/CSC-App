FROM postgres:17-alpine

# Preserve the upstream entrypoint's optional privilege drop with Alpine's helper.
RUN apk upgrade --no-cache \
    && apk add --no-cache su-exec redis \
    && rm /usr/local/bin/gosu
RUN ln -s "$(command -v su-exec)" /usr/local/bin/gosu
COPY database/pg_hba.conf /etc/examdesk/pg_hba.conf
COPY --chmod=755 database/10-app-role.sh /docker-entrypoint-initdb.d/10-app-role.sh
USER 70:70
