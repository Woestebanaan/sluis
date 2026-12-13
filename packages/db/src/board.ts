/**
 * The board a page at a time (PLAN.md milestone 11; the query shapes and their timings at a
 * million items are in docs/notes/board-list-scale.md). Each item's card is stored with it
 * (board_id, board_column; migrations 0010 and 0011), so a cell is the union of a few index
 * ranges of work_items_card_idx, one per (board, native column) that lands in it, read in
 * card order and cut at a page.
 *
 * Drafts follow runQuery and buildBoard: drafted items are left out of the SQL and come back
 * from the overlay, first in their cell, after the cell's ghosts. A real card stays where the
 * tool has it; its ghost shows where a draft takes it.
 *
 * With `stacks`, items on no board come in too, in the first column of their status: a stand-in
 * board (NO_BOARD) whose native columns are the status categories, read from
 * work_items_loose_card_idx. And each cell page names the items above its cards, from the highest
 * that passes the filters down (ancestorsOf), with how many of the cell's cards are below each and
 * how many of its children there the filters hide, so the board can stack them before it has every card.
 *
 * Going to the selected item: revealOnBoard says which lane and column its card is in and how many
 * cards and lanes come before it, and a page can be as long as it takes to reach it (`size`).
 */
import {
  BOARD_CELL_LIMIT,
  BOARD_FIRST_LANES,
  BOARD_PAGE,
  boardPagesRequestSchema,
  boardRequestSchema,
  boardRevealRequestSchema,
  compareItems,
  compileQuery,
  draftEdgeChanges,
  draftedItemIds,
  ghostPlacements,
  isGroupId,
  isTempId,
  LANE_CELL_PAGE,
  LANE_PAGE,
  laneFor,
  matchesQuery,
  nativeColumnsFor,
  NO_BOARD,
  NO_BOARD_COLUMNS,
  overlayDrafts,
  PRIORITY_LABELS,
  resolveColumn,
  unifiedConfigFor,
  type Board,
  type BoardCardData,
  type BoardCell,
  type BoardGhostData,
  type BoardLaneData,
  type BoardLanePage,
  type BoardPages,
  type BoardParent,
  type BoardPagesRequest,
  type BoardRequest,
  type BoardReveal,
  type BoardRevealRequest,
  type CompiledQuery,
  type Draft,
  type GroupBy,
  type NativeBoard,
  type OverlaidPlacement,
  type Placement,
  type Source,
  type UnifiedBoardConfig,
  type WorkItem,
} from "@planner/core";
import { and, asc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { fromKey, isKey, ORDER, ORDER_TUPLE, type Key } from "./card-order";
import type { Db } from "./client";
import { decodeCursor, encodeCursor, StaleRequestError } from "./cursor";
import { rowToItem, withoutDescription } from "./mapping";
import { factsAmong, filtersOf, isFiltered, itemColumns, loadOpenDrafts, neighborhood, overlayContext, possibleDuplicateIds } from "./query";
import { rowsOf } from "./raw";
import { boards, people, placements, sprints, workItems as w } from "./schema";
import { readAllBoards } from "./apply-reads";

/** Thrown for a cursor or lane this api didn't make. The route answers 400. */
export class BoardCursorError extends StaleRequestError {}

// ---------------------------------------------------------------------------
// Cursors
// ---------------------------------------------------------------------------

/** A cell's next page: the last card's key, where it starts counting, the cell's total, and the (board, native column) ranges that hold its cards. */
const cellCursorSchema = z.object({ k: z.custom<Key>(isKey), o: z.number().int().min(0), t: z.number().int().min(0), p: z.array(z.tuple([z.string(), z.string()])).max(2_000) });
type CellCursor = z.infer<typeof cellCursorSchema>;
const laneCursorSchema = z.object({ k: z.tuple([z.number().int(), z.string(), z.string()]), o: z.number().int().min(0), t: z.number().int().min(0) });
type LaneCursor = z.infer<typeof laneCursorSchema>;

const encode = encodeCursor;

function decode<T>(schema: z.ZodType<T>, text: string): T {
  const cursor = decodeCursor(schema, text);
  if (cursor === null) throw new BoardCursorError("That link to more cards doesn't work any more. Load the board again.");
  return cursor;
}

// ---------------------------------------------------------------------------
// The view: filters and drafts
// ---------------------------------------------------------------------------

/** What drafts add to a board: their cards, ghosts and the items they put on no board. */
interface Drafted {
  /** Items drafts touch, left out of every query and added from here. */
  ids: string[];
  cards: BoardCardData[];
  ghosts: BoardGhostData[];
  /** Shown drafted items with no card and no ghost. */
  unplaced: number;
  /** Drafted items that pass the filters, as the drafts leave them. */
  shownIds: ReadonlySet<string>;
  /** Drafted items with a card that the filters hide, as the drafts leave them: they count as a stack's cards that don't match. */
  hidden: BoardCardData[];
  /** Each drafted card's ancestors in the tree, top first, under the parent a draft gives it. */
  paths: ReadonlyMap<string, readonly string[]>;
}

interface View {
  plan: CompiledQuery;
  groupBy: GroupBy;
  /** Anything beyond the default statuses. Without filters, counts read the indexes alone. */
  filtered: boolean;
  /** Live items that match, drafted items left out. */
  match: SQL;
  /** The filters alone, without the statuses' default and the drafted items; none without filters. */
  filter: SQL | undefined;
  drafted: Drafted;
  /** Stacks: items on no board come in, and cell pages name what's above their cards. */
  stacks: boolean;
}

const NO_DRAFTS: Drafted = { ids: [], cards: [], ghosts: [], unplaced: 0, shownIds: new Set(), hidden: [], paths: new Map() };


const cardRowColumns = { ...itemColumns, boardId: w.boardId, boardColumn: w.boardColumn, treeParent: w.treeParent, path: w.path };

/** Where an item's card is: on its board, or with stacks, on no board in the first column of its status. */
const placementOf = (row: { id: string; boardId: string | null; boardColumn: string | null; status: string }, loose = false): Placement | undefined =>
  row.boardId && row.boardColumn
    ? { itemId: row.id, boardId: row.boardId, column: row.boardColumn }
    : loose && !row.boardId && row.status !== "removed"
      ? { itemId: row.id, boardId: NO_BOARD, column: row.status }
      : undefined;

/** A (board, native column) range of a cell, as SQL: on no board, the items of one status. */
const partCond = (boardId: string, column: string): SQL =>
  boardId === NO_BOARD ? sql`(${w.boardId} is null and ${w.status} = ${column})` : sql`(${w.boardId} = ${boardId} and ${w.boardColumn} = ${column})`;

/** A condition on several ranges. */
const inParts = (parts: readonly (readonly [string, string])[]) => sql.join(parts.map(([boardId, column]) => partCond(boardId, column)), sql` or `);

/** The card's board and column in a GROUP BY, the stand-in board's included with stacks. */
const cardBoard = (view: View) => (view.stacks ? sql`coalesce(${w.boardId}, ${NO_BOARD})` : sql`${w.boardId}`);
const cardColumn = (view: View) => (view.stacks ? sql`coalesce(${w.boardColumn}, ${w.status}::text)` : sql`${w.boardColumn}`);
/** Items with a card: on a board, or with stacks any item. */
const hasCard = (view: View) => (view.stacks ? sql`true` : sql`${w.boardId} is not null`);

/** Stored, live items by id: the items above a page's cards, for its stacks. */
async function readParents(db: Db, ids: readonly string[]): Promise<Map<string, WorkItem>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ ...itemColumns, description: sql<string | null>`NULL` })
    .from(w)
    .leftJoin(people, eq(people.id, w.assigneeId))
    .leftJoin(sprints, eq(sprints.id, w.sprintId))
    .where(and(inArray(w.id, [...ids]), sql`${w.status} <> 'removed'`));
  return new Map(rows.map((row) => [row.id, rowToItem(row)]));
}

async function draftedOf(db: Db, plan: CompiledQuery, open: readonly Draft[], aroundIds: ReadonlySet<string> | undefined, loose: boolean): Promise<Drafted> {
  if (open.length === 0) return NO_DRAFTS;
  const ids = [...draftedItemIds(open)].filter((id) => !isTempId(id));
  const rows =
    ids.length === 0
      ? []
      : await db.select(cardRowColumns).from(w).leftJoin(people, eq(people.id, w.assigneeId)).leftJoin(sprints, eq(sprints.id, w.sprintId)).where(inArray(w.id, ids));
  const live = rows.filter((row) => row.status !== "removed");
  const liveItems = live.map(rowToItem);
  const overlay = overlayDrafts({ items: liveItems, relations: [] }, open, await overlayContext(db, { items: liveItems, drafts: open }));
  // What a drafted item's links and pairs say, when the filters ask: the item checked in memory doesn't hold them.
  const facts = await factsAmong(db, plan, ids);
  const shown = overlay.items.filter((item) => matchesQuery(item, plan, aroundIds, facts)).map(withoutDescription);
  const shownById = new Map(shown.map((item) => [item.id, item]));
  const stored = new Map(live.map((row) => [row.id, placementOf(row, loose)]));

  // Where move drafts take cards, and every placement of the drafted items: ghosts come from those.
  const itemPlacements =
    ids.length === 0
      ? []
      : (await db.select().from(placements).where(inArray(placements.itemId, ids))).map((row) => ({
          itemId: row.itemId,
          boardId: row.boardId,
          column: row.column,
          ...(row.doneHalf !== null ? { doneHalf: row.doneHalf } : {}),
        }));
  const moves = new Map<string, OverlaidPlacement>();
  for (const draft of open) {
    const { op } = draft;
    if (op.kind !== "move") continue;
    const current = itemPlacements.find((p) => p.itemId === op.itemId && p.boardId === op.boardId);
    moves.set(`${op.itemId}|${op.boardId}`, { ...current, itemId: op.itemId, boardId: op.boardId, column: op.column, draftId: draft.id });
  }
  // One ghost per item, on its card's board, as the board shows each card once. An item on no board has none.
  const cardBoards = new Map([...stored].flatMap(([id, placement]) => (placement && placement.boardId !== NO_BOARD ? [[id, placement.boardId] as const] : [])));
  const onBoards = loose ? shown.filter((item) => stored.get(item.id)?.boardId !== NO_BOARD) : shown;
  const ghostRows = ghostPlacements(onBoards, await readAllBoards(db), itemPlacements, [...moves.values()], cardBoards);

  const cards: BoardCardData[] = [];
  for (const item of shown) {
    const placement = stored.get(item.id);
    if (placement) cards.push({ item, placement });
  }
  const ghosts: BoardGhostData[] = ghostRows.flatMap((ghost) => {
    const item = shownById.get(ghost.itemId);
    if (!item) return [];
    const { draftId, ...placement } = ghost;
    return [{ item, placement: { itemId: placement.itemId, boardId: placement.boardId, column: placement.column }, draftId }];
  });
  // With stacks, a new item no board takes shows in the first column of its status.
  if (loose) {
    const ghosted = new Set(ghosts.map((ghost) => ghost.item.id));
    for (const item of shown) {
      if (!isTempId(item.id) || ghosted.has(item.id) || item.status === "removed") continue;
      const draft = open.find((d) => d.op.kind === "create" && d.op.tempId === item.id);
      if (draft) ghosts.push({ item, placement: { itemId: item.id, boardId: NO_BOARD, column: item.status }, draftId: draft.id });
    }
  }
  const placed = new Set([...cards.map((card) => card.item.id), ...ghosts.map((ghost) => ghost.item.id)]);
  const hidden = overlay.items.flatMap((item): BoardCardData[] => {
    const placement = stored.get(item.id);
    return placement && !shownById.has(item.id) && item.status !== "removed" ? [{ item: withoutDescription(item), placement }] : [];
  });
  // Each card's ancestors, under the parent a draft gives it: the stored path when the parent stays.
  const rowOf = new Map(live.map((row) => [row.id, row]));
  const moved = overlay.items.filter((item) => item.parentId && item.parentId !== rowOf.get(item.id)?.treeParent && !isTempId(item.parentId));
  const newParents = moved.length === 0 ? [] : await db.select({ id: w.id, path: w.path }).from(w).where(inArray(w.id, [...new Set(moved.map((item) => item.parentId!))]));
  const pathOfParent = new Map(newParents.map((row) => [row.id, row.path]));
  const paths = new Map(
    overlay.items.map((item) => {
      const row = rowOf.get(item.id);
      const parent = item.parentId;
      const path = !parent ? [] : row && parent === row.treeParent ? row.path : [...(pathOfParent.get(parent) ?? []), parent];
      return [item.id, path] as const;
    }),
  );
  return { ids, cards, ghosts, unplaced: shown.filter((item) => !placed.has(item.id)).length, shownIds: new Set(shownById.keys()), hidden, paths };
}

async function viewOf(db: Db, query: unknown, groupBy: GroupBy, stacks: boolean): Promise<View> {
  const plan = compileQuery(query as Parameters<typeof compileQuery>[0]);
  const open = plan.includeDrafts ? await loadOpenDrafts(db) : [];
  const aroundIds = plan.around ? await neighborhood(db, plan.around, draftEdgeChanges(open)) : undefined;
  const drafted = await draftedOf(db, plan, open, aroundIds, stacks);
  const filtered = isFiltered(plan);
  // Without filters, "todo, in progress or done" is "not removed", which the partial indexes answer alone.
  const filter = filtered ? filtersOf(plan, { around: aroundIds, drafted: draftedItemIds(open), duplicates: await possibleDuplicateIds(db, plan) }) : undefined;
  const match = and(sql`${w.status} <> 'removed'`, filter, drafted.ids.length > 0 ? notInArray(w.id, drafted.ids) : undefined)!;
  return { plan, groupBy, filtered, match, filter, drafted, stacks };
}

// ---------------------------------------------------------------------------
// Boards, columns and totals
// ---------------------------------------------------------------------------

/** In the order the cards' boards are chosen by: source, name, id. */
export async function readBoardsById(db: Db, ids: ReadonlySet<string>): Promise<NativeBoard[]> {
  if (ids.size === 0) return [];
  const rows = await db.select().from(boards).where(inArray(boards.id, [...ids])).orderBy(asc(boards.source), asc(boards.name), asc(boards.id));
  return rows.map((row) => ({
    id: row.id,
    system: row.source,
    name: row.name,
    columns: row.config.columns.map((column) => ({ name: column.name, category: column.category })),
    ...(row.config.url ? { url: row.config.url } : {}),
  }));
}

interface PairCount {
  boardId: string | null;
  column: string | null;
  n: number;
}

/** Cards per (board, native column), and how many items are on no board. With stacks those are cards too, per status on the stand-in board. */
async function countPairs(db: Db, view: View): Promise<{ pairs: PairCount[]; unplaced: number }> {
  if (view.stacks) {
    const [onBoards, loose] = await Promise.all([
      rowsOf<PairCount>(db, sql`select ${w.boardId} as "boardId", ${w.boardColumn} as "column", count(*)::int as n from ${w} where ${view.match} and ${w.boardId} is not null group by 1, 2`),
      // work_items_loose_card_idx, alone without filters.
      rowsOf<{ column: string; n: number }>(db, sql`select ${w.status}::text as "column", count(*)::int as n from ${w} where ${view.match} and ${w.boardId} is null group by 1`),
    ]);
    return { pairs: [...onBoards, ...loose.map((row) => ({ boardId: NO_BOARD, column: row.column, n: row.n }))], unplaced: 0 };
  }
  if (!view.filtered) {
    // Without filters both read a partial index alone (work_items_card_idx, work_items_unplaced_idx).
    const [pairs, [unplaced]] = await Promise.all([
      rowsOf<PairCount>(db, sql`select ${w.boardId} as "boardId", ${w.boardColumn} as "column", count(*)::int as n from ${w} where ${view.match} and ${w.boardId} is not null group by 1, 2`),
      rowsOf<{ n: number }>(db, sql`select count(*)::int as n from ${w} where ${view.match} and ${w.boardId} is null`),
    ]);
    return { pairs, unplaced: unplaced?.n ?? 0 };
  }
  const rows = await rowsOf<PairCount>(db, sql`select ${w.boardId} as "boardId", ${w.boardColumn} as "column", count(*)::int as n from ${w} where ${view.match} group by 1, 2`);
  return { pairs: rows.filter((row) => row.boardId !== null), unplaced: rows.find((row) => row.boardId === null)?.n ?? 0 };
}

/** The board ids a request named, or the first look's: boards with a card in view, and the ghosts' boards. */
const boardsInView = (pairs: readonly PairCount[], drafted: Drafted) =>
  new Set(
    [...pairs.flatMap((pair) => (pair.boardId ? [pair.boardId] : [])), ...drafted.cards.map((card) => card.placement.boardId), ...drafted.ghosts.map((ghost) => ghost.placement.boardId)].filter(
      (id) => id !== NO_BOARD,
    ),
  );

// ---------------------------------------------------------------------------
// Lanes
// ---------------------------------------------------------------------------

const LAST = Number.MAX_SAFE_INTEGER;

interface LaneInfo {
  key: string;
  label: string;
  order: number;
}

/** The SQL that picks a lane's cards, from the key laneFor gives it. */
function laneWhere(groupBy: GroupBy, key: string): SQL {
  const bad = () => new BoardCursorError(`There's no lane "${key}" when lanes are by ${groupBy}. Load the board again.`);
  const after = (prefix: string) => {
    if (!key.startsWith(prefix)) throw bad();
    return key.slice(prefix.length);
  };
  switch (groupBy) {
    case "none":
      if (key !== "all") throw bad();
      return sql`true`;
    case "assignee":
      return key === "assignee:none" ? sql`${w.assigneeId} is null` : eq(w.assigneeId, after("assignee:"));
    case "priority": {
      if (key === "priority:none") return sql`${w.priority} is null`;
      const priority = Number(after("priority:"));
      if (![1, 2, 3, 4].includes(priority)) throw bad();
      return eq(w.priority, priority as 1 | 2 | 3 | 4);
    }
  }
}

/** A drafted card's or ghost's lane, as buildBoard gave it. */
const laneOfCard = (card: BoardCardData, view: View) => laneFor(card.item, view.groupBy);

/** A (board, native column) range of a cell, and how many of the lane's cards it holds. */
type Part = readonly [boardId: string, column: string, n: number];

interface LaneCounts {
  count: number;
  counts: Record<string, number>;
  /** The ranges each column's cards come from, so a cell reads only those. Drafted cards aren't in them. */
  parts: Record<string, Part[]>;
}

const emptyCounts = (config: UnifiedBoardConfig): LaneCounts => ({
  count: 0,
  counts: Object.fromEntries(config.columns.map((column) => [column.id, 0])),
  parts: Object.fromEntries(config.columns.map((column) => [column.id, [] as Part[]])),
});

function addPair(target: LaneCounts, config: UnifiedBoardConfig, boardId: string, nativeColumn: string, n: number, fromDatabase = true) {
  const column = resolveColumn(config, boardId, nativeColumn);
  if (!column) return;
  target.count += n;
  target.counts[column.id] = (target.counts[column.id] ?? 0) + n;
  if (fromDatabase) (target.parts[column.id] ??= []).push([boardId, nativeColumn, n]);
}

/** Drafted cards add to their lane's counts; ghosts don't, as on the board before. Lanes only ghosts fill show, empty. */
function addDrafted(lanes: Map<string, LaneInfo & LaneCounts>, view: View, config: UnifiedBoardConfig, accept: (lane: LaneInfo) => boolean = () => true) {
  const ensure = (lane: LaneInfo) => {
    let found = lanes.get(lane.key);
    if (!found && accept(lane)) {
      found = { ...lane, ...emptyCounts(config) };
      lanes.set(lane.key, found);
    }
    return found;
  };
  for (const card of view.drafted.cards) {
    const lane = ensure(laneOfCard(card, view));
    if (lane) addPair(lane, config, card.placement.boardId, card.placement.column, 1, false);
  }
  for (const ghost of view.drafted.ghosts) ensure(laneOfCard(ghost, view));
}

const byLaneOrder = (a: LaneInfo, b: LaneInfo) => a.order - b.order || a.label.localeCompare(b.label);

const toLane = ({ key, label, count, counts }: LaneInfo & LaneCounts): BoardLaneData => ({ key, label, count, counts });

/** A page of lanes, and each lane's ranges per column for its cells. */
interface Lanes {
  page: BoardLanePage;
  parts: Map<string, Record<string, Part[]>>;
}

const lanesResult = (list: (LaneInfo & LaneCounts)[], page: Omit<BoardLanePage, "lanes">): Lanes => ({
  page: { ...page, lanes: list.map(toLane) },
  parts: new Map(list.map((lane) => [lane.key, lane.parts])),
});

/** Lanes few enough to count at once: none, or by priority. */
async function smallLanes(db: Db, view: View, config: UnifiedBoardConfig, pairs: readonly PairCount[]): Promise<Lanes> {
  const lanes = new Map<string, LaneInfo & LaneCounts>();
  // Only cards whose column maps make a lane: a lane of unmapped cards would have nothing to show.
  const add = (lane: LaneInfo, boardId: string, column: string, n: number) => {
    if (!resolveColumn(config, boardId, column)) return;
    let found = lanes.get(lane.key);
    if (!found) {
      found = { ...lane, ...emptyCounts(config) };
      lanes.set(lane.key, found);
    }
    addPair(found, config, boardId, column, n);
  };
  switch (view.groupBy) {
    case "none":
      for (const pair of pairs) if (pair.boardId && pair.column) add({ key: "all", label: "All cards", order: 0 }, pair.boardId, pair.column, pair.n);
      if (lanes.size === 0) lanes.set("all", { key: "all", label: "All cards", order: 0, ...emptyCounts(config) });
      break;
    case "priority": {
      const rows = await rowsOf<{ priority: 1 | 2 | 3 | 4 | null; boardId: string; column: string; n: number }>(
        db,
        sql`select ${w.priority} as priority, ${cardBoard(view)} as "boardId", ${cardColumn(view)} as "column", count(*)::int as n from ${w} where ${view.match} and ${hasCard(view)} group by 1, 2, 3`,
      );
      for (const row of rows) {
        const info = row.priority ? { key: `priority:${row.priority}`, label: PRIORITY_LABELS[row.priority], order: row.priority } : { key: "priority:none", label: "No priority", order: LAST };
        add(info, row.boardId, row.column, row.n);
      }
      break;
    }
    default:
      throw new Error(`Lanes by ${view.groupBy} come a page at a time.`);
  }
  addDrafted(lanes, view, config);
  const list = [...lanes.values()].sort(byLaneOrder);
  return lanesResult(list, { offset: 0, total: list.length, next: null });
}

/** The cards in a column: (board, native columns) that map to one, and with stacks items on no board whose status has one. */
function mappedCards(config: UnifiedBoardConfig, view: View): SQL {
  const clauses = config.boards.flatMap((board) => (board.columns.length > 0 ? [sql`(${w.boardId} = ${board.id} and ${inArray(w.boardColumn, board.columns.map((c) => c.name))})`] : []));
  const statuses = view.stacks ? NO_BOARD_COLUMNS.filter((category) => resolveColumn(config, NO_BOARD, category)) : [];
  if (statuses.length > 0) clauses.push(sql`(${w.boardId} is null and ${w.status} in (${sql.join(statuses.map((status) => sql`${status}`), sql`, `)}))`);
  return clauses.length > 0 ? sql`(${sql.join(clauses, sql` or `)})` : sql`false`;
}

/** What paged lanes are keyed and sorted by: the assignee, by name. pagedLanes and lanesBefore read the same order. */
const LANE_ORDER = {
  keyExpr: sql`${w.assigneeId}`,
  label: sql`coalesce(p.name, l.key)`,
  join: sql`left join ${people} p on p.id = l.key`,
};

/** Lanes by assignee: thousands, so a page at a time, in the order of their names (LANE_ORDER). */
async function pagedLanes(db: Db, view: View, config: UnifiedBoardConfig, after: LaneCursor | undefined, size = LANE_PAGE): Promise<Lanes> {
  const { keyExpr, label, join } = LANE_ORDER;
  const sortLabel = sql`lower(${label}) COLLATE "C"`;
  const position = sql`((l.key is null)::int, coalesce(${sortLabel}, ''), coalesce(l.key, '') COLLATE "C")`;
  const rows = await rowsOf<{ key: string | null; n: number; label: string | null; bucket: number; sort: string; total: number }>(
    db,
    sql`
      with lanes as materialized (
        select ${keyExpr} as key, count(*)::int as n from ${w}
        where ${view.match} and ${mappedCards(config, view)}
        group by 1)
      select l.key, l.n, ${label} as label, (l.key is null)::int as bucket, coalesce(${sortLabel}, '') as sort,
        ${after ? sql`0` : sql`(select count(*)::int from lanes)`} as total
      from lanes l ${join}
      ${after ? sql`where ${position} > (${after.k[0]}, ${after.k[1]}::text COLLATE "C", ${after.k[2]}::text COLLATE "C")` : sql``}
      order by ${position}
      limit ${size + 1}`,
  );
  const page = rows.slice(0, size);
  const more = rows.length > size;
  const keyOfRow = (key: string | null) => (key ? `assignee:${key}` : "assignee:none");
  const infoOf = (row: (typeof page)[number]): LaneInfo =>
    row.key ? { key: keyOfRow(row.key), label: row.label ?? row.key, order: 0 } : { key: "assignee:none", label: "Unassigned", order: LAST };

  // Each lane's counts per column, for this page's lanes.
  const keys = page.flatMap((row) => (row.key ? [row.key] : []));
  const hasNone = page.some((row) => !row.key);
  const laneCond = sql`(${keys.length > 0 ? inArray(w.assigneeId, keys) : sql`false`}${hasNone ? sql` or ${w.assigneeId} is null` : sql``})`;
  const counts =
    page.length === 0
      ? []
      : await rowsOf<{ key: string | null; boardId: string; column: string; n: number }>(
          db,
          sql`select ${keyExpr} as key, ${cardBoard(view)} as "boardId", ${cardColumn(view)} as "column", count(*)::int as n from ${w}
            where ${view.match} and ${hasCard(view)} and ${laneCond} group by 1, 2, 3`,
        );
  const lanes = new Map<string, LaneInfo & LaneCounts>();
  for (const row of page) lanes.set(keyOfRow(row.key), { ...infoOf(row), ...emptyCounts(config) });
  for (const row of counts) {
    const lane = lanes.get(keyOfRow(row.key));
    if (lane) addPair(lane, config, row.boardId, row.column, row.n);
  }

  // Lanes that only drafts fill go on the page whose range of names holds them.
  const positionOf = (lane: LaneInfo): [number, string, string] => {
    const none = lane.key.endsWith(":none");
    const raw = none ? "" : lane.key.slice(lane.key.indexOf(":") + 1);
    return [none ? 1 : 0, lane.label.toLowerCase(), none ? "" : raw];
  };
  const compare = (a: [number, string, string], b: [number, string, string]) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
  const last = page.at(-1);
  const end: [number, string, string] | undefined = more && last ? [last.bucket, last.sort, last.key ?? ""] : undefined;
  const start = after?.k;
  const drafts = new Map<string, LaneInfo & LaneCounts>();
  addDrafted(drafts, view, config);
  for (const [key, lane] of drafts) {
    const found = lanes.get(key);
    if (found) {
      found.count += lane.count;
      for (const [column, n] of Object.entries(lane.counts)) found.counts[column] = (found.counts[column] ?? 0) + n;
      continue;
    }
    const at = positionOf(lane);
    if ((!start || compare(at, start) > 0) && (!end || compare(at, end) <= 0)) lanes.set(key, lane);
  }
  const list = [...lanes.values()].sort((a, b) => compare(positionOf(a), positionOf(b)));
  // The first page counts every lane, those only drafts fill too; later pages carry that count.
  const total = after ? after.t : (page[0]?.total ?? 0) + [...drafts.keys()].filter((key) => !page.some((row) => keyOfRow(row.key) === key)).length;
  const offset = after?.o ?? 0;
  return lanesResult(list, {
    offset,
    total,
    next: more && last ? encode({ k: [last.bucket, last.sort, last.key ?? ""], o: offset + list.length, t: total } satisfies LaneCursor) : null,
  });
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

const cardColumns = { ...itemColumns, description: sql<string | null>`NULL`, boardId: w.boardId, boardColumn: w.boardColumn, path: w.path };

/** A page's cards, in the order asked, with each one's ancestors in the tree for the stacks. */
async function readCards(db: Db, ids: readonly string[], loose: boolean): Promise<{ cards: BoardCardData[]; paths: Map<string, readonly string[]> }> {
  if (ids.length === 0) return { cards: [], paths: new Map() };
  const rows = await db.select(cardColumns).from(w).leftJoin(people, eq(people.id, w.assigneeId)).leftJoin(sprints, eq(sprints.id, w.sprintId)).where(inArray(w.id, [...ids]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const cards = ids.flatMap((id) => {
    const row = byId.get(id);
    const placement = row ? placementOf(row, loose) : undefined;
    return row && placement ? [{ item: rowToItem(row), placement }] : [];
  });
  return { cards, paths: new Map(rows.map((row) => [row.id, row.path])) };
}

interface CellArgs {
  lane: string;
  column: string;
  after?: CellCursor | undefined;
  /** The cell's ranges with their counts, when the lane's counts are known already. */
  parts?: readonly Part[] | undefined;
  /** Cards to read, when it's more than a page: up to the selected item's card. */
  size?: number | undefined;
}

/** How many of a lane's cards each (board, native column) of a column holds. */
async function countParts(db: Db, view: View, config: UnifiedBoardConfig, laneCond: SQL, columnId: string): Promise<Part[]> {
  const candidates = columnParts(config, view, columnId);
  if (candidates.length === 0) return [];
  const rows = await rowsOf<{ boardId: string; column: string; n: number }>(
    db,
    sql`select ${cardBoard(view)} as "boardId", ${cardColumn(view)} as "column", count(*)::int as n from ${w}
      where ${view.match} and ${laneCond} and (${inParts(candidates)}) group by 1, 2`,
  );
  return rows.map((row) => [row.boardId, row.column, row.n] as const);
}

/** Every (board, native column) range that lands in a column, the stand-in board's with stacks. */
const columnParts = (config: UnifiedBoardConfig, view: View, columnId: string): (readonly [string, string])[] => [
  ...config.boards.flatMap((board) => nativeColumnsFor(config, board.id, columnId).map((column) => [board.id, column] as const)),
  ...(view.stacks ? nativeColumnsFor(config, NO_BOARD, columnId).map((column) => [NO_BOARD, column] as const) : []),
];

/** One page of a cell: its ghosts and drafted cards first, then a page of the tool's order. */
async function readCell(db: Db, view: View, config: UnifiedBoardConfig, args: CellArgs): Promise<BoardCell> {
  if (!config.columns.some((column) => column.id === args.column)) throw new BoardCursorError(`There's no column "${args.column}" on this board. Load the board again.`);
  const laneCond = laneWhere(view.groupBy, args.lane);
  const first = !args.after;
  const inCell = (card: BoardCardData) => laneOfCard(card, view).key === args.lane && resolveColumn(config, card.placement.boardId, card.placement.column)?.id === args.column;
  const drafted = first ? view.drafted.cards.filter(inCell).sort((a, b) => compareItems(a.item, b.item)) : [];
  const ghosts = first ? view.drafted.ghosts.filter(inCell).sort((a, b) => compareItems(a.item, b.item)) : [];
  const size = args.size ?? (view.groupBy === "none" || !first ? BOARD_PAGE : LANE_CELL_PAGE);
  const offset = args.after?.o ?? 0;

  // Only the ranges that hold the lane's cards: a lane of one project would otherwise walk every other board's range to its end.
  let parts: [string, string][];
  let total: number;
  if (args.after) {
    parts = args.after.p;
    total = args.after.t;
  } else {
    const counted = args.parts ?? (await countParts(db, view, config, laneCond, args.column));
    parts = counted.filter(([, , n]) => n > 0).map(([boardId, column]): [string, string] => [boardId, column]);
    total = counted.reduce((sum, [, , n]) => sum + n, 0) + view.drafted.cards.filter(inCell).length;
  }

  // Each (board, native column) is one range of work_items_card_idx (of work_items_loose_card_idx on no board); the union is cut in card order.
  const room = Math.max(0, Math.min(size, BOARD_CELL_LIMIT - offset - drafted.length));
  const branches = parts.map(
    ([boardId, column]) => sql`(select ${w.id} as id, ${ORDER[0]} as k0, ${ORDER[1]} as k1, ${ORDER[2]} as k2, ${ORDER[3]} as k3, ${ORDER[4]} as k4
      from ${w} where ${partCond(boardId, column)} and ${view.match} and ${laneCond}
      ${args.after ? sql`and ${fromKey(args.after.k)}` : sql``}
      order by ${ORDER_TUPLE} limit ${room + 1})`,
  );
  const rows =
    branches.length === 0 || room === 0
      ? []
      : await rowsOf<{ id: string; k0: boolean; k1: string; k2: number; k3: string; k4: string }>(
          db,
          sql`select id, k0, k1, k2, k3, k4 from (${sql.join(branches, sql` union all `)}) c order by k0, k1, k2, k3, k4 limit ${room + 1}`,
        );
  const pageRows = rows.slice(0, room);
  const read = await readCards(db, pageRows.map((row) => row.id), view.stacks);
  const cards = [...drafted, ...read.cards];
  const paths = new Map([...read.paths, ...view.drafted.paths]);
  // The cards the filters hide can be in a range without a match: every range of the column counts for them.
  const parents = view.stacks
    ? await ancestorsOf(db, view, config, laneCond, { matching: parts, all: columnParts(config, view, args.column) }, cards, paths, view.drafted.cards.filter(inCell), view.drafted.hidden.filter(inCell))
    : [];
  const loaded = offset + cards.length;
  const lastRow = pageRows.at(-1);
  const more = rows.length > room;
  const capped = loaded >= BOARD_CELL_LIMIT && total > BOARD_CELL_LIMIT;
  const next =
    more && lastRow && !capped ? encode({ k: [lastRow.k0, lastRow.k1, lastRow.k2, lastRow.k3, lastRow.k4] satisfies Key, o: loaded, t: total, p: parts } satisfies CellCursor) : null;
  return { lane: args.lane, column: args.column, ghosts, cards, offset, total, next, start: null, capped, parents };
}

/** Descendants of `x.id` in the tree, under the name work_items so the view's conditions apply: one lookup in the path index each, as the graph counts. */
const below = sql`(SELECT * FROM work_items WHERE work_items.path @> ARRAY[x.id]::text[] OFFSET 0) AS work_items`;

/**
 * The items above a page's cards that the board stacks them under, and the page's cards that
 * have cards of their own below them in the cell. A card goes under its highest ancestor that
 * passes the filters (its top), with every level between: those that don't pass show dimmed, as
 * on the graph. Each named item says whether it passes, how many of the cell's cards that pass are
 * below it (on every page, the drafted ones too), and how many of its children in the cell the
 * filters hide with nothing below them that shows ("Show 3 that don't match"), and which
 * column its own card is in, so the board can say where it is.
 */
async function ancestorsOf(
  db: Db,
  view: View,
  config: UnifiedBoardConfig,
  laneCond: SQL,
  parts: { matching: readonly (readonly [string, string])[]; all: readonly (readonly [string, string])[] },
  cards: readonly BoardCardData[],
  paths: ReadonlyMap<string, readonly string[]>,
  draftedInCell: readonly BoardCardData[],
  hiddenInCell: readonly BoardCardData[],
): Promise<BoardParent[]> {
  const chainOf = (id: string) => (paths.get(id) ?? []).filter((above) => !isGroupId(above));
  const chains = cards.map((card) => chainOf(card.item.id));
  const above = [...new Set(chains.flat())];
  const drafted = new Set(view.drafted.ids);
  const stored = above.filter((id) => !drafted.has(id));
  const [live, matching, places] = await Promise.all([
    readParents(db, above),
    !view.filter || stored.length === 0 ? Promise.resolve(undefined) : rowsOf<{ id: string }>(db, sql`select ${w.id} as id from ${w} where ${inArray(w.id, stored)} and ${view.match}`),
    above.length === 0
      ? Promise.resolve([])
      : db.select({ id: w.id, boardId: w.boardId, boardColumn: w.boardColumn, status: w.status }).from(w).where(inArray(w.id, above)),
  ]);
  const passes = matching ? new Set(matching.map((row) => row.id)) : undefined;
  const matches = (id: string) => live.has(id) && (drafted.has(id) ? view.drafted.shownIds.has(id) : !passes || passes.has(id));

  // From each card's top down to its parent.
  const shown = new Set<string>();
  for (const chain of chains) {
    const top = chain.findIndex(matches);
    if (top >= 0) for (const id of chain.slice(top)) shown.add(id);
  }
  // The page's cards too, when something below them is in the cell: a card with children is a stack.
  const counted = [...new Set([...shown, ...cards.map((card) => card.item.id)])].filter((id) => !isTempId(id));
  if (counted.length === 0) return [];
  const ids = sql`ARRAY[${sql.join(
    counted.map((id) => sql`${id}`),
    sql`, `,
  )}]::text[]`;

  const [countRows, candidates] = await Promise.all([
    parts.matching.length === 0
      ? Promise.resolve([])
      : rowsOf<{ id: string; n: number }>(
          db,
          sql`SELECT x.id, (SELECT count(*)::int FROM ${below} WHERE ${view.match} AND ${laneCond} AND (${inParts(parts.matching)})) AS n FROM unnest(${ids}) AS x(id)`,
        ),
    // Children in the cell that the filters hide: "Show 3 that don't match", unless something below them shows.
    !view.filter || parts.all.length === 0
      ? Promise.resolve([])
      : rowsOf<{ id: string; parent: string }>(
          db,
          sql`select ${w.id} as id, ${w.treeParent} as parent from ${w}
            where ${inArray(w.treeParent, counted)} and ${w.status} <> 'removed' and (${view.filter}) is not true
              ${view.drafted.ids.length > 0 ? sql`and ${notInArray(w.id, view.drafted.ids)}` : sql``}
              and ${laneCond} and (${inParts(parts.all)})`,
        ),
  ]);
  const showing =
    candidates.length === 0 || parts.matching.length === 0
      ? new Set<string>()
      : new Set(
          (
            await rowsOf<{ id: string }>(
              db,
              sql`SELECT x.id FROM unnest(ARRAY[${sql.join(
                candidates.map((row) => sql`${row.id}`),
                sql`, `,
              )}]::text[]) AS x(id) WHERE EXISTS (SELECT 1 FROM ${below} WHERE ${view.match} AND ${laneCond} AND (${inParts(parts.matching)}))`,
            )
          ).map((row) => row.id),
        );

  const counts = new Map(countRows.map((row) => [row.id, row.n]));
  for (const card of draftedInCell) for (const id of chainOf(card.item.id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const hidden = new Map<string, number>();
  for (const row of candidates) if (!showing.has(row.id)) hidden.set(row.parent, (hidden.get(row.parent) ?? 0) + 1);
  for (const card of hiddenInCell) {
    const parent = card.item.parentId;
    if (parent) hidden.set(parent, (hidden.get(parent) ?? 0) + 1);
  }

  // Where each one's own card is: on its board, or on no board by its status, as the stored item has it.
  const columnOf = new Map(
    places.flatMap((row) => {
      const column = resolveColumn(config, row.boardId ?? NO_BOARD, row.boardColumn ?? row.status);
      return column ? [[row.id, column.id] as const] : [];
    }),
  );
  const onPage = new Map(cards.map((card) => [card.item.id, card]));
  return counted.flatMap((id): BoardParent[] => {
    const count = counts.get(id) ?? 0;
    const hides = hidden.get(id) ?? 0;
    const item = live.get(id);
    if (shown.has(id) && item) {
      const column = matches(id) ? (onPage.get(id)?.placement ? resolveColumn(config, onPage.get(id)!.placement.boardId, onPage.get(id)!.placement.column)?.id : columnOf.get(id)) : undefined;
      return [{ item, matches: matches(id), count, hidden: hides, ...(column ? { column } : {}) }];
    }
    // A card on the page heads a stack only when something below it is in the cell.
    const card = onPage.get(id);
    if (!card || (count === 0 && hides === 0)) return [];
    const column = resolveColumn(config, card.placement.boardId, card.placement.column)?.id;
    return [{ item: withoutDescription(card.item), matches: true, count, hidden: hides, ...(column ? { column } : {}) }];
  });
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const PAGED: readonly GroupBy[] = ["assignee"];

async function lanesOf(db: Db, view: View, config: UnifiedBoardConfig, pairs: readonly PairCount[] | undefined, after?: LaneCursor, size?: number): Promise<Lanes> {
  if (PAGED.includes(view.groupBy)) return pagedLanes(db, view, config, after, size);
  return smallLanes(db, view, config, pairs ?? (await countPairs(db, view)).pairs);
}

/** POST /api/board: the boards in view, their totals, the first lanes and their cells' first pages. Throws a ZodError when the request isn't valid. */
export async function readBoard(db: Db, input: BoardRequest): Promise<Board> {
  const request = boardRequestSchema.parse(input);
  const view = await viewOf(db, request.query, request.groupBy, request.stacks);
  const { pairs, unplaced } = await countPairs(db, view);
  const boardList = await readBoardsById(db, boardsInView(pairs, view.drafted));
  const config = unifiedConfigFor(boardList, { statusColumns: request.statusColumns });

  const totals: Record<string, number> = Object.fromEntries(config.columns.map((column) => [column.id, 0]));
  const unmappedPairs: PairCount[] = [];
  // With stacks, items on no board whose status no column holds are left off, as items on no board were.
  let unshown = unplaced;
  for (const pair of pairs) {
    const column = pair.boardId && pair.column ? resolveColumn(config, pair.boardId, pair.column) : undefined;
    if (column) totals[column.id] = (totals[column.id] ?? 0) + pair.n;
    else if (pair.boardId === NO_BOARD) unshown += pair.n;
    else unmappedPairs.push(pair);
  }
  for (const card of view.drafted.cards) {
    const column = resolveColumn(config, card.placement.boardId, card.placement.column);
    if (column) totals[column.id] = (totals[column.id] ?? 0) + 1;
  }
  const unmappedCount = unmappedPairs.reduce((sum, pair) => sum + pair.n, 0);
  const examples =
    unmappedPairs.length === 0
      ? []
      : await rowsOf<{ id: string; source: Source; externalId: string; column: string }>(
          db,
          sql`select ${w.id} as id, ${w.source} as source, ${w.externalId} as "externalId", ${w.boardColumn} as "column" from ${w}
            where ${view.match} and (${sql.join(
              unmappedPairs.map((pair) => sql`(${w.boardId} = ${pair.boardId} and ${w.boardColumn} = ${pair.column})`),
              sql` or `,
            )}) order by ${ORDER_TUPLE} limit 10`,
        );

  const { page: lanes, parts } = await lanesOf(db, view, config, pairs);
  const cells = await Promise.all(
    lanes.lanes.slice(0, BOARD_FIRST_LANES).flatMap((lane) => config.columns.map((column) => readCell(db, view, config, { lane: lane.key, column: column.id, parts: parts.get(lane.key)?.[column.id] ?? [] }))),
  );
  return {
    boards: boardList,
    totals,
    unplaced: unshown + view.drafted.unplaced,
    unmapped: {
      count: unmappedCount,
      examples: examples.map((row) => ({ id: row.id, label: row.source === "azure-devops" ? `#${row.externalId}` : row.externalId, column: row.column })),
    },
    lanes,
    cells,
  };
}

/** POST /api/board/pages: more cells and lanes of a board the first look described. Throws a ZodError or a BoardCursorError for a bad request. */
export async function readBoardPages(db: Db, input: BoardPagesRequest): Promise<BoardPages> {
  const request = boardPagesRequestSchema.parse(input);
  const [view, boards] = await Promise.all([viewOf(db, request.query, request.groupBy, request.stacks), readBoardsById(db, new Set(request.boards))]);
  const config = unifiedConfigFor(boards, { statusColumns: request.statusColumns });
  const cells: BoardCell[] = [];
  const lanes: BoardLanePage[] = [];
  await Promise.all(
    request.pages.map(async (page) => {
      if (page.kind === "cell") {
        const after = page.after ? decode(cellCursorSchema, page.after) : undefined;
        const cell = await readCell(db, view, config, { lane: page.lane, column: page.column, after, size: page.size });
        cells.push({ ...cell, start: page.after ?? null });
      } else {
        lanes.push((await lanesOf(db, view, config, undefined, decode(laneCursorSchema, page.after), page.size)).page);
      }
    }),
  );
  // In the order asked, since they ran side by side.
  const order = new Map(request.pages.map((page, index) => [page.kind === "cell" ? `cell|${page.lane}|${page.column}|${page.after ?? ""}` : `lanes|${page.after}`, index]));
  cells.sort((a, b) => (order.get(`cell|${a.lane}|${a.column}|${a.start ?? ""}`) ?? 0) - (order.get(`cell|${b.lane}|${b.column}|${b.start ?? ""}`) ?? 0));
  return { cells, lanes };
}

// ---------------------------------------------------------------------------
// Going to the selected item
// ---------------------------------------------------------------------------

/** The lane key laneWhere reads, for a card the database holds. */
function laneKeyOfRow(groupBy: GroupBy, row: { assigneeId: string | null; priority: number | null }): string {
  switch (groupBy) {
    case "none":
      return "all";
    case "assignee":
      return row.assigneeId ? `assignee:${row.assigneeId}` : "assignee:none";
    case "priority":
      return row.priority ? `priority:${row.priority}` : "priority:none";
  }
}

/** How many lanes come before `key`, in pagedLanes' order. Lanes only drafts fill aren't counted. */
async function lanesBefore(db: Db, view: View, config: UnifiedBoardConfig, key: string): Promise<number> {
  const { keyExpr, label, join } = LANE_ORDER;
  const target = key.endsWith(":none") ? null : key.slice(key.indexOf(":") + 1);
  const [row] = await rowsOf<{ before: number }>(
    db,
    sql`
      with lanes as materialized (
        select ${keyExpr} as key from ${w} where ${view.match} and ${mappedCards(config, view)} group by 1),
      placed as (
        select l.key, (l.key is null)::int as b, coalesce(lower(${label}) COLLATE "C", '') as s, coalesce(l.key, '') COLLATE "C" as k from lanes l ${join}),
      mine as (select b, s, k from placed where key is not distinct from ${target})
      select count(*)::int as before from placed, mine where (placed.b, placed.s COLLATE "C", placed.k COLLATE "C") < (mine.b, mine.s COLLATE "C", mine.k COLLATE "C")`,
  );
  return row?.before ?? 0;
}

/**
 * POST /api/board/reveal: where the selected item's card is on a board the first look described,
 * so the board can load up to it and go there; or why the board doesn't show it.
 */
export async function revealOnBoard(db: Db, input: BoardRevealRequest): Promise<BoardReveal> {
  const request = boardRevealRequestSchema.parse(input);
  const [view, boards] = await Promise.all([viewOf(db, request.query, request.groupBy, request.stacks), readBoardsById(db, new Set(request.boards))]);
  const config = unifiedConfigFor(boards, { statusColumns: request.statusColumns });
  const { itemId } = request;
  const missing = (reason: string): BoardReveal => ({ found: false, reason });
  const onNoBoard = `It isn't on any board, so the board doesn't show it.${view.stacks ? "" : " Stack under parents brings in items on no board."}`;
  const filtered = "The filters leave it out of this view. The list view, or the graph, shows it with other filters.";
  const tooFar = `It's past the first ${BOARD_CELL_LIMIT.toLocaleString("en")} cards of its column, as far as the board loads. Filter to bring it closer.`;
  const laneIndexOf = (key: string) => (PAGED.includes(view.groupBy) ? lanesBefore(db, view, config, key) : Promise.resolve(0));

  // A card a draft waits on, or a draft's ghost: first in its cell, in the cell's first page.
  const draftedCard = view.drafted.cards.find((card) => card.item.id === itemId);
  const ghost = view.drafted.ghosts.find((card) => card.item.id === itemId);
  const fromDrafts = draftedCard ?? ghost;
  if (fromDrafts) {
    const column = resolveColumn(config, fromDrafts.placement.boardId, fromDrafts.placement.column);
    if (!column) return missing("Its column isn't on this board.");
    const lane = laneOfCard(fromDrafts, view).key;
    const inCell = (card: BoardCardData) => laneOfCard(card, view).key === lane && resolveColumn(config, card.placement.boardId, card.placement.column)?.id === column.id;
    const index = draftedCard ? view.drafted.cards.filter(inCell).sort((a, b) => compareItems(a.item, b.item)).findIndex((card) => card.item.id === itemId) : 0;
    return { found: true, lane, column: column.id, laneIndex: await laneIndexOf(lane), index };
  }
  if (view.drafted.hidden.some((card) => card.item.id === itemId)) return missing(filtered);
  if (view.drafted.ids.includes(itemId)) return missing(onNoBoard);

  const [row] = await db
    .select({ id: w.id, status: w.status, assigneeId: w.assigneeId, priority: w.priority, boardId: w.boardId, boardColumn: w.boardColumn })
    .from(w)
    .where(and(eq(w.id, itemId), view.match));
  if (!row) {
    if (isTempId(itemId)) return missing("It's a draft item that isn't on this board.");
    const [stored] = await db.select({ status: w.status }).from(w).where(eq(w.id, itemId));
    return missing(!stored || stored.status === "removed" ? "It isn't in Jira or Azure DevOps any more, as of the last sync." : filtered);
  }
  const placement = placementOf(row, view.stacks);
  if (!placement) return missing(onNoBoard);
  const column = resolveColumn(config, placement.boardId, placement.column);
  if (!column) {
    return missing(
      placement.boardId === NO_BOARD
        ? "Its status has no column here."
        : boards.some((board) => board.id === placement.boardId)
          ? `Its column, ${placement.column}, isn't on the board any more. The next sync should sort this out.`
          : "Its board isn't one of the boards in view. Load the board again.",
    );
  }
  const lane = laneKeyOfRow(view.groupBy, row);
  const laneCond = laneWhere(view.groupBy, lane);
  const parts = columnParts(config, view, column.id);
  const [counted] = await rowsOf<{ before: number }>(
    db,
    sql`select count(*)::int as before from ${w}
      where (${inParts(parts)}) and ${view.match} and ${laneCond}
      and (${ORDER_TUPLE}) < (select ${ORDER_TUPLE} from ${w} where ${w.id} = ${itemId})`,
  );
  const draftedBefore = view.drafted.cards.filter((card) => laneOfCard(card, view).key === lane && resolveColumn(config, card.placement.boardId, card.placement.column)?.id === column.id).length;
  const index = draftedBefore + (counted?.before ?? 0);
  if (index >= BOARD_CELL_LIMIT) return missing(tooFar);
  return { found: true, lane, column: column.id, laneIndex: await laneIndexOf(lane), index };
}
