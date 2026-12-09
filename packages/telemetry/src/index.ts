/**
 * OpenTelemetry for the api, the agent and the worker: traces, metrics and logs, set up the
 * standard way (docs/notes/observability.md).
 *
 * - OpenTelemetry's Node SDK reads the standard OTEL_* variables: OTEL_SERVICE_NAME,
 *   OTEL_RESOURCE_ATTRIBUTES, OTEL_EXPORTER_OTLP_ENDPOINT and its per-signal forms,
 *   OTEL_TRACES_SAMPLER, OTEL_METRIC_EXPORT_INTERVAL, OTEL_SDK_DISABLED and the rest.
 * - Traces and metrics go out over OTLP once an endpoint for them is set (or
 *   OTEL_<SIGNAL>_EXPORTER names an exporter). Without one they're off, where the SDK alone
 *   would send to localhost, so a laptop and the tests need no collector.
 * - Logs are OpenTelemetry log records too. OTEL_LOGS_EXPORTER is "console" unless set: one
 *   line each on stdout, JSON in production with the trace context fields the specification
 *   gives for logs outside OTLP (trace_id, span_id, trace_flags), which a collector that reads
 *   the log can parse. "otlp" sends them over OTLP as well, "none" drops them.
 * - Calls with fetch (Jira, Azure DevOps, the models, the agent's calls to the api) get
 *   client spans, the standard http.client metrics and the `traceparent` header from the
 *   official undici instrumentation; the event loop, heap and garbage collection get the
 *   standard runtime metrics from the Node.js one.
 * - HTTP servers get spans and http.server.request.duration as the semantic conventions name
 *   them (traceRequests).
 *
 * Spans, metrics and logs carry ids, names, counts and outcomes. Never a token, a description
 * or what someone wrote in the chat (CLAUDE.md, hard rule 7).
 */
import {
  context,
  diag,
  isSpanContextValid,
  logs,
  metrics,
  propagation,
  SeverityNumber,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Meter,
  type Span,
  type DiagLogger,
  type SpanContext,
  type Tracer,
} from "@opentelemetry/api";
import { diagLogLevelFromString, hrTimeToTimeStamp, millisToHrTime } from "@opentelemetry/core";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { RuntimeNodeInstrumentation } from "@opentelemetry/instrumentation-runtime-node";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import { defaultResource, resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, type LogRecordProcessor, type ReadableLogRecord } from "@opentelemetry/sdk-logs";
import { AggregationType, type ViewOptions } from "@opentelemetry/sdk-metrics";
import { startNodeSdk } from "@opentelemetry/sdk-node";
import {
  ATTR_ERROR_TYPE,
  ATTR_EXCEPTION_MESSAGE,
  ATTR_EXCEPTION_TYPE,
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_SERVICE_NAME,
  ATTR_URL_PATH,
  ATTR_URL_SCHEME,
  METRIC_HTTP_SERVER_REQUEST_DURATION,
} from "@opentelemetry/semantic-conventions";
import { ATTR_SERVICE_NAMESPACE, METRIC_GEN_AI_CLIENT_OPERATION_DURATION, METRIC_GEN_AI_CLIENT_TOKEN_USAGE } from "@opentelemetry/semantic-conventions/incubating";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import { formatWithOptions } from "node:util";

export interface Telemetry {
  tracer: Tracer;
  /** Instruments from it record nothing unless metrics are exported. */
  meter: Meter;
  /** Whether traces or metrics go anywhere. */
  enabled: boolean;
  /** Sends what's left. Call it before the process exits. */
  shutdown(): Promise<void>;
}

type Env = Record<string, string | undefined>;

const isSet = (value: string | undefined) => value !== undefined && value.trim() !== "";

/** Whether a signal is exported: OTEL_<SIGNAL>_EXPORTER names an exporter ("none" too), or an OTLP endpoint for it is set. */
export function exportsSignal(env: Env, signal: "TRACES" | "METRICS"): boolean {
  return isSet(env[`OTEL_${signal}_EXPORTER`]) || isSet(env.OTEL_EXPORTER_OTLP_ENDPOINT) || isSet(env[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`]);
}

/** Requests the undici instrumentation leaves alone: the judge asking the chat model every few seconds whether it's free. */
const QUIET_PATHS = /\/(slots|health)(\?|$)/;

/** The semantic conventions' advice for the GenAI client histograms. */
const GEN_AI_DURATION_BUCKETS = [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92];
const GEN_AI_TOKEN_BUCKETS = [1, 4, 16, 64, 256, 1024, 4096, 16_384, 65_536, 262_144, 1_048_576, 4_194_304, 16_777_216, 67_108_864];

/**
 * Buckets for histograms that others create without any: TanStack AI's otel middleware makes
 * the GenAI ones, which would otherwise get the SDK's defaults (0, 5, 10, 25 ...), useless for
 * seconds and tokens. A view applies to every instrument of that name, ours included.
 */
const VIEWS: ViewOptions[] = [
  { instrumentName: METRIC_GEN_AI_CLIENT_OPERATION_DURATION, aggregation: { type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM, options: { boundaries: GEN_AI_DURATION_BUCKETS } } },
  { instrumentName: METRIC_GEN_AI_CLIENT_TOKEN_USAGE, aggregation: { type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM, options: { boundaries: GEN_AI_TOKEN_BUCKETS } } },
];

/**
 * Starts OpenTelemetry for one service, named `serviceName` in namespace "sluis" unless
 * OTEL_SERVICE_NAME or OTEL_RESOURCE_ATTRIBUTES say otherwise. Call it once, first thing.
 */
export function startTelemetry(serviceName: string, env: Env = process.env): Telemetry {
  const traces = exportsSignal(env, "TRACES");
  const metricsOn = exportsSignal(env, "METRICS");
  const processors = logProcessors(env);
  const logLevel = env.OTEL_LOG_LEVEL ?? "warn";
  const sdk = startNodeSdk({
    logLevel,
    // The lowest priority: OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES win over these.
    baseResource: defaultResource().merge(resourceFromAttributes({ [ATTR_SERVICE_NAME]: serviceName, [ATTR_SERVICE_NAMESPACE]: "sluis" })),
    ...(traces ? {} : { spanProcessors: [] }),
    ...(metricsOn ? {} : { metricReaders: [] }),
    views: VIEWS,
    logRecordProcessors: processors,
    instrumentations: [
      // Only inside a trace: a request, a job or a chat. Probes calling out on their own (the agent's
      // readiness asks the api every few seconds) would otherwise each start a trace.
      new UndiciInstrumentation({ requireParentforSpans: true, ignoreRequestHook: (request) => QUIET_PATHS.test(request.path) }),
      new RuntimeNodeInstrumentation(),
    ],
  });
  // The SDK set a plain console logger for its own messages; from here on they're lines like ours.
  diag.setLogger(new DiagLines(logFormatOf(env)), { logLevel: diagLogLevelFromString(logLevel), suppressOverrideMessage: true });
  logsViaSdk = env.OTEL_SDK_DISABLED?.trim().toLowerCase() !== "true" && processors.length > 0;
  return {
    tracer: trace.getTracer(serviceName),
    meter: metrics.getMeter(serviceName),
    enabled: traces || metricsOn,
    shutdown: () => sdk.shutdown(),
  };
}

/** Runs `fn` in a span, ending it with the outcome. A thrown error is recorded and thrown on. */
export async function inSpan<T>(tracer: Tracer, name: string, attributes: Attributes, fn: (span: Span) => Promise<T>, kind: SpanKind = SpanKind.INTERNAL): Promise<T> {
  return tracer.startActiveSpan(name, { attributes, kind }, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      markFailed(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Records an error on a span, with error.type as the semantic conventions ask. */
export function markFailed(span: Span, error: unknown): void {
  const failure = error instanceof Error ? error : new Error(String(error));
  span.recordException(failure);
  span.setAttribute(ATTR_ERROR_TYPE, errorType(error));
  span.setStatus({ code: SpanStatusCode.ERROR, message: failure.message });
}

/** error.type: the error's class name, or "_OTHER" when it has none worth giving. */
export function errorType(error: unknown): string {
  return error instanceof Error && error.name && error.name !== "Error" ? error.name : "_OTHER";
}

/** The semantic conventions' advice for http.server.request.duration, in seconds. */
const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10];

/**
 * A server span per HTTP request, named by its route, continuing the caller's trace when it
 * sent a `traceparent` (the agent's calls to the api's internal port do), and the request's
 * duration in http.server.request.duration. Call it after startTelemetry, so the histogram is real.
 */
export function traceRequests(tracer: Tracer, meter: Meter = metrics.getMeter("@planner/telemetry")): MiddlewareHandler {
  const duration = meter.createHistogram(METRIC_HTTP_SERVER_REQUEST_DURATION, {
    unit: "s",
    description: "Duration of HTTP server requests.",
    advice: { explicitBucketBoundaries: HTTP_DURATION_BUCKETS },
  });
  return async (c, next) => {
    const started = performance.now();
    const parent = propagation.extract(context.active(), Object.fromEntries(c.req.raw.headers));
    // routePath(c, -1) is the route the request ended up at, such as /internal/items/:id; "/*" when none matched.
    const matched = routePath(c, -1);
    const route = matched && !/^\/?\*$/.test(matched) ? matched : undefined;
    const common: Attributes = {
      [ATTR_HTTP_REQUEST_METHOD]: c.req.method,
      [ATTR_URL_SCHEME]: new URL(c.req.url).protocol.replace(/:$/, ""),
      ...(route ? { [ATTR_HTTP_ROUTE]: route } : {}),
    };
    await context.with(parent, () =>
      tracer.startActiveSpan(route ? `${c.req.method} ${route}` : c.req.method, { kind: SpanKind.SERVER, attributes: { ...common, [ATTR_URL_PATH]: c.req.path } }, async (span) => {
        let failure: string | undefined;
        try {
          await next();
        } catch (error) {
          failure = errorType(error);
          markFailed(span, error);
          throw error;
        } finally {
          const status = c.res.status;
          span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, status);
          if (!failure && status >= 500) {
            failure = String(status);
            span.setAttribute(ATTR_ERROR_TYPE, failure);
            span.setStatus({ code: SpanStatusCode.ERROR });
          }
          duration.record((performance.now() - started) / 1000, { ...common, [ATTR_HTTP_RESPONSE_STATUS_CODE]: status, ...(failure ? { [ATTR_ERROR_TYPE]: failure } : {}) });
          span.end();
        }
      }),
    );
  };
}

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

export type LogFormat = "json" | "text";

/** LOG_FORMAT, or JSON in production (what a collector parses) and plain text elsewhere. */
export function logFormatOf(env: Env): LogFormat {
  const format = env.LOG_FORMAT?.trim().toLowerCase();
  if (format === "json" || format === "text") return format;
  return env.NODE_ENV === "production" ? "json" : "text";
}

/** OTEL_LOGS_EXPORTER: "console" (the default here), "otlp", both, or "none". */
function logProcessors(env: Env): LogRecordProcessor[] {
  const names = (env.OTEL_LOGS_EXPORTER ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (names.includes("none")) return [];
  const processors: LogRecordProcessor[] = [];
  if (names.length === 0 || names.includes("console")) processors.push(new ConsoleLineProcessor(logFormatOf(env)));
  if (names.includes("otlp")) processors.push(new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() }));
  return processors;
}

/**
 * One line per record, warnings and errors on stderr, written the moment it's logged. Not the
 * SDK's SimpleLogRecordProcessor: that one holds a record until the resource's detectors have
 * answered, so the line that says why a service won't start was lost to the process.exit right
 * after it. A line carries nothing of the resource, so there's nothing to wait for.
 */
export class ConsoleLineProcessor implements LogRecordProcessor {
  constructor(private readonly format: LogFormat) {}
  onEmit(record: ReadableLogRecord): void {
    writeLine(record.severityNumber, formatLogRecord(record, this.format));
  }
  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

const writeLine = (severity: SeverityNumber | undefined, line: string) => ((severity ?? 0) >= SeverityNumber.WARN ? process.stderr : process.stdout).write(`${line}\n`);

type LineRecord = Pick<ReadableLogRecord, "hrTime" | "severityText" | "body" | "attributes"> & { spanContext?: SpanContext | undefined };

/**
 * A log record as one line. JSON: `time`, `level` and `msg` (what a collector reading the log
 * looks for), the trace context as the specification names it for logs outside OTLP, then the
 * attributes. Text: the level, the message and the attributes, for a terminal.
 */
export function formatLogRecord(record: LineRecord, format: LogFormat): string {
  const message = typeof record.body === "string" ? record.body : JSON.stringify(record.body ?? "");
  const level = record.severityText ?? "INFO";
  const span = record.spanContext && isSpanContextValid(record.spanContext) ? record.spanContext : undefined;
  if (format === "text") {
    const extra = Object.entries(record.attributes).map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`);
    return [level.padEnd(5), message, ...extra].join(" ");
  }
  return JSON.stringify({
    ...record.attributes,
    time: hrTimeToTimeStamp(record.hrTime),
    level,
    msg: message,
    ...(span ? { trace_id: span.traceId, span_id: span.spanId, trace_flags: span.traceFlags.toString(16).padStart(2, "0") } : {}),
  });
}

/** Set by startTelemetry. Before it, and in the command-line tools, lines go straight to the console. */
let logsViaSdk = false;

function emit(severityNumber: SeverityNumber, severityText: string, message: string, attributes: Attributes = {}): void {
  if (logsViaSdk) {
    logs.getLogger("@planner/telemetry").emit({ severityNumber, severityText, body: message, attributes, context: context.active() });
    return;
  }
  const record: LineRecord = { hrTime: millisToHrTime(Date.now()), severityText, body: message, attributes, spanContext: trace.getActiveSpan()?.spanContext() };
  writeLine(severityNumber, formatLogRecord(record, logFormatOf(process.env)));
}

/**
 * The services' log. Messages are for a person reading them, in plain words; attributes carry
 * what a query filters on, named as the semantic conventions name them where they do.
 */
export const log = {
  debug: (message: string, attributes?: Attributes) => emit(SeverityNumber.DEBUG, "DEBUG", message, attributes),
  info: (message: string, attributes?: Attributes) => emit(SeverityNumber.INFO, "INFO", message, attributes),
  warn: (message: string, attributes?: Attributes) => emit(SeverityNumber.WARN, "WARN", message, attributes),
  error: (message: string, attributes?: Attributes) => emit(SeverityNumber.ERROR, "ERROR", message, attributes),
};

/**
 * OpenTelemetry's own messages (an export that failed, a setting it can't use) as lines in the
 * same format as the log, so the collector reads their level too. Written straight out, never
 * through the Logs SDK, which could report a problem of its own back here.
 */
export class DiagLines implements DiagLogger {
  constructor(private readonly format: LogFormat) {}
  error = (message: string, ...args: unknown[]) => this.write(SeverityNumber.ERROR, "ERROR", message, args);
  warn = (message: string, ...args: unknown[]) => this.write(SeverityNumber.WARN, "WARN", message, args);
  info = (message: string, ...args: unknown[]) => this.write(SeverityNumber.INFO, "INFO", message, args);
  debug = (message: string, ...args: unknown[]) => this.write(SeverityNumber.DEBUG, "DEBUG", message, args);
  verbose = (message: string, ...args: unknown[]) => this.write(SeverityNumber.TRACE, "TRACE", message, args);

  private write(severity: SeverityNumber, severityText: string, message: string, args: unknown[]): void {
    const record: LineRecord = { hrTime: millisToHrTime(Date.now()), severityText, body: `OpenTelemetry: ${formatWithOptions({ breakLength: Infinity }, message, ...args)}`, attributes: {} };
    writeLine(severity, formatLogRecord(record, this.format));
  }
}

/** exception.type and exception.message for a log record about an error, as the semantic conventions name them. */
export function exceptionAttributes(error: unknown, message: string): Attributes {
  return { [ATTR_EXCEPTION_TYPE]: error instanceof Error ? error.name : typeof error, [ATTR_EXCEPTION_MESSAGE]: message };
}

export { metrics, SpanKind, trace, type Attributes, type Meter, type Span, type Tracer };
