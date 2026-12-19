/**
 * The graph a level at a time (PLAN.md milestone 9; the query shapes and their timings at a
 * million items are in docs/notes/graph-scale.md). The tree itself is stored with each item
 * (tree_parent, path, top_id, done_above; migration 0009), so a level is one index range in
 * the tree's order, and a filtered level is the matches grouped by the card they sit under.
 * The links between the cards on the canvas come separately (readTreeLinks), for its dashed lines.
 *
 * Shapes to keep: matches go into a MATERIALIZED CTE first and are joined to work_items by
 * primary key afterwards. Letting Postgres plan "matches OR a match below" or a join of the
 * matches to the order index picked plans hundreds of times slower.
 *
 * Exceptions (the query's `also`, PLAN.md M21) are matches like any other, so their parents show
 * too. A card says whether it passes the filters itself or shows as an exception, and the level
 * under a card whose children are all exceptions is read as a level without filters.
 */
import {
  compileQuery,
  draftEdgeChanges,
  draftedItemIds,
  isGroupId,
  isTempId,
  matchesQuery,
  type ItemFacts,
  overlayDrafts,
  parseGroupId,
  SOURCE_ORDER,
  sourceSchema,
  treeGroup,
  treeLevelRequestSchema,
  treeLevelsRequestSchema,
  treeLinksRequestSchema,
  treeRevealRequestSchema,
  treeSearchRequestSchema,
  TREE_GROUP_IDS,
  TREE_PAGE,
  TREE_SEARCH_LIMIT,
  type CompiledQuery,
  type Draft,
  type OverlaidItem,
  type OverlaidRelation,
  type Source,
  type TreeCard,
  type TreeLevel,
  type TreeLevelRequest,
  type TreeLevelsRequest,
  type TreeLink,
  type TreeLinks,
  type TreeLinksRequest,
  type TreeReveal,
  type TreeRevealRequest,
  type TreeSearch,
  type TreeSearchRequest,
} from "@planner/core";
import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./client";
import { decodeCursor, encodeCursor, StaleRequestError } from "./cursor";
import { beforeKey, fromKey, isKey, keyOf, ORDER, ORDER_TUPLE, type Key } from "./card-order";
import { toolOrder } from "./tool-order";
import { rowToItem } from "./mapping";
import { factsAmong, filtersOf, isFiltered, idMatch, itemColumns, loadOpenDrafts, loadRelationsBetween, neighborhood, overlayContext, ownFiltersOf, plannedFilter, possibleDuplicateIds, textQuery, titleMatch } from "./query";
import { rowsOf } from "./raw";
import { people, sprints, workItems as w } from "./schema";

// ---------------------------------------------------------------------------
// The tree's order and its cursor
// ---------------------------------------------------------------------------

/**
 * The order after the level's own column, for a level read straight from the index: Postgres
 * only walks the index in order when every column before the order is fixed, and it doesn't
 * count "tree_parent IS NULL" (the top level) as fixed.
 */
const LEVEL_ORDER = [sql`${w.treeParent}`, ...ORDER];

/** The `next` of a page: the last card's place, where the next page starts counting, and the level's total. */
interface Cursor {
  /** The last item card's key. Absent when the page ended on groups only. */
  k?: Key;
  o: number;
  t: number;
  /** From the key on, not after it: a page that starts at an item, as when opening the graph there. */
  i?: true;
}

/** Thrown for a cursor this api didn't make. The route answers 400. */
export class TreeCursorError extends StaleRequestError {}

const cursorSchema: z.ZodType<Cursor> = z.object({ k: z.custom<Key>(isKey).optional(), o: z.number().int(), t: z.number().int(), i: z.literal(true).optional() });

function readCursor(text: string): Cursor {
  const cursor = decodeCursor(cursorSchema, text);
  if (cursor) return cursor;
  throw new TreeCursorError("That link to more cards doesn't work any more. Open the level again from its parent.");
}

// ---------------------------------------------------------------------------
// The view: filters and "Hide done"
// ---------------------------------------------------------------------------

interface View {
  plan: CompiledQuery;
  aroundIds?: ReadonlySet<string> | undefined;
  hideDone: boolean;
  /** Anything beyond the default statuses. Without filters a level is a plain index range. */
  filtered: boolean;
  /** What shows: the items that pass the filters or are exceptions, and with "Hide done" nothing done at or above them. Live items only. */
  match: SQL;
  /** With exceptions: whether an item passes the filters itself, to tell it from an exception. Absent without exceptions, when every match does. */
  passes?: SQL;
  /** The open drafts, read once for the request and only when something asks. */
  open: () => Promise<readonly Draft[]>;
  /** Each item card says when the planned work below it starts and ends (the Planning view). */
  spans: boolean;
}

/** A request's filters as SQL over the tree. The Planning view's critical path reads its items with the same (plan.ts). */
export async function viewOf(db: Db, query: unknown, hideDone: boolean, spans = false): Promise<View> {
  const plan = compileQuery(query as Parameters<typeof compileQuery>[0]);
  let loaded: Promise<readonly Draft[]> | undefined;
  const open = () => (loaded ??= loadOpenDrafts(db));
  // With "Show drafts", links a draft adds or removes count, as on the board and in the list.
  const aroundIds = plan.around ? await neighborhood(db, plan.around, plan.includeDrafts ? draftEdgeChanges(await open()) : undefined) : undefined;
  const draftedIds = plan.usesDrafted ? draftedItemIds(await open()) : undefined;
  const ids = { around: aroundIds, drafted: draftedIds, duplicates: await possibleDuplicateIds(db, plan) };
  const filtered = isFiltered(plan);
  const match = and(
    sql`${w.status} <> 'removed'`,
    sql`${w.topId} IS NOT NULL`,
    filtersOf(plan, ids),
    hideDone ? sql`${w.status} <> 'done' AND NOT ${w.doneAbove}` : undefined,
  )!;
  const passes = filtered && plan.also ? (ownFiltersOf(plan, ids) ?? sql`true`) : undefined;
  return { plan, aroundIds, hideDone, filtered, match, ...(passes ? { passes } : {}), open, spans };
}

/**
 * With filters: whether every child of `parent` shows as an exception (`also.childrenOf`), so its
 * level is the one without filters: an index range, however many children it has.
 */
const showsAllUnder = (view: View, parent: string | null): boolean => view.filtered && parent !== null && view.plan.also?.childrenOf.includes(parent) === true;

/** A level without filters: the live cards under `parent` (null: the top level), not done with "Hide done". */
const plainLevelOf = (view: View, parent: string | null) =>
  and(sql`${w.status} <> 'removed'`, parent === null ? isNull(w.treeParent) : eq(w.treeParent, parent), view.hideDone ? sql`${w.status} <> 'done'` : undefined)!;

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** Items as cards show them: without descriptions, with the key for the next page. */
const selectCards = (db: Db) =>
  db
    .select({ ...itemColumns, description: sql<string | null>`NULL`, rankKey: w.rankKey })
    .from(w)
    .leftJoin(people, eq(people.id, w.assigneeId))
    .leftJoin(sprints, eq(sprints.id, w.sprintId));

type CardRow = Awaited<ReturnType<ReturnType<typeof selectCards>["where"]>>[number];

interface ChildCounts {
  total: number;
  done: number;
}

/** Each card's live children, and how many are done. One index range per card. */
async function childCounts(db: Db, ids: readonly string[]): Promise<Map<string, ChildCounts>> {
  if (ids.length === 0) return new Map();
  const rows = await rowsOf<{ id: string; total: number; done: number }>(
    db,
    sql`SELECT ${w.treeParent} AS id, count(*)::int AS total, (count(*) FILTER (WHERE ${w.status} = 'done'))::int AS done
        FROM ${w} WHERE ${w.treeParent} IN (${idList(ids)}) AND ${w.status} <> 'removed' GROUP BY ${w.treeParent}`,
  );
  return new Map(rows.map((row) => [row.id, { total: Number(row.total), done: Number(row.done) }]));
}

/**
 * With filters: for each card, how many of its children match or have a match below them.
 * One lookup in the path index per card. The OFFSET 0 keeps Postgres from also reading the
 * filters' own indexes for every card, or from scanning every match once per card instead.
 */
async function matchingChildCounts(db: Db, view: View, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const values = sql.join(
    ids.map((id) => sql`(${id})`),
    sql`, `,
  );
  const rows = await rowsOf<{ id: string; n: number }>(
    db,
    sql`SELECT x.id, (
          SELECT count(DISTINCT coalesce(${w.path}[array_position(${w.path}, x.id) + 1], ${w.id}))::int
          FROM (SELECT * FROM work_items WHERE work_items.path @> ARRAY[x.id]::text[] OFFSET 0) AS work_items
          WHERE ${view.match}) AS n
        FROM (VALUES ${values}) AS x(id)`,
  );
  return new Map(rows.map((row) => [row.id, Number(row.n)]));
}

/**
 * For the Planning view's brackets: the earliest start and latest end of the planned items below
 * each card that show in this view. An item without dates counts by its sprint's, as planSpan has
 * it. One lookup in the path index per card, shaped as matchingChildCounts is.
 */
async function spansBelow(db: Db, view: View, ids: readonly string[]): Promise<Map<string, { start: string; end: string }>> {
  if (ids.length === 0) return new Map();
  const values = sql.join(
    ids.map((id) => sql`(${id})`),
    sql`, `,
  );
  const sprintDay = (column: "start" | "end") =>
    sql`(SELECT (sp.${sql.identifier(column)} AT TIME ZONE 'UTC')::date FROM sprints sp WHERE sp.id = ${w.sprintId} AND sp."start" IS NOT NULL AND sp."end" IS NOT NULL)`;
  const rows = await rowsOf<{ id: string; lo: string | null; hi: string | null }>(
    db,
    sql`SELECT x.id, s.lo, s.hi
        FROM (VALUES ${values}) AS x(id)
        CROSS JOIN LATERAL (
          SELECT to_char(min(coalesce(${w.startDate}, ${w.endDate}, ${sprintDay("start")})), 'YYYY-MM-DD') AS lo,
                 to_char(max(coalesce(${w.endDate}, ${w.startDate}, ${sprintDay("end")})), 'YYYY-MM-DD') AS hi
          FROM (SELECT * FROM work_items WHERE work_items.path @> ARRAY[x.id]::text[] OFFSET 0) AS work_items
          WHERE ${view.match} AND ${plannedFilter()}) AS s`,
  );
  return new Map(rows.flatMap((row) => (row.lo && row.hi ? [[row.id, { start: row.lo, end: row.hi }] as const] : [])));
}

const countsOf = (view: View, counts: ChildCounts | undefined, matching: number | undefined) => {
  const total = counts?.total ?? 0;
  const done = counts?.done ?? 0;
  const childTotal = view.hideDone ? total - done : total;
  return { childCount: view.filtered ? (matching ?? 0) : childTotal, childTotal, rollup: total > 0 ? { done, total } : null };
};

/** Why a card shows, with filters: it passes them, it's an exception (`shows` without `passes`), or neither: something below it shows. */
interface Shown {
  shows: boolean;
  passes: boolean;
}

/** For a level read without filters though the view has them (showsAllUnder): each card shows, and passes the filters or not. */
async function shownAsExceptions(db: Db, view: View, ids: readonly string[]): Promise<Map<string, Shown>> {
  const passing = ids.length === 0 || !view.passes ? [] : await db.select({ id: w.id }).from(w).where(and(inArray(w.id, [...ids]), view.passes));
  const passes = new Set(passing.map((row) => row.id));
  return new Map(ids.map((id) => [id, { shows: true, passes: passes.has(id) }]));
}

/** Item cards for these rows, in their order. `shown`: with filters, why each shows. */
async function itemCards(db: Db, view: View, rows: readonly CardRow[], shown?: ReadonlyMap<string, Shown>): Promise<TreeCard[]> {
  const ids = rows.map((row) => row.id);
  const [counts, filteredCounts] = await Promise.all([childCounts(db, ids), view.filtered ? matchingChildCounts(db, view, ids) : Promise.resolve(undefined)]);
  // Only cards with something under them can have a bracket.
  const below = view.spans ? await spansBelow(db, view, ids.filter((id) => (counts.get(id)?.total ?? 0) > 0)) : undefined;
  return rows.map((row) => {
    const span = below?.get(row.id);
    const why = shown?.get(row.id);
    return {
      kind: "item" as const,
      item: rowToItem(row),
      matches: view.filtered ? (why?.passes ?? false) : true,
      ...(view.filtered && why?.shows && !why.passes ? { also: true as const } : {}),
      ...(span ? { below: span } : {}),
      ...countsOf(view, counts.get(row.id), filteredCounts?.get(row.id)),
    };
  });
}

/** The groups' cards, in the graph's order, with the ones that have nothing to show left out. */
async function groupCards(db: Db, view: View): Promise<TreeCard[]> {
  const rows = await rowsOf<{ id: string; type: string; total: number; done: number }>(
    db,
    sql`SELECT ${w.treeParent} AS id, ${w.type} AS type, count(*)::int AS total, (count(*) FILTER (WHERE ${w.status} = 'done'))::int AS done
        FROM ${w} WHERE ${w.treeParent} IN (${idList(TREE_GROUP_IDS)}) AND ${w.status} <> 'removed' GROUP BY 1, 2`,
  );
  const byId = new Map<string, { types: string[]; total: number; done: number }>();
  for (const row of rows) {
    const group = byId.get(row.id) ?? { types: [], total: 0, done: 0 };
    group.types.push(row.type);
    group.total += Number(row.total);
    group.done += Number(row.done);
    byId.set(row.id, group);
  }
  const shown = TREE_GROUP_IDS.filter((id) => byId.has(id));
  // A group can hold tens of thousands of items, so each is counted on a connection of its own.
  const matching = view.filtered ? new Map((await Promise.all(shown.map((id) => matchingChildCounts(db, view, [id])))).flatMap((counts) => [...counts])) : undefined;
  return shown.flatMap((id): TreeCard[] => {
    const group = byId.get(id)!;
    const parsed = parseGroupId(id)!;
    const counts = countsOf(view, group, matching?.get(id));
    if (counts.childCount === 0) return [];
    return [{ kind: "group", group: treeGroup(parsed.system, parsed.kind, group.types), ...counts }];
  });
}

/** How many groups have anything to show without filters: one index probe each. */
async function shownGroupCount(db: Db, view: View): Promise<number> {
  const probes = TREE_GROUP_IDS.map(
    (id) => sql`(SELECT EXISTS (SELECT 1 FROM ${w} WHERE ${w.treeParent} = ${id} AND ${w.status} <> 'removed' ${view.hideDone ? sql`AND ${w.status} <> 'done'` : sql``}))::int`,
  );
  const [row] = await rowsOf<{ n: number }>(db, sql`SELECT ${sql.join(probes, sql` + `)} AS n`);
  return Number(row?.n ?? 0);
}

const systemOfCard = (card: TreeCard): Source => (card.kind === "item" ? card.item.source.system : card.group.system);

/** The tools in the order their items come in (SOURCE_ORDER): Jira's first. */
const TOOLS_IN_ORDER: readonly Source[] = [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);

/** The place among the tools a top-level page starts in: its first card's tool, or the first tool on the first page. */
const startTool = (start: { key?: Key }): number => start.key?.[0] ?? SOURCE_ORDER[TOOLS_IN_ORDER[0]!];

/** Whether a top-level page reaches a tool's groups: it ends, or it passes from one tool's items to the next tool's. */
const showsGroups = (page: readonly { source: Source }[], hasMore: boolean, start: { key?: Key }) =>
  !hasMore || page.some((row) => SOURCE_ORDER[row.source] > startTool(start));

/**
 * The top level's order, a tool at a time: its items, then its groups; Jira first. Groups come
 * whole, after the last item of their tool, so a page can run a few over. `items` are the
 * page's items; `from` is the place among the tools the page starts in (startTool): the groups
 * of the tools before it were on an earlier page.
 */
function topLevelPage(items: TreeCard[], hasMore: boolean, groups: TreeCard[], from: number): TreeCard[] {
  const cards: TreeCard[] = [];
  const waiting = TOOLS_IN_ORDER.filter((tool) => SOURCE_ORDER[tool] >= from);
  /** The groups of every tool whose items end before this place among the tools. */
  const groupsBefore = (place: number) => {
    while (waiting.length > 0 && SOURCE_ORDER[waiting[0]!] < place) {
      const tool = waiting.shift();
      cards.push(...groups.filter((group) => systemOfCard(group) === tool));
    }
  };
  for (const card of items) {
    groupsBefore(SOURCE_ORDER[systemOfCard(card)]);
    cards.push(card);
  }
  if (!hasMore) groupsBefore(Infinity);
  return cards;
}

// ---------------------------------------------------------------------------
// A level
// ---------------------------------------------------------------------------

interface Start {
  /** Cards after this key; with `inclusive`, from it on. Absent: from the first. */
  key?: Key;
  inclusive?: boolean;
  /** Where the page's first card sits. */
  offset: number;
  /** The level's total, when an earlier page counted it. */
  total?: number;
}

/** A level without filters, or one whose cards all show as exceptions (showsAllUnder): an index range in the tree's order. */
async function plainLevel(db: Db, view: View, parent: string | null, start: Start): Promise<TreeLevel> {
  const level = plainLevelOf(view, parent);
  const rows = await selectCards(db)
    .where(and(level, start.key ? fromKey(start.key, start.inclusive) : undefined))
    .orderBy(...LEVEL_ORDER)
    .limit(TREE_PAGE + 1);
  const hasMore = rows.length > TREE_PAGE;
  const page = rows.slice(0, TREE_PAGE);
  const items = await itemCards(db, view, page, view.filtered ? await shownAsExceptions(db, view, page.map((row) => row.id)) : undefined);

  let cards = items;
  let total = start.total;
  if (parent === null) {
    const groups = showsGroups(page, hasMore, start) ? await groupCards(db, view) : [];
    cards = topLevelPage(items, hasMore, groups, startTool(start));
    total ??= (await countRows(db, level)) + (await shownGroupCount(db, view));
  } else {
    total ??= await countRows(db, level);
  }
  const last = page.at(-1);
  return {
    parent,
    cards,
    offset: start.offset,
    total,
    next: hasMore && last ? encodeCursor({ k: keyOf(last), o: start.offset + cards.length, t: total }) : null,
    start: startCursor(start, total),
    filtered: view.filtered,
  };
}

/** The cursor that reads a page again: none for a first page. */
const startCursor = (start: Start, total: number): string | null =>
  start.key ? encodeCursor({ k: start.key, o: start.offset, t: total, ...(start.inclusive ? { i: true as const } : {}) }) : null;

async function countRows(db: Db, where: SQL): Promise<number> {
  const [row] = await rowsOf<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM ${w} WHERE ${where}`);
  return Number(row?.n ?? 0);
}

/**
 * The matches grouped by the card they sit under at `parent`'s level, as a MATERIALIZED CTE.
 * `self`: the card is a match itself; `passes`: it passes the filters, which with exceptions
 * not every match does.
 */
function hitsOf(view: View, parent: string | null): SQL {
  const own = parent === null ? sql`${w.id} = ${w.topId}` : sql`${w.treeParent} = ${parent}`;
  const flags = sql`bool_or(${own}) AS self, ${view.passes ? sql`bool_or(${own} AND (${view.passes}))` : sql`bool_or(${own})`} AS passes`;
  if (parent === null) {
    return sql`SELECT ${w.topId} AS id, count(*)::int AS matches, ${flags}
      FROM ${w} WHERE ${view.match} GROUP BY ${w.topId}`;
  }
  return sql`SELECT coalesce(${w.path}[array_position(${w.path}, ${parent}::text) + 1], ${w.id}) AS id, count(*)::int AS matches, ${flags}
      FROM ${w} WHERE ${w.path} @> ARRAY[${parent}::text] AND ${view.match} GROUP BY 1`;
}

interface Hit {
  part: "page" | "total";
  id: string | null;
  matches: number;
  self: boolean | null;
  passes: boolean | null;
}

/** A level with filters: the cards that match or have a match below them. */
async function filteredLevel(db: Db, view: View, parent: string | null, start: Start): Promise<TreeLevel> {
  const after = start.key ? fromKey(start.key, start.inclusive) : sql`true`;
  const hits = await rowsOf<Hit>(
    db,
    sql`WITH hits AS MATERIALIZED (${hitsOf(view, parent)}),
        page AS (
          SELECT hits.id FROM hits JOIN ${w} ON ${w.id} = hits.id
          WHERE ${after} ORDER BY ${ORDER_TUPLE} LIMIT ${TREE_PAGE + 1})
      SELECT 'page' AS part, hits.id, hits.matches, hits.self, hits.passes FROM hits JOIN page ON page.id = hits.id
      UNION ALL
      SELECT 'total', NULL, count(*)::int, NULL, NULL FROM hits`,
  );
  const pageHits = hits.filter((hit) => hit.part === "page");
  const ids = pageHits.map((hit) => hit.id!);
  const rows = ids.length === 0 ? [] : await selectCards(db).where(inArray(w.id, ids)).orderBy(...ORDER);
  const hasMore = rows.length > TREE_PAGE;
  const page = rows.slice(0, TREE_PAGE);
  const shown = new Map(pageHits.map((hit) => [hit.id!, { shows: hit.self === true, passes: hit.passes === true }]));
  const [items, groups] = await Promise.all([
    itemCards(db, view, page, shown),
    parent === null && showsGroups(page, hasMore, start) ? groupCards(db, view) : Promise.resolve([]),
  ]);

  // Groups with matches show, so the hits' total counts them already.
  const total = start.total ?? Number(hits.find((hit) => hit.part === "total")?.matches ?? 0);
  const cards = parent === null ? topLevelPage(items, hasMore, groups, startTool(start)) : items;
  const last = page.at(-1);
  return {
    parent,
    cards,
    offset: start.offset,
    total,
    next: hasMore && last ? encodeCursor({ k: keyOf(last), o: start.offset + cards.length, t: total }) : null,
    start: startCursor(start, total),
    filtered: true,
  };
}

const levelOf = (db: Db, view: View, parent: string | null, start: Start) =>
  view.filtered && !showsAllUnder(view, parent) ? filteredLevel(db, view, parent, start) : plainLevel(db, view, parent, start);

// ---------------------------------------------------------------------------
// "Show drafts": open drafts applied to each page
// ---------------------------------------------------------------------------

/** What open drafts change in the tree: the items they touch or make, and where each would sit. */
interface DraftedTree {
  items: Map<string, OverlaidItem>;
  /** Where each would sit in the graph with its drafts: parent, group or null for the top level. */
  parent: Map<string, string | null>;
  /** Where each sits now. Absent for draft items, which aren't in the tool yet. */
  stored: Map<string, string | null>;
  /** The planning dates the tool has for each, before the drafts. */
  dates: Map<string, { startDate?: string; endDate?: string }>;
  /** Which of them are blocked, block others or have possible duplicates, when the filters ask (factsAmong). */
  facts: ItemFacts | undefined;
}

/** Undefined without "Show drafts" or without open drafts. */
async function draftedTree(db: Db, view: View): Promise<DraftedTree | undefined> {
  if (!view.plan.includeDrafts) return undefined;
  const open = await view.open();
  if (open.length === 0) return undefined;
  const touched = [...draftedItemIds(open)];
  const rows = touched.length === 0 ? [] : await db.select({ ...itemColumns, treeParent: w.treeParent }).from(w).leftJoin(people, eq(people.id, w.assigneeId)).leftJoin(sprints, eq(sprints.id, w.sprintId)).where(inArray(w.id, touched));
  const live = rows.filter((row) => row.status !== "removed");
  const liveItems = live.map(rowToItem);
  const overlay = overlayDrafts({ items: liveItems, relations: [] }, open, await overlayContext(db, { items: liveItems, drafts: open }));
  const items = new Map(overlay.items.map((item) => [item.id, item]));
  const stored = new Map(live.map((row) => [row.id, row.treeParent]));
  const parentIds = [...new Set(overlay.items.flatMap((item) => (item.parentId && !items.has(item.parentId) ? [item.parentId] : [])))];
  const liveParents = new Set(
    parentIds.length === 0 ? [] : (await db.select({ id: w.id }).from(w).where(and(inArray(w.id, parentIds), sql`${w.status} <> 'removed'`))).map((row) => row.id),
  );
  const parent = new Map<string, string | null>();
  for (const item of overlay.items) {
    const parentId = item.parentId && item.parentId !== item.id && (items.has(item.parentId) || liveParents.has(item.parentId)) ? item.parentId : undefined;
    parent.set(item.id, parentId ?? (!item.parentId && item.kind !== "epic" ? `group:${item.source.system}:${item.kind}` : null));
  }
  const dates = new Map(liveItems.map((item) => [item.id, { ...(item.startDate ? { startDate: item.startDate } : {}), ...(item.endDate ? { endDate: item.endDate } : {}) }]));
  return { items, parent, stored, dates, facts: await factsAmong(db, view.plan, [...items.keys()]) };
}

/** Whether a drafted item shows in this view, as the database would decide for a stored one. */
const draftShows = (view: View, item: OverlaidItem, facts: ItemFacts | undefined) =>
  item.status !== "removed" && (!view.hideDone || item.status !== "done") && (!view.filtered || matchesQuery(item, view.plan, view.aroundIds, facts));

/**
 * A page with drafts applied: items drafts move away leave it, drafted values show on the
 * cards, items drafts move here and draft items come first on the level's first page (they're
 * what's being worked on), and each card's counts change by what drafts move in or out. A
 * group drafts leave with nothing that shows goes, as it will once they're applied.
 */
function withDrafts(view: View, level: TreeLevel, drafted: DraftedTree): TreeLevel {
  const here = level.parent;
  const moved = [...drafted.parent].filter(([id, parent]) => drafted.stored.get(id) !== parent && drafted.items.has(id));
  const arrivals = moved.filter(([id, parent]) => parent === here && draftShows(view, drafted.items.get(id)!, drafted.facts)).map(([id]) => id);
  const leaving = new Set(moved.filter(([id, parent]) => parent !== here && drafted.stored.get(id) === here).map(([id]) => id));
  const delta = new Map<string, number>();
  for (const [id, parent] of moved) {
    const item = drafted.items.get(id)!;
    if (!draftShows(view, item, drafted.facts)) continue;
    if (parent !== null) delta.set(parent, (delta.get(parent) ?? 0) + 1);
    const from = drafted.stored.get(id);
    if (from) delta.set(from, (delta.get(from) ?? 0) - 1);
  }
  const adjust = (card: TreeCard): TreeCard => {
    const id = card.kind === "item" ? card.item.id : card.group.id;
    const change = delta.get(id) ?? 0;
    const overlaid = card.kind === "item" ? drafted.items.get(id) : undefined;
    const counted = change === 0 ? card : { ...card, childCount: Math.max(0, card.childCount + change), childTotal: Math.max(0, card.childTotal + change) };
    if (!overlaid || counted.kind !== "item") return counted;
    // For the Planning view: where the bar was, when a draft moves it.
    const moved = view.spans && overlaid.draft?.changed.some((field) => field === "startDate" || field === "endDate");
    const was = moved ? drafted.dates.get(id) : undefined;
    return { ...counted, item: overlaid, ...(was ? { was } : {}) };
  };
  const emptied = (card: TreeCard) => card.kind === "group" && (delta.get(card.group.id) ?? 0) < 0 && card.childCount === 0;
  const adjusted = level.cards.filter((card) => card.kind !== "item" || !leaving.has(card.item.id)).map(adjust);
  const cards = adjusted.filter((card) => !emptied(card));
  const gone = leaving.size + adjusted.length - cards.length;
  // A group only drafts fill: its card goes after its tool's last card, on the page that ends that tool.
  if (here === null) {
    const present = new Set(cards.map((card) => (card.kind === "group" ? card.group.id : "")));
    for (const id of TREE_GROUP_IDS) {
      const added = delta.get(id) ?? 0;
      const group = parseGroupId(id)!;
      // The page ends a tool when it's the last, or holds a card of a tool that comes after it.
      const endsTool = level.next === null || cards.some((card) => SOURCE_ORDER[systemOfCard(card)] > SOURCE_ORDER[group.system]);
      if (added <= 0 || present.has(id) || !endsTool) continue;
      const types = moved.filter(([, parent]) => parent === id).map(([member]) => drafted.items.get(member)!.source.type);
      const card: TreeCard = { kind: "group", group: treeGroup(group.system, group.kind, types), childCount: added, childTotal: added, rollup: null };
      const after = cards.findLastIndex((other) => systemOfCard(other) === group.system);
      cards.splice(after + 1, 0, card);
    }
  }
  const first = level.offset === 0;
  const arriving: TreeCard[] = first
    ? arrivals.map((id) => adjust({ kind: "item", item: drafted.items.get(id)!, matches: true, childCount: 0, childTotal: 0, rollup: null }))
    : [];
  return {
    ...level,
    cards: [...arriving, ...cards],
    // Later pages count from after the first page's arrivals.
    offset: first ? 0 : level.offset + arrivals.length,
    total: Math.max(0, level.total + arrivals.length - gone),
  };
}

/** POST /api/tree/level: a page of one level. Throws a ZodError for a bad request and TreeCursorError for a bad `after`. */
export async function readTreeLevel(db: Db, request: TreeLevelRequest): Promise<TreeLevel> {
  const { query, hideDone, spans, parent, after } = treeLevelRequestSchema.parse(request);
  const view = await viewOf(db, query, hideDone, spans);
  const [level, drafted] = await Promise.all([pageOf(db, view, parent, after), draftedTree(db, view)]);
  return drafted ? withDrafts(view, level, drafted) : level;
}

function pageOf(db: Db, view: View, parent: string | null, after: string | undefined): Promise<TreeLevel> {
  const cursor = after ? readCursor(after) : undefined;
  if (cursor && !cursor.k) return Promise.resolve({ parent, cards: [], offset: cursor.o, total: cursor.t, next: null, start: after ?? null, filtered: view.filtered });
  return levelOf(db, view, parent, {
    ...(cursor?.k ? { key: cursor.k } : {}),
    ...(cursor?.i ? { inclusive: true } : {}),
    offset: cursor?.o ?? 0,
    ...(cursor ? { total: cursor.t } : {}),
  });
}

/**
 * POST /api/tree/links: the links between the cards on the graph, for its dashed lines. With
 * drafts on, as open drafts would leave them: a link a draft adds comes with its draft's id
 * (a draft item's links too), and one a draft removes is left out. Web links aren't lines.
 */
export async function readTreeLinks(db: Db, request: TreeLinksRequest): Promise<TreeLinks> {
  const { ids, includeDrafts } = treeLinksRequestSchema.parse(request);
  const shown = new Set(ids);
  const stored = await loadRelationsBetween(db, ids.filter((id) => !isTempId(id)));
  const relations: OverlaidRelation[] = includeDrafts ? overlayDrafts({ items: [], relations: stored }, await loadOpenDrafts(db)).relations : stored;
  const links = relations.flatMap(({ draft, ...relation }): TreeLink[] => {
    if (relation.type === "link" || draft?.change === "removed" || !shown.has(relation.from) || !shown.has(relation.to)) return [];
    return [draft ? { ...relation, draftId: draft.draftId } : relation];
  });
  return { links };
}

/** POST /api/tree/levels: several pages at once, each as readTreeLevel would give it. */
export async function readTreeLevels(db: Db, request: TreeLevelsRequest): Promise<TreeLevel[]> {
  const { query, hideDone, spans, pages } = treeLevelsRequestSchema.parse(request);
  const view = await viewOf(db, query, hideDone, spans);
  const [drafted, levels] = await Promise.all([draftedTree(db, view), Promise.all(pages.map((page) => pageOf(db, view, page.parent, page.after)))]);
  return drafted ? levels.map((level) => withDrafts(view, level, drafted)) : levels;
}

// ---------------------------------------------------------------------------
// Opening the graph at an item, and search
// ---------------------------------------------------------------------------

interface Placed {
  id: string;
  path: string[];
  status: string;
  doneAbove: boolean;
  source: Source;
  rankKey: string | null;
  priority: number | null;
  title: string;
}

/** Where the card with `key` sits among its level's cards. At the top, a tool's groups come before the next tool's items. */
async function positionOf(db: Db, view: View, parent: string | null, key: Key): Promise<number> {
  const before = await countLevelBefore(db, view, parent, key);
  if (parent !== null || key[0] <= startTool({})) return before;
  const groups = await groupCards(db, view);
  return before + groups.filter((card) => SOURCE_ORDER[systemOfCard(card)] < key[0]).length;
}

/** The level's item cards before `key` (all of them without one). */
async function countLevelBefore(db: Db, view: View, parent: string | null, key: Key | undefined): Promise<number> {
  const before = key ? beforeKey(key) : sql`true`;
  if (!view.filtered || showsAllUnder(view, parent)) return countRows(db, and(plainLevelOf(view, parent), before)!);
  const [row] = await rowsOf<{ n: number }>(
    db,
    sql`WITH hits AS MATERIALIZED (${hitsOf(view, parent)})
        SELECT count(*)::int AS n FROM hits JOIN ${w} ON ${w.id} = hits.id WHERE ${before}`,
  );
  return Number(row?.n ?? 0);
}

async function readPlaced(db: Db, id: string): Promise<Placed | undefined> {
  const [row] = await db
    .select({ id: w.id, path: w.path, status: w.status, doneAbove: w.doneAbove, source: w.source, rankKey: w.rankKey, priority: w.priority, title: w.title, topId: w.topId })
    .from(w)
    .where(eq(w.id, id));
  return row && row.status !== "removed" && row.topId !== null ? row : undefined;
}

/**
 * POST /api/tree/reveal: what the graph loads to show `id`, a level at a time from the top.
 * Undefined when there's no such item in the tree (removed, or never synced).
 */
export async function revealInTree(db: Db, request: TreeRevealRequest): Promise<TreeReveal | undefined> {
  const { query, hideDone, spans, id } = treeRevealRequestSchema.parse(request);
  const view = await viewOf(db, query, hideDone, spans);
  const drafted = await draftedTree(db, view);
  // With "Show drafts", the pages are as drafts would make them, as every other page is.
  const shown = (levels: TreeLevel[]) => (drafted ? levels.map((level) => withDrafts(view, level, drafted)) : levels);

  // Where drafts put it, with Show drafts: under its drafted parent, first on that parent's
  // first page (withDrafts), whether it's a draft item or an item a draft moves.
  const draftedParent = drafted?.items.has(id) ? drafted.parent.get(id) : undefined;
  const underDraftedParent = async (parent: string | null): Promise<TreeReveal | undefined> => {
    let path: string[] = [];
    if (parent !== null && isGroupId(parent)) path = [parent];
    else if (parent !== null) {
      const placed = await readPlaced(db, parent);
      if (!placed) return undefined;
      path = [...placed.path, parent];
    }
    const above = await levelsDownTo(db, view, path);
    if (!above) return { id, hidden: "filters", path, levels: [] };
    return { id, hidden: null, path, levels: shown([...above, await levelOf(db, view, parent, { offset: 0 })]) };
  };

  // A draft item isn't stored.
  if (isTempId(id)) return draftedParent === undefined ? undefined : underDraftedParent(draftedParent);

  const target = await readPlaced(db, id);
  if (!target) return undefined;
  const empty = (hidden: "done" | "filters"): TreeReveal => ({ id, hidden, path: target.path, levels: [] });
  if (hideDone && (target.status === "done" || target.doneAbove)) return empty("done");
  if (view.filtered) {
    const [row] = await rowsOf<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM ${w} WHERE (${w.id} = ${id} OR ${w.path} @> ARRAY[${id}::text]) AND ${view.match}`);
    if (Number(row?.n ?? 0) === 0) return empty("filters");
  }
  if (draftedParent !== undefined && drafted!.stored.get(id) !== draftedParent) return (await underDraftedParent(draftedParent)) ?? empty("filters");
  const levels = await levelsDownTo(db, view, [...target.path, id], target);
  return levels ? { id, hidden: null, path: target.path, levels: shown(levels) } : empty("filters");
}

/**
 * For each of `steps` (from the top down), the page of its level that starts with it.
 * Undefined when a step isn't in the tree any more.
 */
async function levelsDownTo(db: Db, view: View, steps: readonly string[], last?: Placed): Promise<TreeLevel[] | undefined> {
  // Each level needs only its own step and the one above, so they're read side by side.
  const levels = await Promise.all(
    steps.map(async (step, i): Promise<TreeLevel | undefined> => {
      const parent = i === 0 ? null : steps[i - 1]!;
      if (isGroupId(step)) {
        // A group comes whole after its tool's last top-level item, so its page starts at that item.
        const key = await lastTopKey(db, view, step);
        return levelOf(db, view, null, key ? { key, inclusive: true, offset: await positionOf(db, view, null, key) } : { offset: 0 });
      }
      const placed = step === last?.id ? last : await readPlaced(db, step);
      if (!placed) return undefined;
      const key = keyOf(placed);
      return levelOf(db, view, parent, { key, inclusive: true, offset: await positionOf(db, view, parent, key) });
    }),
  );
  return levels.every((level) => level !== undefined) ? levels : undefined;
}

/** The key of the last top-level item of a group's tool (or before it), so a page from it on shows the group. */
async function lastTopKey(db: Db, view: View, groupId: string): Promise<Key | undefined> {
  const group = parseGroupId(groupId)!;
  const toolCondition = sql`${toolOrder(w.source)} <= ${SOURCE_ORDER[group.system]}`;
  if (!view.filtered) {
    const [row] = await selectCards(db)
      .where(and(plainLevelOf(view, null), toolCondition))
      .orderBy(...LEVEL_ORDER.map((expression) => sql`${expression} DESC`))
      .limit(1);
    return row ? keyOf(row) : undefined;
  }
  const rows = await rowsOf<{ id: string; source: Source; rank_key: string | null; priority: number | null; title: string }>(
    db,
    sql`WITH hits AS MATERIALIZED (${hitsOf(view, null)})
        SELECT ${w.id} AS id, ${w.source} AS source, ${w.rankKey} AS rank_key, ${w.priority} AS priority, ${w.title} AS title
        FROM hits JOIN ${w} ON ${w.id} = hits.id WHERE ${toolCondition}
        ORDER BY ${sql.join(
          ORDER.map((expression) => sql`${expression} DESC`),
          sql`, `,
        )} LIMIT 1`,
  );
  const row = rows[0];
  return row ? keyOf({ ...row, rankKey: row.rank_key }) : undefined;
}

/** Word matches ranked for a search, at most. A word in most items would otherwise rank them all. */
const SEARCH_RANKED = 1000;

/**
 * POST /api/tree/search: items in this view whose key or words match, with their place in the
 * tree. Key matches first, then by how well the words match among the first SEARCH_RANKED found.
 */
export async function searchTreeItems(db: Db, request: TreeSearchRequest): Promise<TreeSearch> {
  const { query, hideDone, text } = treeSearchRequestSchema.parse(request);
  const view = await viewOf(db, query, hideDone);
  const byKey = idMatch(text);
  const keyed = byKey ? await db.select({ id: w.id, path: w.path }).from(w).where(and(view.match, byKey)).orderBy(w.id).limit(TREE_SEARCH_LIMIT) : [];
  const words = await rowsOf<{ id: string; path: string[] }>(
    db,
    sql`SELECT found.id, found.path FROM (
          SELECT ${w.id} AS id, ${w.path} AS path, ${w.search} AS search FROM ${w}
          WHERE ${view.match} AND ${or(sql`${w.search} @@ ${textQuery(text)}`, titleMatch(text))} LIMIT ${SEARCH_RANKED}) AS found
        ORDER BY ts_rank(found.search, ${textQuery(text)}) DESC, found.id LIMIT ${TREE_SEARCH_LIMIT + 1}`,
  );
  const seen = new Set(keyed.map((row) => row.id));
  const matches = [...keyed, ...words.filter((row) => !seen.has(row.id))];
  return { matches: matches.slice(0, TREE_SEARCH_LIMIT), truncated: matches.length > TREE_SEARCH_LIMIT };
}
