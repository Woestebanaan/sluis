/**
 * Every tool call the agent makes, logged with its time and outcome (PLAN.md section 14,
 * `toolCallTracing`). Arguments stay out of the log: they can hold descriptions.
 * Milestone 8 sends the same as OpenTelemetry spans.
 */
import { log } from "@planner/telemetry";
import type { ChatMiddleware } from "@tanstack/ai";

export interface ToolCallRecord {
  tool: string;
  ok: boolean;
  ms: number;
  threadId?: string | undefined;
}

export function toolCallTracing(record: (call: ToolCallRecord) => void): ChatMiddleware {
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
