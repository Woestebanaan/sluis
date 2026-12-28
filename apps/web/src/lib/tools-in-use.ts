/**
 * The tools in use, as the api says them (GET /api/meta: `tools`), and what the app shows by
 * them (PLAN.md M40, part 2: "One tool alone"): no tool beside an item while one is in use, and
 * that tool's own word for a sprint. The words for labels are in lib/tags.ts.
 */
import { connectionTitleOf, sprintHeading, tellsToolsApart, whoseItem, type Meta, type Source, type WorkItem } from "@planner/core";
import { useCallback } from "react";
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

const NO_CONNECTIONS: Meta["connections"] = [];

/** An item's connection by its title, while its tool has more than one (PLAN.md M40): what tells two sites' SHOP-14 apart. */
export function useConnectionTitle(item: Pick<WorkItem, "id" | "source">): string | undefined {
  return connectionTitleOf(useMeta().data?.connections ?? NO_CONNECTIONS, item);
}

/** Whose an item is in a few words, for a tip or beside a title: "Jira", "Jira · Work", or "" while there's one tool with one connection. */
export function useWhoseItem(): (item: Pick<WorkItem, "id" | "source">) => string {
  const meta = useMeta().data;
  const tools = meta?.tools ?? NOT_SAID;
  const connections = meta?.connections ?? NO_CONNECTIONS;
  return useCallback((item) => whoseItem(tools, connections, item), [tools, connections]);
}

/** "Sprint", or "Iteration" where every tool in use calls it that. */
export function useSprintHeading(): string {
  return sprintHeading(useToolsInUse());
}
