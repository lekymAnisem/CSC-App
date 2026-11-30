{{- define "examdesk.pullSecret" -}}
{{- with .Values.imagePullSecret }}
imagePullSecrets:
  - name: {{ . | quote }}
{{- end }}
{{- end }}

{{- define "examdesk.appHost" -}}
{{- required "Set appHost to the application's DNS hostname in the Argo CD Helm values" .Values.appHost -}}
{{- end }}

{{- define "examdesk.isTestAccess" -}}
  {{- if kindIs "bool" .Values.testAccess.enabled -}}
    {{- .Values.testAccess.enabled -}}
  {{- else -}}
    {{- empty .Values.appHost -}}
  {{- end -}}
{{- end }}

{{- define "examdesk.image" -}}
  {{- $image := index .root.Values.images .tier -}}
  {{- if and .root.Values.threeTier.enabled (ne (include "examdesk.isTestAccess" .root) "true") -}}
    {{- fail "threeTier.enabled requires localhost test access" -}}
  {{- end -}}
  {{- if and (not .root.Values.threeTier.enabled) (eq (include "examdesk.isTestAccess" .root) "true") -}}
    {{- $image = default (index .root.Values.testAccess.images .tier) $image -}}
  {{- end -}}
  {{- required (printf "Set images.%s from the GitOps release artifact" .tier) $image -}}
{{- end }}

{{- define "examdesk.objectsHost" -}}
{{- default (include "examdesk.appHost" .) .Values.objectsHost -}}
{{- end }}

{{- define "examdesk.appOrigin" -}}
  {{- if eq (include "examdesk.isTestAccess" .) "true" -}}
    http://localhost:18080
  {{- else -}}
    {{- printf "https://%s" (include "examdesk.appHost" .) -}}
  {{- end -}}
{{- end }}

{{- define "examdesk.objectsOrigin" -}}
  {{- if eq (include "examdesk.isTestAccess" .) "true" -}}
    {{- include "examdesk.appOrigin" . -}}
  {{- else -}}
    {{- printf "https://%s" (include "examdesk.objectsHost" .) -}}
  {{- end -}}
{{- end }}

{{- define "examdesk.commonEnvironment" -}}
- name: NODE_ENV
  value: {{ ternary "development" "production" (eq (include "examdesk.isTestAccess" .) "true") | quote }}
- name: APP_ORIGIN
  value: {{ include "examdesk.appOrigin" . | quote }}
- name: NODE_EXTRA_CA_CERTS
  value: /trust/ca.crt
{{- end }}
