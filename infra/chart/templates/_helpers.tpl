{{/* The image a service runs: one of WorkBot's 2 by the release's tag, or its own. */}}
{{- define "workbot.image" -}}
{{- $values := index . 0 -}}
{{- $name := index . 1 -}}
{{- if hasKey $values.image $name -}}
{{ index $values.image $name }}:{{ $values.image.tag }}
{{- else -}}
{{ $name }}
{{- end -}}
{{- end -}}

{{/* What every WorkBot container reads: the keys from the platform's Secret, the database's address, and the settings. */}}
{{- define "workbot.env" -}}
{{- if .Values.postgres.enabled }}
- name: POSTGRES_PASSWORD
  valueFrom:
    secretKeyRef: { name: {{ .Values.databaseSecret }}, key: POSTGRES_PASSWORD }
{{- end }}
- name: DATABASE_URL
{{- if .Values.postgres.enabled }}
  value: postgres://workbot:$(POSTGRES_PASSWORD)@postgres:5432/workbot
{{- else }}
  valueFrom:
    secretKeyRef: { name: {{ .Values.keysSecret }}, key: DATABASE_URL }
{{- end }}
{{- range $key := list "ANTHROPIC_API_KEY" "REALTIME_SECRET" "INNGEST_EVENT_KEY" "INNGEST_SIGNING_KEY" }}
- name: {{ $key }}
  valueFrom:
    secretKeyRef: { name: {{ $.Values.keysSecret }}, key: {{ $key }} }
{{- end }}
- name: COMMIT_SHA
  value: {{ .Values.image.tag | quote }}
{{- if .Values.egress.enabled }}
{{/* Every call out goes through the egress proxy: Node's fetch reads HTTPS_PROXY once NODE_USE_ENV_PROXY is set, and the cluster's own names go direct. */}}
- name: HTTPS_PROXY
  value: http://egress:3128
- name: NODE_USE_ENV_PROXY
  value: "1"
- name: NO_PROXY
  value: localhost,127.0.0.1,.svc,.cluster.local,web,realtime,inngest,browser,postgres,egress
{{- end }}
{{- range $name, $value := .Values.env }}
- name: {{ $name }}
  value: {{ $value | quote }}
{{- end }}
{{- end -}}

{{/* WorkBot's own containers run as user 1000, by number, as runAsNonRoot can't check a name, on a read-only root with every capability dropped. */}}
{{- define "workbot.securityContext" -}}
runAsUser: 1000
runAsGroup: 1000
runAsNonRoot: true
readOnlyRootFilesystem: true
allowPrivilegeEscalation: false
capabilities:
  drop: ["ALL"]
{{- end -}}
