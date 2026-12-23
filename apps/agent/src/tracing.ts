/**
 * What the agent records of its work (PLAN.md section 14, `toolCallTracing`;
 * docs/notes/observability.md): every tool call logged with its time and outcome, and
 * OpenTelemetry's spans and measurements of a request, a chat, each model call and each tool
 * call. Arguments, prompts and answers stay out of both: they can hold descriptions.
 *
 * The tracer and the meter are OpenTelemetry's own for this process, which index.ts starts
 * (startTelemetry). Where nothing started them, as in the tests and the evals, they record nothing.
 */
import { log, metrics, trace } from "@planner/telemetry";
import type { ChatMiddleware } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { refusedInputInWords } from "./refused-input";

/** The agent's name in what it records: the service, and where its spans and measurements come from. */
export const AGENT_SERVICE = "planner-agent";

/** Asked each time they're used: a meter asked for before index.ts started OpenTelemetry would record nothing for good. */
export const agentTracer = () => trace.getTracer(AGENT_SERVICE);
export const agentMeter = () => metrics.getMeter(AGENT_SERVICE);

export interface ToolCallRecord {
  tool: string;
  ok: boolean;
  ms: number;
  threadId?: string | undefined;
}

function toolCallTracing(record: (call: ToolCallRecord) => void): ChatMiddleware {
  return {
    name: "tool-call-tracing",
    onAfterToolCall: (ctx, info) => {
      record({ tool: info.toolName, ok: info.ok, ms: Math.round(info.duration), threadId: ctx.threadId });
    },
  };
}

export const logToolCall = (call: ToolCallRecord) =>
  (call.ok ? log.info : log.warn)(`tool ${call.tool} ${call.ok ? "ok" : "failed"} in ${call.ms} ms${call.threadId ? ` (thread ${call.threadId})` : ""}`, {
    "gen_ai.tool.name": call.tool,
    "sluis.outcome": call.ok ? "succeeded" : "failed",
    "duration_ms": call.ms,
  });

/** Spans for a chat, each model call and each tool call, with how long they took and the tokens they used: never the prompt or the answer (captureContent is off). */
export const modelCallSpans = (): ChatMiddleware => otelMiddleware({ tracer: agentTracer(), meter: agentMeter(), captureContent: false });

/** What every model call that has tools ends its middleware with: a refused call names the field at fault, each tool call is handed to `record`, and the spans. */
export const toolCallMiddleware = (record: (call: ToolCallRecord) => void): ChatMiddleware[] => [refusedInputInWords(), toolCallTracing(record), modelCallSpans()];
