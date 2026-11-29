{{- define "examdesk.pullSecret" -}}
{{- with .Values.imagePullSecret }}
imagePullSecrets:
  - name: {{ . | quote }}
{{- end }}
{{- end }}

{{- define "examdesk.commonEnvironment" -}}
- name: NODE_ENV
  value: production
- name: APP_ORIGIN
  value: {{ printf "https://%s" (required "Set appHost" .Values.appHost) | quote }}
- name: NODE_EXTRA_CA_CERTS
  value: /trust/ca.crt
{{- end }}
