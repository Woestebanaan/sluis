# Observability: traces, metrics and logs with OpenTelemetry

Verified 2026-11-10 against `@opentelemetry/sdk-node` 0.301.0. Since M27 sluis is a desktop app:
nothing leaves the machine unless `OTEL_EXPORTER_OTLP_ENDPOINT` names a collector, and the
cluster's stack it sent to until then went with the cluster.

## What follows the standard

- **Setup.** `packages/telemetry` starts OpenTelemetry's Node SDK (`startNodeSdk`), which reads the
  standard variables ([SDK environment variables](https://opentelemetry.io/docs/specs/otel/configuration/sdk-environment-variables/)):
  `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_EXPORTER_OTLP_ENDPOINT` and its per-signal
  forms (`..._TRACES_ENDPOINT`, `..._METRICS_ENDPOINT`), `OTEL_EXPORTER_OTLP_PROTOCOL` (default
  `http/protobuf`), `OTEL_TRACES_SAMPLER`, `OTEL_METRIC_EXPORT_INTERVAL`, `OTEL_SDK_DISABLED`,
  `OTEL_LOG_LEVEL`. Two choices of ours on top:
  - A signal is exported only when an endpoint for it is set, or `OTEL_<SIGNAL>_EXPORTER` names
    an exporter. The SDK alone would send to `localhost:4318`, which fails on a laptop and in tests.
  - `OTEL_LOGS_EXPORTER` defaults to `console` here, not `otlp` (below). `otlp` adds OTLP export,
    `none` drops logs.
- **Resource.** `startTelemetry` names the service: `sluis-desktop` for the backend's process (the
  api, the jobs and the web build) and `planner-agent` for the agent, both with
  `service.namespace=sluis`. `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` win over these.
  Until M27 the cluster's chart named each Deployment (`planner-api`, `planner-worker`) and added
  the pod's `k8s.*` attributes.
- **HTTP.** Server spans named `{method} {http.route}` and `http.server.request.duration` with
  `http.request.method`, `http.route`, `http.response.status_code`, `url.scheme`, `error.type`
  ([HTTP conventions](https://opentelemetry.io/docs/specs/semconv/http/)), from our Hono middleware
  (`traceRequests`), since there is no official Hono instrumentation. Outgoing `fetch` (Jira, Azure
  DevOps, the models, the agent's calls to the api) gets client spans, `http.client.request.duration`
  and the `traceparent` header from the official `@opentelemetry/instrumentation-undici`. That's why
  `packages/tools` no longer adds `traceparent` itself: the header would be sent twice.
- **Jobs.** Each pg-boss job run is a consumer span `process {queue}` with `messaging.system=pg-boss`,
  `messaging.destination.name`, `messaging.operation.type=process`, and its duration in
  `messaging.process.duration` ([messaging conventions](https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/)).
- **Models.** The agent's chat and the duplicate judge use TanStack AI's `otelMiddleware` with a
  meter: GenAI spans plus `gen_ai.client.operation.duration` and `gen_ai.client.token.usage`
  ([GenAI conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/)), never prompt or
  answer text (`captureContent: false`). Calls to the embeddings model are recorded by hand the
  same way: span `embeddings {model}`, `gen_ai.operation.name=embeddings`, `gen_ai.provider.name=llama.cpp`
  (not one of the conventions' well-known providers), input tokens from llama.cpp's `usage`.
  TanStack's middleware still writes the older `gen_ai.system` for the provider, and gives its
  histograms no buckets, so the SDK has views that apply the conventions' bucket advice to both
  GenAI histograms, whoever creates them. The worker's embeddings instruments share the
  middleware's names and descriptions, so they're one metric.
- **Client spans only inside a trace** (`requireParentforSpans`): a call that isn't part of a
  request, a job or a chat would otherwise start a trace of its own.
- **Runtime.** `@opentelemetry/instrumentation-runtime-node`: `nodejs.eventloop.*` and `v8js.*`.
- **Logs.** Every line is an OpenTelemetry log record (`log.info` and friends in
  `packages/telemetry`, through the Logs API and SDK). With `LOG_FORMAT=json`, and only
  then (it's plain text unless that's set), the console exporter writes one JSON object per line: `time`, `level`
  (the severity text), `msg`, the attributes, and the trace context with the field names the
  specification gives for logs outside OTLP: `trace_id`, `span_id`, `trace_flags`
  ([Trace Context in non-OTLP Log Formats](https://opentelemetry.io/docs/specs/otel/compatibility/logging_trace_context/)).
  Error attributes are `exception.type` and `exception.message`. The SDK's own messages (an
  export that failed, a setting it can't use; level from `OTEL_LOG_LEVEL`, `warn` by default)
  are lines in the same format, starting with `OpenTelemetry:`. `startNodeSdk` installs a plain
  console logger for them, which `startTelemetry` replaces right after; those lines are written
  straight out, not through the Logs SDK, so a problem in it can't loop back.
- **Our own metrics** carry the `sluis.` prefix, as the naming guidelines ask for anything
  that isn't a convention ([metric naming](https://opentelemetry.io/docs/specs/semconv/general/naming/)).

## Sending it somewhere

With `OTEL_EXPORTER_OTLP_ENDPOINT` set (in `.env` for `pnpm dev`, in the shell for
`pnpm desktop`), traces and metrics go over OTLP/HTTP to that collector, from the backend and from
the agent, which is given `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_LOG_LEVEL` and no other `OTEL_*`
variable (`apps/desktop/src/agent-process.ts`).
Logs stay on the console, which the app writes to `backend.log`, unless
`OTEL_LOGS_EXPORTER=otlp`. sluis brings no collector and no dashboard of its own: the stack the
cluster had for this (Tempo, Prometheus, Loki and a Grafana dashboard) went with it in M27.

If the collector hands the metrics to Prometheus, this is what they're called there, as seen in the
cluster's. Prometheus's OTLP receiver translates names its own way by default: dots become underscores, the
unit and `_total` are appended, `service.namespace/service.name` becomes `job`
(`sluis/sluis-desktop`), `service.instance.id` becomes `instance`, and the other resource
attributes land only on `target_info`.

| OpenTelemetry | Prometheus |
|---|---|
| `http.server.request.duration` (s) | `http_server_request_duration_seconds_bucket` (`_count`, `_sum`) with `http_route`, `http_response_status_code` |
| `http.client.request.duration` (s) | `http_client_request_duration_seconds_*` with `server_address` |
| `messaging.process.duration` (s) | `messaging_process_duration_seconds_*` with `messaging_destination_name`, `error_type` |
| `gen_ai.client.operation.duration` (s) | `gen_ai_client_operation_duration_seconds_*` with `gen_ai_operation_name` |
| `gen_ai.client.token.usage` | `gen_ai_client_token_usage_*` with `gen_ai_token_type` |
| `sluis.sync.items` | `sluis_sync_items_total` with `sluis_tool`, `sluis_project`, `sluis_sync_kind`, `sluis_sync_change` (read, changed, removed, forgotten) |
| `sluis.sync.runs` | `sluis_sync_runs_total` with `sluis_outcome` |
| `sluis.embeddings.items` | `sluis_embeddings_items_total` with `sluis_embeddings_outcome` (embedded, unchanged, dropped) |
| `sluis.duplicates.verdicts` | `sluis_duplicates_verdicts_total`: pairs the judge gave a verdict in a scan |
| `sluis.duplicates.scans` | `sluis_duplicates_scans_total` with `sluis_outcome` |
| `sluis.duplicates.scan.duration` (s) | `sluis_duplicates_scan_duration_seconds_*` with `sluis_duplicates_phase` (search, judge) |

## Without a collector

Nothing is exported. `OTEL_TRACES_EXPORTER=console` prints the spans, and `LOG_FORMAT=json` shows
each log line as a collector would get it. A job's runs are spans named `process {queue}`, such as
`process duplicates.scan-item`.

## What isn't covered

- Database queries have no spans: PGlite has no OpenTelemetry instrumentation.
- sluis runs as ES modules (under `tsx` from the repository, bundled by esbuild in the app),
  without the `--import` loader hook that
  monkey-patching instrumentations need. Only instrumentations that use Node's diagnostics
  channels (undici) or don't patch anything (runtime) work, which is why those two were chosen.
