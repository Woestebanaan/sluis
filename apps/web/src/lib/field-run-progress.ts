/**
 * How far a run of a field's agent at many items has got (PLAN.md M30, "A field's agent at many
 * items"): run_field_agent sends a custom event after each item, which the agent's sidebar hands
 * here (agent-sidebar.tsx), and its step in the conversation shows ("Running Title's agent: 3 of
 * 12…", agent-steps.tsx). Kept by the tool call it's from, in this window, for as long as the
 * page is open: a conversation opened again shows only how each run ended.
 */
import { FIELD_RUN_PROGRESS, fieldRunProgressSchema, type FieldRunProgress } from "@planner/core";
import { useSyncExternalStore } from "react";

let runs: ReadonlyMap<string, FieldRunProgress> = new Map();
const listeners = new Set<() => void>();

/** A custom event of the chat's stream: kept when it's a run's progress, with the tool call it's from. */
export function takeFieldRunProgress(eventType: string, data: unknown, context: { toolCallId?: string | undefined }): void {
  if (eventType !== FIELD_RUN_PROGRESS) return;
  const progress = fieldRunProgressSchema.safeParse(data);
  // TanStack AI puts the tool call's id in the event's value too.
  const id = context.toolCallId ?? (data && typeof data === "object" && "toolCallId" in data && typeof data.toolCallId === "string" ? data.toolCallId : undefined);
  if (!progress.success || !id) return;
  runs = new Map(runs).set(id, { done: progress.data.done, total: progress.data.total });
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const snapshot = () => runs;

/** Every run's progress in this window, by its tool call. */
export const useFieldRunProgress = (): ReadonlyMap<string, FieldRunProgress> => useSyncExternalStore(subscribe, snapshot, snapshot);
