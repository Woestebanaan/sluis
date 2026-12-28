/**
 * Unified Kanban model for Jira and Azure DevOps.
 *
 * Columns differ per tool, so they aren't stored here. Each adapter reports where
 * a card sits on its own board (a Placement). This module maps those native columns
 * onto one shared set, and maps a move on the shared board back to a native column
 * that the adapter can write. The tools' swimlanes aren't read: the board's lanes
 * group cards by tool, project, assignee, parent or priority instead.
 */

import { z } from "zod";
import { externalIdOf, idParts } from "./ids";
import { SOURCE_SLOT, sourceSchema, statusCategorySchema, type GroupBy, type Kind, type Priority, type Source, type StatusCategory, type ItemStatus, type WorkItem } from "./schemas";
import { byTool, TOOLS } from "./tools";
import { listWords } from "./words";

// ---------------------------------------------------------------------------
// Native boards and placements (read models, rebuilt from each tool)
// ---------------------------------------------------------------------------

/** Where an item sits on one native board. Computed by the worker's placements.rebuild job. */
export const placementSchema = z.object({
  itemId: z.string(),
  boardId: z.string(),
  /** Native column. Jira: derived from status. Azure DevOps: the board's column field. */
  column: z.string(),
});
export type Placement = z.infer<typeof placementSchema>;

export const nativeBoardSchema = z.object({
  id: z.string(),
  system: sourceSchema,
  name: z.string(),
  /** Columns in board order, each with the status category its states belong to. */
  columns: z.array(z.object({ name: z.string(), category: statusCategorySchema })),
  /** The board in its tool, when the sync knows it: the board's toolbar links its name there. */
  url: z.string().optional(),
});
export type NativeBoard = z.infer<typeof nativeBoardSchema>;

// ---------------------------------------------------------------------------
// Unified board configuration
// ---------------------------------------------------------------------------

export interface UnifiedColumn {
  id: string;
  title: string;
  category: StatusCategory;
}

export interface UnifiedBoardConfig {
  columns: UnifiedColumn[];
  /** Native boards to include. When an item sits on several, the first one listed wins. */
  boards: NativeBoard[];
  /**
   * Native column to unified column id, keyed with mapKey(boardId, column).
   * Unmapped native columns go to the first unified column with the same category.
   */
  columnMap: Record<string, string>;
}

const mapKey = (boardId: string, name: string) => `${boardId}::${name}`;

/**
 * Where an item that's on no board sits when the board's stacks bring those in (section 15,
 * "Views"): a stand-in board whose native columns are the status categories. Such an item goes to
 * the first column of its status's category, and moving it changes its state.
 */
export const NO_BOARD = "no-board";
export const NO_BOARD_COLUMNS = ["todo", "in_progress", "done"] as const;

/** Used when several boards share the view, since their own columns don't line up. */
const CATEGORY_COLUMNS: UnifiedColumn[] = [
  { id: "todo", title: "To do", category: "todo" },
  { id: "in_progress", title: "In progress", category: "in_progress" },
  { id: "done", title: "Done", category: "done" },
];

/**
 * The board layout for the boards in view. One board keeps its own columns, so it
 * looks like it does in the tool, unless `statusColumns` asks for the three. Several
 * boards share To do, In progress and Done, by each column's status category.
 */
export function unifiedConfigFor(boards: readonly NativeBoard[], options: { statusColumns?: boolean | undefined } = {}): UnifiedBoardConfig {
  const only = boards.length === 1 && !options.statusColumns ? boards[0] : undefined;
  const columnMap: Record<string, string> = {};
  if (only) for (const column of only.columns) columnMap[mapKey(only.id, column.name)] = column.name;

  return {
    columns: only ? only.columns.map((c) => ({ id: c.name, title: c.name, category: c.category })) : CATEGORY_COLUMNS,
    boards: [...boards],
    columnMap,
  };
}

/** What each tool is called. The tables below are each tool's own description, by the tool's name (tools/, PLAN.md M40). */
export const SOURCE_LABELS: Record<Source, string> = byTool((tool) => tool.label);

export const KIND_LABELS: Record<Kind, string> = {
  epic: "Epic",
  feature: "Feature",
  story: "Story",
  task: "Task",
  bug: "Bug",
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  removed: "Removed",
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  1: "Critical",
  2: "High",
  3: "Medium",
  4: "Low",
};

/** What each tool calls where an item stands, and the sprint it's in. */
export const STATE_WORD: Record<Source, string> = byTool((tool) => tool.words.state);
export const SPRINT_WORD: Record<Source, string> = byTool((tool) => tool.words.sprint);
/** What each tool calls a link to a web address, as its own link type. GitHub has none: an issue's links are to other issues. */
export const WEB_LINK_TYPE: Record<Source, string | null> = byTool((tool) => tool.links.toAddress);

/** "SHOP-14" for Jira, "#1207" for Azure DevOps, "owner/repo#12" for GitHub. */
export function displayId(item: Pick<WorkItem, "source">): string {
  return TOOLS[item.source.system].id.shown(item.source.externalId);
}

/** The same from an item's id alone ("jira:work/SHOP-14", "ado:azureDevOps/1207", "gh:owner/repo#12"): without its connection, as its tool writes it. Anything else, such as an address or a draft's new item, as it is. */
export function displayIdOf(itemId: string): string {
  const parts = idParts(itemId);
  return parts ? TOOLS[parts.tool].id.shown(parts.own) : itemId;
}

/** The connection in a sprint group's key: the one said, else the one under the tool's own name, and none where the tool's ids are no connection's. */
const groupConnection = (system: Source, connection: string | undefined): string | undefined => (TOOLS[system].id.ofConnection ? (connection ?? SOURCE_SLOT[system]) : undefined);
/** A sprint group's key: its tool, its connection where the tool's sprints are one's, and its project where they're one project's. */
const groupKey = (...parts: (string | undefined)[]): string => parts.filter((part) => part !== undefined).join(":");

/**
 * Whose a sprint is, as a key and a name: all of a Jira site's projects share its sprints, and
 * an Azure DevOps iteration is one project's, which its id starts with. sprintGroupKeyOf gives
 * an item's. A GitHub iteration is one Project's too; none is read yet (PLAN.md M34, after the
 * first version), and its id will start with its Project as Azure DevOps' does.
 *
 * Two connections of a tool are two sites with sprints of their own (PLAN.md M40), so the key
 * says the connection. With `connections`, the ones there are, the name says what the sprint's
 * connection is called while its tool has more than one.
 */
export function sprintGroup(sprint: { id: string; source: Source }, connections: readonly { name: string; tool: Source; title: string }[] = []): { key: string; label: string } {
  const connection = groupConnection(sprint.source, idParts(sprint.id)?.connection);
  const ofTool = connections.filter((one) => one.tool === sprint.source);
  const title = ofTool.length > 1 ? ofTool.find((one) => one.name === connection)?.title : undefined;
  switch (sprint.source) {
    case "jira":
      return { key: groupKey("jira", connection), label: title ?? SOURCE_LABELS.jira };
    case "azure-devops":
    case "github": {
      const project = externalIdOf(sprint.id).split("\\")[0] ?? "";
      const name = project || SOURCE_LABELS[sprint.source];
      return { key: groupKey(sprint.source, connection, project), label: title === undefined ? name : `${name} · ${title}` };
    }
  }
}

/** The sprints' group an item's project is in: sprintGroup's key. */
export function sprintGroupKeyOf(source: Pick<WorkItem["source"], "system" | "project" | "connection">): string {
  const connection = groupConnection(source.system, source.connection);
  switch (source.system) {
    case "jira":
      return groupKey("jira", connection);
    case "azure-devops":
    case "github":
      return groupKey(source.system, connection, source.project);
  }
}

/**
 * Whether a sprint can hold a project's items. Jira's sprints are its site's, and an Azure
 * DevOps iteration belongs to one project, which its id starts with.
 */
export function sprintIsFor(sprint: { id: string; source: Source }, system: Source, project: string): boolean {
  if (sprint.source !== system) return false;
  switch (system) {
    case "jira":
      return true;
    case "azure-devops":
    case "github":
      return externalIdOf(sprint.id).startsWith(`${project}\\`);
  }
}

// ---------------------------------------------------------------------------
// Mapping native positions to the unified board
// ---------------------------------------------------------------------------

/** The unified column a native column lands in, or undefined when it can't be mapped. */
export function resolveColumn(
  config: UnifiedBoardConfig,
  boardId: string,
  nativeColumn: string,
): UnifiedColumn | undefined {
  if (boardId === NO_BOARD) return config.columns.find((c) => c.category === nativeColumn);
  const mapped = config.columnMap[mapKey(boardId, nativeColumn)];
  if (mapped !== undefined) return config.columns.find((c) => c.id === mapped);

  const board = config.boards.find((b) => b.id === boardId);
  const category = board?.columns.find((c) => c.name === nativeColumn)?.category;
  return category ? config.columns.find((c) => c.category === category) : undefined;
}

/** Native columns on one board that land in a unified column, in board order. */
export function nativeColumnsFor(
  config: UnifiedBoardConfig,
  boardId: string,
  columnId: string,
): string[] {
  if (boardId === NO_BOARD) return NO_BOARD_COLUMNS.filter((category) => resolveColumn(config, NO_BOARD, category)?.id === columnId);
  const board = config.boards.find((b) => b.id === boardId);
  if (!board) return [];
  return board.columns
    .filter((c) => resolveColumn(config, boardId, c.name)?.id === columnId)
    .map((c) => c.name);
}

// ---------------------------------------------------------------------------
// Building the board view
// ---------------------------------------------------------------------------

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  none: "No lanes",
  assignee: "Assignee",
  priority: "Priority",
};

export interface BoardCard {
  item: WorkItem;
  placement: Placement;
  board: NativeBoard;
  /** Unified column id. */
  columnId: string;
  laneKey: string;
}

interface BoardLane {
  key: string;
  label: string;
  order: number;
  /** Cards per unified column id. */
  cells: Record<string, BoardCard[]>;
  count: number;
}

export interface BoardView {
  columns: UnifiedColumn[];
  lanes: BoardLane[];
  /** Cards per unified column across all tools, ignoring filters. Use for WIP limits. */
  totals: Record<string, number>;
  /** Cards whose native column has no mapping. They are left off the board. */
  unmapped: { item: WorkItem; placement: Placement }[];
}

export interface BoardFilter {
  groupBy: GroupBy;
  sources?: Source[];
  query?: string;
}

const LAST = Number.MAX_SAFE_INTEGER;

/**
 * The lane a card sits in for one way of grouping. The api pages the board
 * (packages/db/src/board.ts) and places drafted cards and ghosts with this.
 */
export function laneFor(item: WorkItem, groupBy: GroupBy): { key: string; label: string; order: number } {
  switch (groupBy) {
    case "none":
      return { key: "all", label: "All cards", order: 0 };
    case "assignee":
      return item.assignee
        ? { key: `assignee:${item.assignee.id}`, label: item.assignee.name, order: 0 }
        : { key: "assignee:none", label: "Unassigned", order: LAST };
    case "priority":
      return item.priority
        ? { key: `priority:${item.priority}`, label: PRIORITY_LABELS[item.priority], order: item.priority }
        : { key: "priority:none", label: "No priority", order: LAST };
  }
}

/** Azure DevOps ranks are numbers, Jira's are LexoRank strings. Compare within one source only. */
function compareRank(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order the tools come in wherever they're shown side by side: Jira's first. */
export const SOURCE_ORDER: Record<Source, number> = byTool((tool) => tool.order);

const TOOLS_IN_ORDER = [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]).map((tool) => SOURCE_LABELS[tool]);
/** The tools in a sentence that's about every one: "Jira, Azure DevOps and GitHub". */
export const ALL_TOOLS = listWords(TOOLS_IN_ORDER, "and");
/** The tools in a sentence that's about whichever: "Jira, Azure DevOps or GitHub". */
export const ANY_TOOL = listWords(TOOLS_IN_ORDER, "or");

/**
 * Each tool's items together, in the tool's own order, which is its rank. Ranks from
 * two tools can't be compared, so Jira's items come first. Items without a rank
 * follow, by priority, then title.
 */
export function compareItems(a: WorkItem, b: WorkItem): number {
  const bySystem = SOURCE_ORDER[a.source.system] - SOURCE_ORDER[b.source.system];
  if (bySystem !== 0) return bySystem;
  if (a.rank && b.rank) {
    const byRank = compareRank(a.rank, b.rank);
    if (byRank !== 0) return byRank;
  } else if (a.rank || b.rank) {
    return a.rank ? -1 : 1;
  }
  const byPriority = (a.priority ?? 5) - (b.priority ?? 5);
  if (byPriority !== 0) return byPriority;
  return a.title.localeCompare(b.title);
}

/** Cards in a cell follow compareItems: that's the order a drag within a column changes. */
function compareCards(a: BoardCard, b: BoardCard): number {
  return compareItems(a.item, b.item);
}

export function buildBoard(
  items: WorkItem[],
  placements: Placement[],
  config: UnifiedBoardConfig,
  filter: BoardFilter,
): BoardView {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const boardIndex = new Map(config.boards.map((b, i) => [b.id, i]));

  // One card per item: when an item sits on several boards, the first board listed wins.
  const chosen = new Map<string, Placement>();
  for (const placement of placements) {
    const index = boardIndex.get(placement.boardId);
    if (index === undefined || !itemsById.has(placement.itemId)) continue;
    const current = chosen.get(placement.itemId);
    if (!current || index < boardIndex.get(current.boardId)!) chosen.set(placement.itemId, placement);
  }

  const query = filter.query?.trim().toLowerCase() ?? "";
  const totals: Record<string, number> = Object.fromEntries(config.columns.map((c) => [c.id, 0]));
  const lanes = new Map<string, BoardLane>();
  const unmapped: BoardView["unmapped"] = [];

  for (const [itemId, placement] of chosen) {
    const item = itemsById.get(itemId)!;
    const board = config.boards[boardIndex.get(placement.boardId)!]!;
    const column = resolveColumn(config, board.id, placement.column);
    if (!column) {
      unmapped.push({ item, placement });
      continue;
    }
    totals[column.id] = (totals[column.id] ?? 0) + 1;

    if (filter.sources && !filter.sources.includes(item.source.system)) continue;
    if (query && !`${displayId(item)} ${item.title}`.toLowerCase().includes(query)) continue;

    const lane = laneFor(item, filter.groupBy);
    let bucket = lanes.get(lane.key);
    if (!bucket) {
      bucket = {
        ...lane,
        cells: Object.fromEntries(config.columns.map((c) => [c.id, [] as BoardCard[]])),
        count: 0,
      };
      lanes.set(lane.key, bucket);
    }
    bucket.cells[column.id]!.push({ item, placement, board, columnId: column.id, laneKey: lane.key });
    bucket.count += 1;
  }

  const sorted = [...lanes.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  for (const lane of sorted) {
    for (const cards of Object.values(lane.cells)) cards.sort(compareCards);
  }

  return { columns: config.columns, lanes: sorted, totals, unmapped };
}

// ---------------------------------------------------------------------------
// Moving cards
// ---------------------------------------------------------------------------

interface MovePlan {
  boardId: string;
  /** Native column to write. The first native column that maps to the target. */
  toColumn: string;
}

export type MoveResult =
  | { kind: "noop" }
  | { kind: "blocked"; reason: string }
  | { kind: "ok"; plan: MovePlan };

/** Translates a drop on the unified board into a native column on the card's own board. */
export function planMove(card: BoardCard, columnId: string, config: UnifiedBoardConfig): MoveResult {
  if (card.columnId === columnId) return { kind: "noop" };

  const target = config.columns.find((c) => c.id === columnId);
  if (!target) return { kind: "blocked", reason: `There is no column with id "${columnId}".` };

  const [toColumn] = nativeColumnsFor(config, card.board.id, columnId);
  if (!toColumn) {
    return {
      kind: "blocked",
      reason: `${card.board.name} has no column that counts as ${target.title}, so this card can't go there. Add such a column to that board in ${SOURCE_LABELS[card.item.source.system]}.`,
    };
  }

  return {
    kind: "ok",
    plan: { boardId: card.board.id, toColumn },
  };
}
