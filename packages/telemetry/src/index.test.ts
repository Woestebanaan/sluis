import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { LoggerProvider } from "@opentelemetry/sdk-logs";
import { MeterProvider, MetricReader } from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ConsoleLineProcessor, DiagLines, exportsSignal, formatLogRecord, inSpan, logFormatOf, traceRequests } from "./index";

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
/** The processor hands spans over asynchronously. */
const finished = async () => {
  await provider.forceFlush();
  return exporter.getFinishedSpans();
};

/** Collects on demand, for the test. */
class TestReader extends MetricReader {
  protected onForceFlush(): Promise<void> {
    return Promise.resolve();
  }
  protected onShutdown(): Promise<void> {
    return Promise.resolve();
  }
}

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
});
afterAll(() => {
  trace.disable();
  context.disable();
  propagation.disable();
});

describe("telemetry", () => {
  it("exports a signal only when an exporter or an endpoint for it is set", () => {
    expect(exportsSignal({}, "TRACES")).toBe(false);
    expect(exportsSignal({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" }, "METRICS")).toBe(true);
    expect(exportsSignal({ OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://prometheus:9090/api/v1/otlp/v1/metrics" }, "METRICS")).toBe(true);
    expect(exportsSignal({ OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://prometheus:9090/api/v1/otlp/v1/metrics" }, "TRACES")).toBe(false);
    expect(exportsSignal({ OTEL_TRACES_EXPORTER: "console" }, "TRACES")).toBe(true);
  });

  it("names request spans by route, continues the caller's trace, and measures the request", async () => {
    exporter.reset();
    const reader = new TestReader();
    const meterProvider = new MeterProvider({ readers: [reader] });
    const tracer = trace.getTracer("test");
    const app = new Hono();
    app.use("*", traceRequests(tracer, meterProvider.getMeter("test")));
    app.get("/internal/items/:id", (c) => c.json({ ok: true }));
    const headers: Record<string, string> = {};
    await inSpan(tracer, "agent tool get_work_item", { "gen_ai.tool.name": "get_work_item" }, async () => {
      propagation.inject(context.active(), headers);
    });
    expect(headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    await app.request("/internal/items/jira:SHOP-14", { headers });

    const spans = await finished();
    const request = spans.find((span) => span.name === "GET /internal/items/:id");
    const tool = spans.find((span) => span.name === "agent tool get_work_item");
    expect(request?.attributes).toMatchObject({ "http.request.method": "GET", "http.route": "/internal/items/:id", "http.response.status_code": 200, "url.path": "/internal/items/jira:SHOP-14" });
    expect(request?.spanContext().traceId).toBe(tool?.spanContext().traceId);

    const { resourceMetrics } = await reader.collect();
    const metric = resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics).find((m) => m.descriptor.name === "http.server.request.duration");
    expect(metric?.descriptor.unit).toBe("s");
    // The route, not the path: one series per route however many ids there are.
    expect(metric?.dataPoints[0]?.attributes).toEqual({ "http.request.method": "GET", "url.scheme": "http", "http.route": "/internal/items/:id", "http.response.status_code": 200 });
  });

  it("records a failure with its error.type and throws it on", async () => {
    exporter.reset();
    class SyncFailed extends Error {
      override name = "SyncFailed";
    }
    await expect(inSpan(trace.getTracer("test"), "job", {}, async () => Promise.reject(new SyncFailed("boom")))).rejects.toThrow("boom");
    const [span] = await finished();
    expect(span?.status.code).toBe(2);
    expect(span?.attributes["error.type"]).toBe("SyncFailed");
  });

  it("writes JSON log lines the cluster's collector reads, with the trace context the specification names", () => {
    const spanContext = { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: 1 };
    const line = formatLogRecord({ hrTime: [1_794_300_000, 0], severityText: "WARN", body: "Couldn't judge a pair", attributes: { "messaging.destination.name": "duplicates.judge" }, spanContext }, "json");
    expect(JSON.parse(line)).toEqual({
      time: "2026-11-10T08:40:00.000000000Z",
      level: "WARN",
      msg: "Couldn't judge a pair",
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      span_id: "b7ad6b7169203331",
      trace_flags: "01",
      "messaging.destination.name": "duplicates.judge",
    });
    expect(formatLogRecord({ hrTime: [0, 0], severityText: "INFO", body: "sync.poll done", attributes: { read: 3 } }, "text")).toBe("INFO  sync.poll done read=3");
  });

  it("writes a line the moment it's logged, so the reason a service won't start is seen before it exits", () => {
    // What a just-started service has: detectors (the host, the process) that haven't answered yet.
    const resource = resourceFromAttributes({ "host.name": new Promise<string>(() => {}) });
    const logger = new LoggerProvider({ resource, processors: [new ConsoleLineProcessor("text")] }).getLogger("test");
    const written: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    try {
      logger.emit({ severityNumber: 17, severityText: "ERROR", body: "SLUIS_KEY isn't a key.", attributes: {} });
    } finally {
      stderr.mockRestore();
    }
    expect(written).toEqual(["ERROR SLUIS_KEY isn't a key.\n"]);
  });

  it("writes OpenTelemetry's own warnings as log lines with their level", () => {
    const written: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    try {
      new DiagLines("json").warn('dropping invalid resource attribute value for key "%s"', "host.id");
    } finally {
      stderr.mockRestore();
    }
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0] ?? "")).toMatchObject({ level: "WARN", msg: 'OpenTelemetry: dropping invalid resource attribute value for key "host.id"' });
  });

  it("logs text unless LOG_FORMAT says JSON", () => {
    expect(logFormatOf({})).toBe("text");
    expect(logFormatOf({ LOG_FORMAT: "json" })).toBe("json");
    expect(logFormatOf({ LOG_FORMAT: " JSON " })).toBe("json");
    expect(logFormatOf({ LOG_FORMAT: "text" })).toBe("text");
  });
});
