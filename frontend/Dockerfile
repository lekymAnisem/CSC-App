FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci --workspace frontend --include-workspace-root
COPY frontend frontend
ARG VITE_TURNSTILE_SITE_KEY
ENV VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY
RUN npm run build -w frontend

FROM nginxinc/nginx-unprivileged:stable-alpine-slim
USER root
# Track Alpine's patched Nginx package while keeping the unprivileged entrypoint.
RUN apk upgrade --no-cache && apk add --no-cache 'nginx>=1.30.8'
ENV EXAMDESK_OBJECT_ORIGIN=""
COPY ops/local/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/frontend/dist/ /usr/share/nginx/html/
USER 101
EXPOSE 8080
