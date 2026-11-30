#!/usr/bin/env bash
set -euo pipefail
umask 077

secret_names=(examdesk-db examdesk-runtime examdesk-internal-tls examdesk-grafana)
if [[ "${EXAMDESK_TEST_ACCESS:-false}" != true ]]; then
  : "${TURNSTILE_SECRET:?Set the production Turnstile secret}"
  : "${SMTP_URL:?Set smtp:// or smtps:// with percent-encoded SMTP credentials}"
  : "${MAIL_FROM:?Set a verified SMTP sender}"
  : "${APP_TLS_CERT:?Set the path to the public app certificate full chain}"
  : "${APP_TLS_KEY:?Set the path to the app TLS key}"
  openssl x509 -in "$APP_TLS_CERT" -noout -checkend 86400
  openssl pkey -in "$APP_TLS_KEY" -noout
  secret_names+=(examdesk-web-tls)
  if [[ -n "${OBJECTS_TLS_CERT:-}" || -n "${OBJECTS_TLS_KEY:-}" ]]; then
    : "${OBJECTS_TLS_CERT:?Set the path to the uploads certificate full chain}"
    : "${OBJECTS_TLS_KEY:?Set the path to the uploads TLS key}"
    openssl x509 -in "$OBJECTS_TLS_CERT" -noout -checkend 86400
    openssl pkey -in "$OBJECTS_TLS_KEY" -noout
    secret_names+=(examdesk-objects-tls)
  fi
fi

namespace=${EXAMDESK_NAMESPACE:-examdesk}
if [[ ${#namespace} -gt 63 || ! "$namespace" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
  printf 'EXAMDESK_NAMESPACE must be a valid Kubernetes namespace name.\n' >&2
  exit 1
fi
database_host="database.$namespace.svc.cluster.local"
redis_host="redis.$namespace.svc.cluster.local"
kubectl get namespace "$namespace" >/dev/null || kubectl create namespace "$namespace"
for name in "${secret_names[@]}"; do
  found=$(kubectl -n "$namespace" get secret "$name" --ignore-not-found -o name)
  if [[ -n "$found" ]]; then
    printf 'Secret %s already exists. Bootstrap only initializes an empty installation.\n' "$name" >&2
    exit 1
  fi
done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
random_hex() { openssl rand -hex 32; }

openssl req -new -x509 -days 1825 -newkey rsa:3072 -nodes -sha256 \
  -subj '/CN=ExamDesk Internal CA' -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=ExamDesk internal services' \
  -keyout "$tmp/tls.key" -out "$tmp/node.csr" 2>/dev/null
cat >"$tmp/extensions" <<CERT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:$database_host,DNS:$redis_host
CERT
openssl x509 -req -days 397 -in "$tmp/node.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" \
  -CAcreateserial -out "$tmp/tls.crt" -extfile "$tmp/extensions" 2>/dev/null

owner_password=$(random_hex)
app_password=$(random_hex)
redis_password=$(random_hex)
printf 'POSTGRES_PASSWORD=%s\nAPP_DATABASE_PASSWORD=%s\nMIGRATION_DATABASE_URL=%s\n' \
  "$owner_password" "$app_password" \
  "postgresql://examdesk_owner:$owner_password@$database_host:5432/examdesk?sslmode=verify-full&sslrootcert=%2Ftrust%2Fca.crt" >"$tmp/db"
{
  printf 'DATABASE_URL=%s\n' "postgresql://examdesk_app:$app_password@$database_host:5432/examdesk?sslmode=verify-full&sslrootcert=%2Ftrust%2Fca.crt"
  printf 'REDIS_PASSWORD=%s\nREDIS_URL=%s\n' "$redis_password" "rediss://:$redis_password@$redis_host:6379"
  for key in SMTP_URL MAIL_FROM TURNSTILE_SECRET; do
    if [[ -n "${!key:-}" ]]; then printf '%s=%s\n' "$key" "${!key}"; fi
  done
  if [[ -n "${PAYMENT_CHECKOUT_URL:-}" ]]; then printf 'PAYMENT_CHECKOUT_URL=%s\n' "$PAYMENT_CHECKOUT_URL"; fi
  for key in ACCESS_SECRET REFRESH_SECRET MFA_SECRET PAYMENT_WEBHOOK_SECRET PERMIT_SECRET QUEUE_SECRET METRICS_TOKEN AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
    printf '%s=%s\n' "$key" "$(random_hex)"
  done
} >"$tmp/runtime"
printf 'admin-password=%s\n' "$(random_hex)" >"$tmp/grafana"

kubectl -n "$namespace" create secret generic examdesk-db --from-env-file="$tmp/db"
kubectl -n "$namespace" create secret generic examdesk-runtime --from-env-file="$tmp/runtime"
kubectl -n "$namespace" create secret generic examdesk-grafana --from-env-file="$tmp/grafana"
kubectl -n "$namespace" create secret generic examdesk-internal-tls \
  --from-file="ca.crt=$tmp/ca.crt" --from-file="tls.crt=$tmp/tls.crt" --from-file="tls.key=$tmp/tls.key"
if [[ "${EXAMDESK_TEST_ACCESS:-false}" != true ]]; then
  kubectl -n "$namespace" create secret tls examdesk-web-tls --cert="$APP_TLS_CERT" --key="$APP_TLS_KEY"
  if [[ -n "${OBJECTS_TLS_CERT:-}" ]]; then
    kubectl -n "$namespace" create secret tls examdesk-objects-tls --cert="$OBJECTS_TLS_CERT" --key="$OBJECTS_TLS_KEY"
  fi
fi
