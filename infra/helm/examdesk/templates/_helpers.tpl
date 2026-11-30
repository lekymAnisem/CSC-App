{{- define "examdesk.pullSecret" -}}
{{- with .Values.imagePullSecret }}
imagePullSecrets:
  - name: {{ . | quote }}
{{- end }}
{{- end }}

{{- define "examdesk.appHost" -}}
{{- required "Set appHost to the application's DNS hostname in the Argo CD Helm values" .Values.appHost -}}
{{- end }}

{{- define "examdesk.objectsHost" -}}
{{- default (include "examdesk.appHost" .) .Values.objectsHost -}}
{{- end }}

{{- define "examdesk.appOrigin" -}}
  {{- if .Values.testAccess.enabled -}}
    http://localhost:18080
  {{- else -}}
    {{- printf "https://%s" (include "examdesk.appHost" .) -}}
  {{- end -}}
{{- end }}

{{- define "examdesk.objectsOrigin" -}}
  {{- if .Values.testAccess.enabled -}}
    {{- include "examdesk.appOrigin" . -}}
  {{- else -}}
    {{- printf "https://%s" (include "examdesk.objectsHost" .) -}}
  {{- end -}}
{{- end }}

{{- define "examdesk.commonEnvironment" -}}
- name: NODE_ENV
  value: {{ ternary "development" "production" .Values.testAccess.enabled | quote }}
- name: APP_ORIGIN
  value: {{ include "examdesk.appOrigin" . | quote }}
- name: NODE_EXTRA_CA_CERTS
  value: /trust/ca.crt
{{- end }}
