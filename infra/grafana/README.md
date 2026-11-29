# ExamDesk monitoring

The [dashboard JSON](../helm/examdesk/dashboards/examdesk.json) is provisioned by the ExamDesk Helm chart and the local Compose monitoring profile. It uses the datasource UID `examdesk-prom`. Alert rules in the chart are visible in Prometheus. An external notification receiver can be added to the monitoring stack.

The application collects HTTP request rates and latency, inventory, admissions, durable background jobs, queue depth, and PostgreSQL connection counts. Node Exporter supplies host CPU, memory, and filesystem metrics on K3s. Series labels do not contain applicant or document identifiers.
