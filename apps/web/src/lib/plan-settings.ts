/**
 * The Planning view's setting (PLAN.md M20, and milestone 28): whether the critical path counts
 * the room between items in calendar days or in working days. It's the setting "planning.days",
 * a line of settings.jsonc like any other: the Settings page's Planning section changes it, and
 * the chart sends it with each critical path request. Calendar days until the settings are read.
 */
import type { DayCount } from "@planner/core";
import { useCallback } from "react";
import { useChangeSettings, useSetting } from "./queries";
import { CHOICE_LABELS } from "./setting-rows";

export const DAY_COUNT_LABELS: Record<DayCount, string> = CHOICE_LABELS["planning.days"];

/** How room is counted, and a way to change it. */
export function usePlanDays(): [DayCount, (days: DayCount) => void] {
  const days = useSetting("planning.days").value;
  const { mutate } = useChangeSettings();
  const set = useCallback((next: DayCount) => mutate({ set: { "planning.days": next } }), [mutate]);
  return [days, set];
}
