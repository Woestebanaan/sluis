/**
 * The Planning view's settings, kept in this browser (PLAN.md M20): whether the critical path
 * counts the room between items in calendar days or in working days. The Settings page's
 * Planning card changes it; the chart sends it with each critical path request.
 */
import type { DayCount } from "@planner/core";
import { useCallback, useSyncExternalStore } from "react";
import { remember, remembered } from "./remembered";

const DAYS_KEY = "planner.plan.days";

export const DAY_COUNT_LABELS: Record<DayCount, string> = { calendar: "Calendar days", working: "Working days" };

const parse = (text: string): DayCount | undefined => (text === "calendar" || text === "working" ? text : undefined);

const listeners = new Set<() => void>();
const read = (): DayCount => remembered(DAYS_KEY, parse, "calendar");

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab's Settings page changes it too.
  const onStorage = (event: StorageEvent) => {
    if (event.key === DAYS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** How room is counted, and a way to change it. Calendar days until I choose otherwise. */
export function usePlanDays(): [DayCount, (days: DayCount) => void] {
  const days = useSyncExternalStore(subscribe, read, () => "calendar" as const);
  const set = useCallback((next: DayCount) => {
    remember(DAYS_KEY, next);
    for (const listener of listeners) listener();
  }, []);
  return [days, set];
}
