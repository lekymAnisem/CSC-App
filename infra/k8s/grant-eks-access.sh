#!/usr/bin/env bash
set -euo pipefail

user_arn="${EKS_USER_ARN:-arn:aws:iam::240250534490:user/lekym}"
username="${EKS_USERNAME:-lekym}"
groups="${EKS_GROUPS:-system:masters}"

if ! command -v kubectl >/dev/null 2>&1; then
  echo "kubectl is required" >&2
  exit 1
fi

if ! kubectl -n kube-system get configmap aws-auth >/dev/null 2>&1; then
  echo "Cannot read kube-system/aws-auth. Check your kubeconfig and cluster access." >&2
  exit 1
fi

tmp=$(mktemp)
backup="aws-auth-backup-$(date +%Y%m%d%H%M%S).yaml"
trap 'rm -f "$tmp"' EXIT

kubectl -n kube-system get configmap aws-auth -o yaml >"$backup"
kubectl -n kube-system get configmap aws-auth -o json >"$tmp"

ruby -ryaml -rjson -e '
  path, arn, username, groups = ARGV
  cm = JSON.parse(File.read(path))
  data = cm["data"] ||= {}
  users = data["mapUsers"] ? (YAML.safe_load(data["mapUsers"]) || []) : []
  unless users.any? { |entry| entry.is_a?(Hash) && entry["userarn"] == arn }
    users << {
      "userarn" => arn,
      "username" => username,
      "groups" => groups.split(",").map(&:strip).reject(&:empty?)
    }
  end
  data["mapUsers"] = users.to_yaml.sub(/\A---\s*\n/, "")
  File.write(path, JSON.generate(cm))
' "$tmp" "$user_arn" "$username" "$groups"

kubectl replace -f "$tmp"
echo "Granted $user_arn access as $username (groups: $groups). Backup: $backup"
