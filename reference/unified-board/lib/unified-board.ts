/**
 * Unified Kanban model for Jira and Azure DevOps.
 *
 * Columns and lanes differ per tool, so neither is stored here. Each adapter
 * reports where a card sits on its own board (a Placement). This module maps
 * those native positions onto one shared set of columns and lanes, and maps a
 * move on the shared board back to a native column that the adapter can write.
 */

// ---------------------------------------------------------------------------
// Work items
// ---------------------------------------------------------------------------

export type Source = "jira" | "azure-devops";
export type Kind = "epic" | "feature" | "story" | "task" | "bug";
export type StatusCategory = "todo" | "in_progress" | "done";
export type Priority = 1 | 2 | 3 | 4;

export interface WorkItem {
  /** Your own id: "jira:SHOP-14" or "ado:1207". */
  id: string;
  kind: Kind;
  title: string;
  status: StatusCategory | "removed";
  parentId?: string;
  assignee?: { id: string; name: string; avatarUrl?: string };
  priority?: Priority;
  sprint?: string;
  /** Opaque. Only comparable between items from the same source. */
  rank?: string;
  source: {
    system: Source;
    project: string;
    /** "SHOP-14" or "1207". */
    externalId: string;
    url: string;
    /** Original type name: "Story", "User Story", "Bug". */
    type: string;
    /** Original state or status: "In Review", "Active". */
    state: string;
  };
}

// ---------------------------------------------------------------------------
// Native boards and placements (read models, rebuilt from each tool)
// ---------------------------------------------------------------------------

/** Where an item sits on one native board. Computed by the adapter, never stored. */
export interface Placement {
  itemId: string;
  boardId: string;
  /** Native column. Jira: derived from status. Azure DevOps: the board's column field. */
  column: string;
  /** Native lane, when the board has lanes. */
  lane?: string;
}

export interface NativeBoard {
  id: string;
  system: Source;
  name: string;
  /** Columns in board order, each with the status category its states belong to. */
  columns: { name: string; category: StatusCategory }[];
  lanes: string[];
}

// ---------------------------------------------------------------------------
// Unified board configuration
// ---------------------------------------------------------------------------

export interface UnifiedColumn {
  id: string;
  title: string;
  category: StatusCategory;
  wipLimit?: number;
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
  /** Native lane to unified lane, keyed with mapKey(boardId, lane). Unmapped lanes go to defaultLane. */
  laneMap: Record<string, string>;
  /** Unified lanes in display order. */
  lanes: string[];
  defaultLane: string;
}

export const mapKey = (boardId: string, name: string) => `${boardId}::${name}`;

export const SOURCE_LABELS: Record<Source, string> = {
  jira: "Jira",
  "azure-devops": "Azure DevOps",
};

export const KIND_LABELS: Record<Kind, string> = {
  epic: "Epic",
  feature: "Feature",
  story: "Story",
  task: "Task",
  bug: "Bug",
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  1: "Critical",
  2: "High",
  3: "Medium",
  4: "Low",
};

/** "SHOP-14" for Jira, "#1207" for Azure DevOps. */
export function displayId(item: WorkItem): string {
  return item.source.system === "azure-devops"
    ? `#${item.source.externalId}`
    : item.source.externalId;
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
  const board = config.boards.find((b) => b.id === boardId);
  if (!board) return [];
  return board.columns
    .filter((c) => resolveColumn(config, boardId, c.name)?.id === columnId)
    .map((c) => c.name);
}

/** The native lanes that feed a unified lane, so the UI can show where a lane comes from. */
export function nativeLanesFor(
  config: UnifiedBoardConfig,
  lane: string,
): { board: NativeBoard; lane: string }[] {
  return config.boards.flatMap((board) =>
    board.lanes
      .filter((native) => (config.laneMap[mapKey(board.id, native)] ?? config.defaultLane) === lane)
      .map((native) => ({ board, lane: native })),
  );
}

// ---------------------------------------------------------------------------
// Building the board view
// ---------------------------------------------------------------------------

export type GroupBy = "none" | "lane" | "source" | "project" | "assignee" | "parent" | "priority";

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  none: "No lanes",
  lane: "Mapped lanes",
  source: "Tool",
  project: "Project",
  assignee: "Assignee",
  parent: "Parent",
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

export interface BoardLane {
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

function laneFor(
  item: WorkItem,
  placement: Placement,
  groupBy: GroupBy,
  config: UnifiedBoardConfig,
  itemsById: Map<string, WorkItem>,
): { key: string; label: string; order: number } {
  switch (groupBy) {
    case "none":
      return { key: "all", label: "All cards", order: 0 };
    case "lane": {
      const mapped = placement.lane ? config.laneMap[mapKey(placement.boardId, placement.lane)] : undefined;
      const label = mapped ?? config.defaultLane;
      const index = config.lanes.indexOf(label);
      return { key: `lane:${label}`, label, order: index === -1 ? config.lanes.length : index };
    }
    case "source": {
      const index = config.boards.findIndex((b) => b.system === item.source.system);
      return { key: `source:${item.source.system}`, label: SOURCE_LABELS[item.source.system], order: index };
    }
    case "project":
      return {
        key: `project:${item.source.system}:${item.source.project}`,
        label: `${item.source.project} (${SOURCE_LABELS[item.source.system]})`,
        order: 0,
      };
    case "assignee":
      return item.assignee
        ? { key: `assignee:${item.assignee.id}`, label: item.assignee.name, order: 0 }
        : { key: "assignee:none", label: "Unassigned", order: LAST };
    case "parent": {
      const parent = item.parentId ? itemsById.get(item.parentId) : undefined;
      return parent
        ? { key: `parent:${parent.id}`, label: `${displayId(parent)} ${parent.title}`, order: 0 }
        : { key: "parent:none", label: "No parent", order: LAST };
    }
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

/** Priority first, then the tool's own rank within one tool, then title. */
function compareCards(a: BoardCard, b: BoardCard): number {
  const pa = a.item.priority ?? 5;
  const pb = b.item.priority ?? 5;
  if (pa !== pb) return pa - pb;
  if (a.item.source.system === b.item.source.system && a.item.rank && b.item.rank) {
    const byRank = compareRank(a.item.rank, b.item.rank);
    if (byRank !== 0) return byRank;
  }
  return a.item.title.localeCompare(b.item.title);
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
    const board = config.boards[boardIndex.get(placement.boardId)!];
    const column = resolveColumn(config, board.id, placement.column);
    if (!column) {
      unmapped.push({ item, placement });
      continue;
    }
    totals[column.id] += 1;

    if (filter.sources && !filter.sources.includes(item.source.system)) continue;
    if (query && !`${displayId(item)} ${item.title}`.toLowerCase().includes(query)) continue;

    const lane = laneFor(item, placement, filter.groupBy, config, itemsById);
    let bucket = lanes.get(lane.key);
    if (!bucket) {
      bucket = {
        ...lane,
        cells: Object.fromEntries(config.columns.map((c) => [c.id, [] as BoardCard[]])),
        count: 0,
      };
      lanes.set(lane.key, bucket);
    }
    bucket.cells[column.id].push({ item, placement, board, columnId: column.id, laneKey: lane.key });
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

export interface MovePlan {
  itemId: string;
  system: Source;
  boardId: string;
  /** Native column before the move. Used to put the card back when the write fails. */
  fromColumn: string;
  /** Native column to write. The first native column that maps to the target. */
  toColumn: string;
  /** Unified column id the card was dropped in. */
  columnId: string;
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
      reason: `${card.board.name} has no column that maps to ${target.title}. Add a column on that board or an entry in columnMap.`,
    };
  }

  return {
    kind: "ok",
    plan: {
      itemId: card.item.id,
      system: card.item.source.system,
      boardId: card.board.id,
      fromColumn: card.placement.column,
      toColumn,
      columnId,
    },
  };
}

/** Returns placements with one card moved to a native column. Use for optimistic updates and rollbacks. */
export function applyMove(placements: Placement[], itemId: string, boardId: string, column: string): Placement[] {
  return placements.map((p) => (p.itemId === itemId && p.boardId === boardId ? { ...p, column } : p));
}

/**
 * Performs the native write for one tool. Throw an Error with a readable
 * message when the tool refuses the move; the card then snaps back.
 *
 * Jira: GET /rest/api/3/issue/{key}/transitions, pick a transition whose
 * target status is mapped to plan.toColumn in the board configuration, then
 * POST it. If there is none, throw (the workflow doesn't allow the move).
 *
 * Azure DevOps: read the board's columnField and the state mapped to
 * plan.toColumn (GET .../{team}/_apis/work/boards/{board}), then PATCH the
 * work item with that column field and System.State in one JSON Patch request.
 */
export interface BoardAdapter {
  system: Source;
  moveCard(plan: MovePlan): Promise<void>;
}

/** Routes each move to the adapter for its tool. Run this on your server, where the tokens live. */
export function createMoveHandler(adapters: BoardAdapter[]): (plan: MovePlan) => Promise<void> {
  return async (plan) => {
    const adapter = adapters.find((a) => a.system === plan.system);
    if (!adapter) throw new Error(`No adapter is registered for ${SOURCE_LABELS[plan.system]}.`);
    await adapter.moveCard(plan);
  };
}
