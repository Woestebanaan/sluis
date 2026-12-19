/**
 * Where a card sits on a native board (PLAN.md section 12, placements.rebuild).
 *
 * Jira stores no column on the issue: the column follows from its status and the
 * board's configuration. Azure DevOps stores the column and done flag on the
 * work item itself, in fields whose names differ per board; but its board shows
 * only the types its columns map states for (one backlog level), and an item of
 * another type can still carry a column, for example a User Story turned into a
 * Task. So such an item isn't on the board, as in Azure DevOps. A GitHub Project's
 * columns are its Status field's options, and an item carries the option it has:
 * github/map.ts keeps each field's value by the field's id, under `values`.
 */
import type { BoardSnapshot, Placement } from "@planner/core";

/** What to read from each item's raw response, and how to turn that into a placement. */
export interface PlacementPlan {
  /** Limit to these projects. */
  projects: readonly string[];
  /** JSON paths into `raw`, by name. */
  paths: Record<string, readonly string[]>;
  /** Null when the item isn't on this board. */
  toPlacement(itemId: string, values: Record<string, string | null>): Placement | null;
}

export function placementPlan(board: BoardSnapshot): PlacementPlan {
  const { config } = board;
  switch (config.tool) {
    case "jira": {
      const columnOfStatus = new Map(config.columns.flatMap((column) => column.statusIds.map((id) => [id, column.name] as const)));
      return {
        projects: config.projects,
        paths: { status: ["fields", "status", "id"] },
        toPlacement(itemId, values) {
          const column = values.status ? columnOfStatus.get(values.status) : undefined;
          return column ? { itemId, boardId: board.id, column } : null;
        },
      };
    }
    case "github": {
      const columnOfOption = new Map(config.columns.map((column) => [column.optionId, column.name] as const));
      return {
        projects: [config.project],
        paths: { option: ["values", config.field.id, "id"] },
        toPlacement(itemId, values) {
          // An item without a Status, or with an option added after the board was read, is on no column.
          const column = values.option ? columnOfOption.get(values.option) : undefined;
          return column ? { itemId, boardId: board.id, column } : null;
        },
      };
    }
    case "azure-devops":
      return adoPlacementPlan(board.id, config);
  }
}

function adoPlacementPlan(boardId: string, config: Extract<BoardSnapshot["config"], { tool: "azure-devops" }>): PlacementPlan {
  const { fields } = config;
  const splitColumns = new Set(config.columns.filter((column) => column.isSplit).map((column) => column.name));
  // The types the board shows. A board read without them takes every type, as before they were read.
  const types = new Set(config.columns.flatMap((column) => Object.keys(column.stateMappings)));
  return {
    projects: [config.project],
    paths: {
      column: ["fields", fields.column],
      ...(fields.done ? { done: ["fields", fields.done] } : {}),
      ...(types.size > 0 ? { type: ["fields", "System.WorkItemType"] } : {}),
    },
    toPlacement(itemId, values) {
      // An item that has never been on this board has no value in its column field.
      const column = values.column;
      if (!column) return null;
      // One whose type the board doesn't show isn't on it, whatever its column field says.
      if (types.size > 0 && (!values.type || !types.has(values.type))) return null;
      return {
        itemId,
        boardId,
        column,
        ...(splitColumns.has(column) ? { doneHalf: values.done === "true" } : {}),
      };
    },
  };
}

/** The value at a path of JSON keys, as text, the way Postgres's ->> gives it. */
function valueAt(raw: unknown, path: readonly string[]): string | null {
  let value: unknown = raw;
  for (const key of path) {
    if (value === null || typeof value !== "object") return null;
    value = (value as Record<string, unknown>)[key];
  }
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/**
 * Where one item sits on each of these boards, from its raw response. The same rules
 * as placements.rebuild, for one item at once: the api uses it right after a change, so
 * the card is in its new place without waiting for the worker.
 */
export function placementsForItem(boards: readonly BoardSnapshot[], item: { workItem: { id: string; source: { system: string; project: string } }; raw: unknown }): Placement[] {
  return boards.flatMap((board) => {
    if (board.source !== item.workItem.source.system) return [];
    const plan = placementPlan(board);
    if (!plan.projects.includes(item.workItem.source.project)) return [];
    const values = Object.fromEntries(Object.entries(plan.paths).map(([key, path]) => [key, valueAt(item.raw, path)]));
    return plan.toPlacement(item.workItem.id, values) ?? [];
  });
}
