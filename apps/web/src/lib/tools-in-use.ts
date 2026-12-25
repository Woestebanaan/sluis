/**
 * The tools in use, as the api says them (GET /api/meta: `tools`), and what the app shows by
 * them (PLAN.md M40, part 2: "One tool alone"): no tool beside an item while one is in use, and
 * that tool's own word for a sprint. The words for labels are in lib/tags.ts.
 */
import { sprintHeading, tellsToolsApart, type Source } from "@planner/core";
import { useMeta } from "./queries";

const NOT_SAID: readonly Source[] = [];

/** The tools in use, in the app's order. None until the api says. */
export function useToolsInUse(): readonly Source[] {
  return useMeta().data?.tools ?? NOT_SAID;
}

/** Whether a tool is worth naming beside an item: its dot, its column, its field. Not until the api says there's more than one. */
export function useTellsToolsApart(): boolean {
  return tellsToolsApart(useToolsInUse());
}

/** "Sprint", or "Iteration" where every tool in use calls it that. */
export function useSprintHeading(): string {
  return sprintHeading(useToolsInUse());
}
