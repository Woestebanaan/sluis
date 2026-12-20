/**
 * The list a page at a time (PLAN.md milestone 12; timings at a million items in
 * docs/notes/board-list-scale.md). Every column has a sort key in SQL that orders as the table
 * did: lowercased text by code point (COLLATE "C"), "—" for a missing value, which sorts after
 * letters, numbers with -1 for none. Ties go to the most recently changed, then the id. Pages
 * are keyset: the next page starts after the last row's keys, carried in the cursor as the text
 * Postgres gave them, so a timestamp keeps its microseconds.
 *
 * Drafts work as runQuery's: drafted rows show their drafted values and leave a page they no
 * longer match, and items that match only because of a draft come first on the first page (or
 * their group's first page). A drafted row keeps its stored place in the order.
 *
 * revealInList says where the selected item's row is, its group and how many rows come before
 * it, for the list's "Go to the selected item"; a page of rows can be as long as reaching it needs.
 */
import {
  compileQuery,
  draftedItemIds,
  draftEdgeChanges,
  externalIdInText,
  isTempId,
  KIND_LABELS,
  LIST_FIRST_GROUPS,
  LIST_GROUP_PAGE,
  LIST_PAGE,
  LIST_RANK_LIMIT,
  LIST_ROW_LIMIT,
  listPagesRequestSchema,
  listRequestSchema,
  listRevealRequestSchema,
  matchesQuery,
  overlayDrafts,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type CompiledQuery,
  type List,
  type ListGroup,
  type ListGroupField,
  type ListGroupPage,
  type ListPages,
  type ListPagesRequest,
  type ListRequest,
  type ListReveal,
  type ListRevealRequest,
  type ListRowsPage,
  type Draft,
  type ListSort,
  type ViewItem,
} from "@planner/core";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./client";
import { decodeCursor, encodeCursor, StaleRequestError } from "./cursor";
import { rowToItem, withoutDescription } from "./mapping";
import { factsAmong, filtersOf, isFiltered, itemColumns, loadOpenDrafts, neighborhood, overlayContext, possibleDuplicateIds, textQuery } from "./query";
import { rowsOf } from "./raw";
import { people, sprints, workItems as w } from "./schema";
import { toolOrder } from "./tool-order";

/** Thrown for a cursor or group this api didn't make. The route answers 400. */
export class ListCursorError extends StaleRequestError {}

// ---------------------------------------------------------------------------
// Sort keys
// ---------------------------------------------------------------------------

type Cast = "text" | "float8" | "timestamptz" | "boolean";

interface SortKey {
  expr: SQL;
  cast: Cast;
  desc: boolean;
}

const text = (expr: SQL): SQL => sql`(${expr}) COLLATE "C"`;

/** Each column's key: never null, so pages can start after a row by comparing values alone. */
const FIELD_KEYS: Record<ListSort[number]["field"], { expr: SQL; cast: Cast }> = {
  // "SHOP-14", "#1207" and "owner/repo#12" in natural order, as the table's alphanumeric sort had them: the number last, as a number.
  id: {
    expr: text(
      sql`case ${w.source}
            when 'azure-devops' then '#' || lpad(${w.externalId}, 12, '0')
            when 'github' then lower(split_part(${w.externalId}, '#', 1)) || '#' || lpad(split_part(${w.externalId}, '#', 2), 12, '0')
            else lower(split_part(${w.externalId}, '-', 1)) || '-' || lpad(split_part(${w.externalId}, '-', 2), 12, '0')
          end`,
    ),
    cast: "text",
  },
  title: { expr: text(sql`lower(${w.title})`), cast: "text" },
  kind: { expr: text(sql`${w.kind}`), cast: "text" },
  type: { expr: text(sql`lower(${w.type})`), cast: "text" },
  state: { expr: text(sql`lower(${w.state})`), cast: "text" },
  status: { expr: text(sql`${w.status}`), cast: "text" },
  assignee: { expr: text(sql`coalesce(lower(coalesce(${people.name}, ${w.assigneeId})), '—')`), cast: "text" },
  priority: { expr: text(sql`coalesce(${w.priority}::text, '—')`), cast: "text" },
  sprint: { expr: text(sql`coalesce(lower(coalesce(${sprints.name}, ${w.sprintId})), '—')`), cast: "text" },
  points: { expr: sql`coalesce(${w.points}, -1)`, cast: "float8" },
  remaining: { expr: sql`coalesce(${w.remainingHours}, -1)`, cast: "float8" },
  // Days as text sort in order; items without one come first going up, as points without a value do.
  start: { expr: text(sql`coalesce(${w.startDate}::text, '')`), cast: "text" },
  end: { expr: text(sql`coalesce(${w.endDate}::text, '')`), cast: "text" },
  labels: { expr: text(sql`lower(array_to_string(${w.labels}, ', '))`), cast: "text" },
  project: { expr: text(sql`lower(${w.project})`), cast: "text" },
  tool: { expr: text(sql`${w.source}`), cast: "text" },
  parent: { expr: text(sql`coalesce(lower(${w.parentId}), '—')`), cast: "text" },
  updated: { expr: sql`${w.updatedAt}`, cast: "timestamptz" },
  created: { expr: sql`${w.createdAt}`, cast: "timestamptz" },
  // The tool and its rank in one key (card-order.ts: Jira first, items without a rank last), for ordering groups by it too. keysOf adds the rest.
  rank: { expr: text(sql`${toolOrder(w.source)}::text || coalesce(${w.rankKey}, '~')`), cast: "text" },
};

/** After the rank, the backlog order goes by priority and then title, as compareItems does. */
const RANK_TIES: { expr: SQL; cast: Cast }[] = [
  { expr: sql`coalesce(${w.priority}, 5)::float8`, cast: "float8" },
  { expr: text(sql`${w.title}`), cast: "text" },
];

const TIE_BREAK: SortKey[] = [
  { expr: sql`${w.updatedAt}`, cast: "timestamptz", desc: true },
  { expr: text(sql`${w.id}`), cast: "text", desc: false },
];

type Order = List["order"];

function keysOf(plan: CompiledQuery, sort: ListSort, order: Order): SortKey[] {
  if (sort.length > 0) {
    const seen = new Set<string>();
    const keys = sort.flatMap((s) => {
      if (seen.has(s.field)) return [];
      seen.add(s.field);
      const desc = s.dir === "desc";
      return [{ ...FIELD_KEYS[s.field], desc }, ...(s.field === "rank" ? RANK_TIES.map((key) => ({ ...key, desc })) : [])];
    });
    return [...keys, ...TIE_BREAK];
  }
  if (plan.text) {
    // An item's own key first, whatever the words rank; words that can't be a key leave this out, so the order can walk an index.
    const id = externalIdInText(plan.text);
    const byId: SortKey[] = id ? [{ expr: sql`(lower(${w.externalId}) = ${id})`, cast: "boolean", desc: true }] : [];
    if (order === "relevance") return [...byId, { expr: sql`ts_rank(${w.search}, ${textQuery(plan.text)})::float8`, cast: "float8", desc: true }, ...TIE_BREAK];
    return [...byId, ...TIE_BREAK];
  }
  return TIE_BREAK;
}

const valueOf = (value: string, cast: Cast): SQL =>
  cast === "text" ? sql`(${value}::text COLLATE "C")` : sql`${value}::${sql.raw(cast)}`;

/** Rows after the given keys: k1 past v1, or equal and the rest past theirs, and so on. */
function afterKeys(keys: readonly SortKey[], values: readonly string[]): SQL {
  const [key, ...rest] = keys;
  const value = values[0];
  if (!key || value === undefined) return sql`false`;
  const v = valueOf(value, key.cast);
  const past = sql`(${key.expr}) ${sql.raw(key.desc ? "<" : ">")} ${v}`;
  if (rest.length === 0) return past;
  return sql`(${past} or ((${key.expr}) = ${v} and ${afterKeys(rest, values.slice(1))}))`;
}

/** The same, with a bound on the first key alone in front, which an index on it can use. */
const afterRow = (keys: readonly SortKey[], values: readonly string[]): SQL => {
  const first = keys[0]!;
  return sql`(${first.expr}) ${sql.raw(first.desc ? "<=" : ">=")} ${valueOf(values[0]!, first.cast)} and ${afterKeys(keys, values)}`;
};

const orderBy = (keys: readonly SortKey[]) => keys.map((key) => sql`(${key.expr}) ${sql.raw(key.desc ? "desc" : "asc")}`);

// ---------------------------------------------------------------------------
// Cursors
// ---------------------------------------------------------------------------

const rowsCursorSchema = z.object({ v: z.array(z.string()).max(12), o: z.number().int().min(0), t: z.number().int().min(0), r: z.enum(["sort", "relevance", "recent"]) });
type RowsCursor = z.infer<typeof rowsCursorSchema>;
const groupsCursorSchema = z.object({ o: z.number().int().min(0), t: z.number().int().min(0) });
type GroupsCursor = z.infer<typeof groupsCursorSchema>;

const encode = encodeCursor;

function decode<T>(schema: z.ZodType<T>, value: string): T {
  const cursor = decodeCursor(schema, value);
  if (cursor === null) throw new ListCursorError("That link to more rows doesn't work any more. Load the list again.");
  return cursor;
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

/** The value an item is grouped by, as SQL, and the same for an item in hand. Null groups as "—". */
const GROUP_KEYS: Record<ListGroupField, { expr: SQL; of: (item: ViewItem) => string | undefined }> = {
  kind: { expr: sql`${w.kind}`, of: (item) => item.kind },
  type: { expr: sql`${w.type}`, of: (item) => item.source.type },
  state: { expr: sql`${w.state}`, of: (item) => item.source.state },
  status: { expr: sql`${w.status}`, of: (item) => item.status },
  assignee: { expr: sql`${w.assigneeId}`, of: (item) => item.assignee?.id },
  priority: { expr: sql`${w.priority}::text`, of: (item) => item.priority?.toString() },
  sprint: { expr: sql`${w.sprintId}`, of: (item) => item.sprint?.id },
  project: { expr: sql`${w.project}`, of: (item) => item.source.project },
  tool: { expr: sql`${w.source}`, of: (item) => item.source.system },
  parent: { expr: sql`${w.parentId}`, of: (item) => item.parentId },
};

const groupKeyOf = (value: string | null | undefined) => (value === null || value === undefined ? "none" : `v:${value}`);

function groupWhere(field: ListGroupField, key: string): SQL {
  const { expr } = GROUP_KEYS[field];
  if (key === "none") return sql`(${expr}) is null`;
  if (!key.startsWith("v:")) throw new ListCursorError(`There's no group "${key}" here. Load the list again.`);
  return sql`(${expr}) = ${key.slice(2)}`;
}

/** What a group's header says: the value as the column shows it, "—" for none. */
async function groupLabels(db: Db, field: ListGroupField, values: readonly string[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  if (field === "assignee" && values.length > 0) {
    for (const row of await db.select({ id: people.id, name: people.name }).from(people).where(inArray(people.id, [...values]))) labels.set(row.id, row.name);
  } else if (field === "sprint" && values.length > 0) {
    for (const row of await db.select({ id: sprints.id, name: sprints.name }).from(sprints).where(inArray(sprints.id, [...values]))) labels.set(row.id, row.name);
  }
  for (const value of values) {
    if (labels.has(value)) continue;
    switch (field) {
      case "kind":
        labels.set(value, KIND_LABELS[value as keyof typeof KIND_LABELS] ?? value);
        break;
      case "status":
        labels.set(value, STATUS_LABELS[value as keyof typeof STATUS_LABELS] ?? value);
        break;
      case "priority":
        labels.set(value, PRIORITY_LABELS[Number(value) as keyof typeof PRIORITY_LABELS] ?? value);
        break;
      case "tool":
        labels.set(value, SOURCE_LABELS[value as keyof typeof SOURCE_LABELS] ?? value);
        break;
      case "parent":
        labels.set(value, value.split(":").slice(1).join(":"));
        break;
      default:
        labels.set(value, value);
    }
  }
  return labels;
}

// ---------------------------------------------------------------------------
// The view: filters, order and drafts
// ---------------------------------------------------------------------------

interface Drafted {
  /** Drafted rows the database matches as they're stored, with the group they're stored in ("all" when not grouped). */
  stored: Map<string, string>;
  /** Drafted items that match with their drafts, by id, without descriptions. */
  shown: Map<string, ViewItem>;
}

interface View {
  plan: CompiledQuery;
  sort: ListSort;
  groupBy: ListGroupField | undefined;
  match: SQL;
  filtered: boolean;
  keys: SortKey[];
  order: Order;
  /** Matching items in all, the database's count; drafts not counted. Counted once, when a request needs it. */
  count: () => Promise<number>;
  drafted: Drafted;
}

const ALL = "all";


const NO_DRAFTS: Drafted = { stored: new Map(), shown: new Map() };

async function draftedOf(db: Db, plan: CompiledQuery, open: readonly Draft[], match: SQL, aroundIds: ReadonlySet<string> | undefined, groupBy: ListGroupField | undefined): Promise<Drafted> {
  if (!plan.includeDrafts || open.length === 0) return NO_DRAFTS;
  const ids = [...draftedItemIds(open)].filter((id) => !isTempId(id));
  const rows = ids.length === 0 ? [] : await db.select(itemColumns).from(w).leftJoin(people, eq(people.id, w.assigneeId)).leftJoin(sprints, eq(sprints.id, w.sprintId)).where(inArray(w.id, ids));
  const live = rows.filter((row) => row.status !== "removed").map(rowToItem);
  const overlay = overlayDrafts({ items: live, relations: [] }, open, await overlayContext(db, { items: live, drafts: open }));
  const stored =
    ids.length === 0
      ? []
      : await db
          .select({ id: w.id, group: groupBy ? sql<string | null>`(${GROUP_KEYS[groupBy].expr})` : sql<string | null>`NULL` })
          .from(w)
          .where(and(inArray(w.id, ids), match));
  // What a drafted item's links and pairs say, when the filters ask: the item checked in memory doesn't hold them.
  const facts = await factsAmong(db, plan, ids);
  return {
    stored: new Map(stored.map((row) => [row.id, groupBy ? groupKeyOf(row.group) : ALL])),
    shown: new Map(overlay.items.filter((item) => matchesQuery(item, plan, aroundIds, facts)).map((item) => [item.id, withoutDescription(item)])),
  };
}

async function viewOf(db: Db, request: { query: unknown; sort: ListSort; groupBy?: ListGroupField | undefined }, knownOrder?: Order): Promise<View> {
  const plan = compileQuery(request.query as Parameters<typeof compileQuery>[0]);
  const open = plan.includeDrafts ? await loadOpenDrafts(db) : [];
  const aroundIds = plan.around ? await neighborhood(db, plan.around, draftEdgeChanges(open)) : undefined;
  const filtered = isFiltered(plan);
  // Without filters, "todo, in progress or done" is "not removed", which partial indexes answer.
  const match = and(sql`${w.status} <> 'removed'`, filtered ? filtersOf(plan, { around: aroundIds, drafted: draftedItemIds(open), duplicates: await possibleDuplicateIds(db, plan) }) : undefined)!;
  let counted: Promise<number> | undefined;
  const count = () => (counted ??= rowsOf<{ n: number }>(db, sql`select count(*)::int as n from ${w} where ${match}`).then(([row]) => row?.n ?? 0));
  // Ranking many word matches is slow, so past LIST_RANK_LIMIT they come newest first. A later page keeps its first page's choice.
  const order: Order = request.sort.length > 0 || !plan.text ? "sort" : (knownOrder ?? ((await count()) > LIST_RANK_LIMIT ? "recent" : "relevance"));
  return {
    plan,
    sort: request.sort,
    groupBy: request.groupBy,
    match,
    filtered,
    keys: keysOf(plan, request.sort, order),
    order,
    count,
    drafted: await draftedOf(db, plan, open, match, aroundIds, request.groupBy),
  };
}

/** The group a drafted item's drafted values put it in ("all" when not grouped). */
const draftedGroup = (view: View, item: ViewItem) => (view.groupBy ? groupKeyOf(GROUP_KEYS[view.groupBy].of(item)) : ALL);

/** For a group (or the whole list): drafted items that arrive (first on its first page), and stored rows drafts take out. */
function draftsFor(view: View, group: string) {
  const arrivals = [...view.drafted.shown.values()].filter((item) => draftedGroup(view, item) === group && view.drafted.stored.get(item.id) !== group);
  const leaving = [...view.drafted.stored].filter(([id, stored]) => {
    if (stored !== group) return false;
    const item = view.drafted.shown.get(id);
    return !item || draftedGroup(view, item) !== group;
  });
  return { arrivals, leaving: leaving.length };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

interface RowsArgs {
  group: string | null;
  after?: RowsCursor | undefined;
  /** The group's count with drafts, when the group page has it. */
  total?: number | undefined;
  /** Rows in the page; LIST_PAGE when left out. */
  size?: number | undefined;
}

async function readRows(db: Db, view: View, args: RowsArgs): Promise<ListRowsPage> {
  if (args.group !== null && !view.groupBy) throw new ListCursorError("This list isn't grouped. Load the list again.");
  if (args.group === null && view.groupBy) throw new ListCursorError("This list is grouped: ask for a group's rows. Load the list again.");
  const group = args.group ?? ALL;
  const groupCond = args.group !== null && view.groupBy ? groupWhere(view.groupBy, args.group) : undefined;
  const where = and(view.match, groupCond)!;
  const { arrivals, leaving } = draftsFor(view, group);

  // A page without a count yet counts beside its rows, not before them: a broad search's count alone takes half a second.
  const known = args.after?.t ?? args.total;
  const counting =
    known !== undefined
      ? Promise.resolve(known)
      : (groupCond ? rowsOf<{ n: number }>(db, sql`select count(*)::int as n from ${w} where ${where}`).then(([row]) => row?.n ?? 0) : view.count()).then((n) => n + arrivals.length - leaving);

  const first = !args.after;
  const offset = args.after?.o ?? 0;
  const head = first ? arrivals : [];
  const room = Math.max(0, Math.min(args.size ?? LIST_PAGE, LIST_ROW_LIMIT - offset - head.length));
  // A filter that keeps few items: collect them first, then sort, so Postgres can't choose to walk a whole sort index looking for them.
  // That needs the count; a page counted beside its rows leaves the plan to Postgres, which chose well in every measured case.
  const gather = known !== undefined && view.filtered && known <= LIST_RANK_LIMIT;
  // The order over ids and keys alone, so a sort without an index moves narrow rows; then the page's rows by id.
  const keyColumns = Object.fromEntries(view.keys.map((key, index) => [`s${index}`, sql<string>`(${key.expr})::text`]));
  const ordering =
    room === 0
      ? Promise.resolve([] as ({ id: string } & Record<string, string>)[])
      : db
          .select({ id: w.id, ...keyColumns })
          .from(w)
          .leftJoin(people, eq(people.id, w.assigneeId))
          .leftJoin(sprints, eq(sprints.id, w.sprintId))
          .where(and(gather ? sql`${w.id} in (select ${w.id} from ${w} where ${where} offset 0)` : where, args.after ? afterRow(view.keys, args.after.v) : undefined))
          .orderBy(...orderBy(view.keys))
          .limit(room + 1);
  const [ordered, total] = await Promise.all([ordering, counting]);
  const pageIds = ordered.slice(0, room).map((row) => row.id);
  const fetched =
    pageIds.length === 0
      ? []
      : await db
          .select({ ...itemColumns, description: sql<string | null>`NULL` })
          .from(w)
          .leftJoin(people, eq(people.id, w.assigneeId))
          .leftJoin(sprints, eq(sprints.id, w.sprintId))
          .where(inArray(w.id, pageIds));
  const byId = new Map(fetched.map((row) => [row.id, row]));
  const pageRows = pageIds.flatMap((id) => byId.get(id) ?? []);
  const rows = ordered;
  const items: ViewItem[] = [];
  for (const row of pageRows) {
    if (!view.drafted.stored.has(row.id)) {
      items.push(rowToItem(row));
      continue;
    }
    // A drafted row keeps its stored place, with its drafted values, unless its drafts take it out of here.
    const drafted = view.drafted.shown.get(row.id);
    if (drafted && draftedGroup(view, drafted) === group) items.push(drafted);
  }
  const loaded = offset + head.length + pageIds.length;
  const last = ordered[pageIds.length - 1] as Record<string, unknown> | undefined;
  const capped = loaded >= LIST_ROW_LIMIT && total > LIST_ROW_LIMIT;
  const next =
    rows.length > room && last && !capped ? encode({ v: view.keys.map((_, index) => String(last[`s${index}`])), o: loaded, t: total, r: view.order } satisfies RowsCursor) : null;
  return { group: args.group, rows: [...head, ...items], offset, total, next, start: null, capped };
}

// ---------------------------------------------------------------------------
// Group pages
// ---------------------------------------------------------------------------

async function readGroups(db: Db, view: View, after: GroupsCursor | undefined): Promise<ListGroupPage> {
  const field = view.groupBy!;
  const { expr } = GROUP_KEYS[field];
  // Groups follow the grouped column when it's sorted; otherwise the first sort key's first row in each group; otherwise the most recently changed.
  const sorted = view.sort.find((s) => s.field === field);
  const first = view.sort[0];
  const orderKey = sorted ? { key: FIELD_KEYS[sorted.field], desc: sorted.dir === "desc" } : first ? { key: FIELD_KEYS[first.field], desc: first.dir === "desc" } : undefined;
  const aggregate = orderKey ? sql`${sql.raw(orderKey.desc ? "max" : "min")}(${orderKey.key.expr})` : sql`max(${w.updatedAt})`;
  const direction = sql.raw(orderKey ? (orderKey.desc ? "desc" : "asc") : "desc");
  // Names only when the order needs them: without joins, a group's count and last change can come from an index alone.
  const named = orderKey && (orderKey.key === FIELD_KEYS.assignee || orderKey.key === FIELD_KEYS.sprint);
  const joins = named ? sql`left join ${people} on ${people.id} = ${w.assigneeId} left join ${sprints} on ${sprints.id} = ${w.sprintId}` : sql``;
  const offset = after?.o ?? 0;
  const rows = await rowsOf<{ key: string | null; n: number; total: number }>(
    db,
    sql`
      with groups as materialized (
        select (${expr}) as key, count(*)::int as n, ${aggregate} as o, max(${w.updatedAt}) as last
        from ${w} ${joins}
        where ${view.match} group by 1)
      select key, n, ${after ? sql`0` : sql`(select count(*)::int from groups)`} as total from groups
      order by o ${direction}, last desc, key nulls last
      offset ${offset} limit ${LIST_GROUP_PAGE + 1}`,
  );
  const page = rows.slice(0, LIST_GROUP_PAGE);
  const labels = await groupLabels(db, field, page.flatMap((row) => (row.key === null ? [] : [row.key])));
  let groups: ListGroup[] = page.map((row) => ({ key: groupKeyOf(row.key), label: row.key === null ? "—" : (labels.get(row.key) ?? row.key), count: row.n }));

  // A group only drafts fill goes first, with what's being worked on: only on the first page, and only if the database has none of it.
  let added = 0;
  if (!after) {
    const keys = new Set(groups.map((group) => group.key));
    const missing = [...new Set([...view.drafted.shown.values()].map((item) => draftedGroup(view, item)))].filter((key) => !keys.has(key));
    if (missing.length > 0) {
      const existing = await rowsOf<{ key: string | null }>(
        db,
        sql`select distinct (${expr}) as key from ${w} where ${view.match} and (${sql.join(
          missing.map((key) => (key === "none" ? sql`(${expr}) is null` : sql`(${expr}) = ${key.slice(2)}`)),
          sql` or `,
        )})`,
      );
      const there = new Set(existing.map((row) => groupKeyOf(row.key)));
      const fresh = missing.filter((key) => !there.has(key));
      const freshLabels = await groupLabels(db, field, fresh.filter((key) => key !== "none").map((key) => key.slice(2)));
      groups = [...fresh.map((key) => ({ key, label: key === "none" ? "—" : (freshLabels.get(key.slice(2)) ?? key.slice(2)), count: 0 })), ...groups];
      added = fresh.length;
    }
  }
  // Each group's count with the drafted rows that move in or out.
  groups = groups.map((group) => {
    const { arrivals, leaving } = draftsFor(view, group.key);
    return { ...group, count: group.count + arrivals.length - leaving };
  });
  const total = after ? after.t : (rows[0]?.total ?? 0) + added;
  return { groups, offset, total, next: rows.length > LIST_GROUP_PAGE ? encode({ o: offset + page.length, t: total } satisfies GroupsCursor) : null };
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** Items in the list in all, grouped or not: the stored ones, plus the ones drafts bring in, minus the ones drafts take out. */
async function totalOf(view: View): Promise<number> {
  const { shown, stored } = view.drafted;
  const arriving = [...shown.keys()].filter((id) => !stored.has(id)).length;
  const leaving = [...stored.keys()].filter((id) => !shown.has(id)).length;
  return (await view.count()) + arriving - leaving;
}

/** POST /api/list: the total, and the first page of rows, or the first groups with their first rows. Throws a ZodError when the request isn't valid. */
export async function readList(db: Db, input: ListRequest): Promise<List> {
  const request = listRequestSchema.parse(input);
  const view = await viewOf(db, request);
  if (!view.groupBy) {
    const [total, page] = await Promise.all([totalOf(view), readRows(db, view, { group: null })]);
    return { total, order: view.order, groups: null, pages: [page] };
  }
  const [total, groups] = await Promise.all([totalOf(view), readGroups(db, view, undefined)]);
  const pages = await Promise.all(groups.groups.slice(0, LIST_FIRST_GROUPS).map((group) => readRows(db, view, { group: group.key, total: group.count })));
  return { total, order: view.order, groups, pages };
}

/** POST /api/list/pages: more rows of the list or of a group, and more groups. Throws a ZodError or a ListCursorError for a bad request. */
export async function readListPages(db: Db, input: ListPagesRequest): Promise<ListPages> {
  const request = listPagesRequestSchema.parse(input);
  const cursors = new Map(request.pages.flatMap((page) => (page.kind === "rows" && page.after ? [[page.after, decode(rowsCursorSchema, page.after)] as const] : [])));
  const view = await viewOf(db, request, [...cursors.values()][0]?.r);
  const pages: ListRowsPage[] = [];
  const groups: ListGroupPage[] = [];
  // Side by side, then back in the order asked.
  const results = await Promise.all(
    request.pages.map(async (page): Promise<ListRowsPage | ListGroupPage> => {
      if (page.kind === "rows") {
        const rows = await readRows(db, view, { group: page.group, after: page.after ? cursors.get(page.after) : undefined, size: page.size });
        return { ...rows, start: page.after ?? null };
      }
      if (!view.groupBy) throw new ListCursorError("This list isn't grouped. Load the list again.");
      return readGroups(db, view, decode(groupsCursorSchema, page.after));
    }),
  );
  for (const result of results) {
    if ("rows" in result) pages.push(result);
    else groups.push(result);
  }
  return { pages, groups };
}

/** The order's keys the other way round: afterRow with these gives the rows before. */
const reversed = (keys: readonly SortKey[]): SortKey[] => keys.map((key) => ({ ...key, desc: !key.desc }));

/**
 * POST /api/list/reveal: where the selected item's row is in the list a request describes, its
 * group and how many rows come before it there, so the list can load up to it and go there; or
 * why the list doesn't show it. Throws a ZodError when the request isn't valid.
 */
export async function revealInList(db: Db, input: ListRevealRequest): Promise<ListReveal> {
  const request = listRevealRequestSchema.parse(input);
  const view = await viewOf(db, request);
  const { itemId } = request;
  const missing = (reason: string): ListReveal => ({ found: false, reason });
  const filtered = "The filters leave it out of this view. The graph, or other filters, show it.";
  const found = (group: string, index: number): ListReveal =>
    index >= LIST_ROW_LIMIT
      ? missing(`It's past the first ${LIST_ROW_LIMIT.toLocaleString("en")} rows${view.groupBy ? " of its group" : ""}, as far as the list loads. Filter or sort to bring it closer.`)
      : { found: true, group: view.groupBy ? group : null, index };

  // A drafted item is where its drafted values put it: first in its group when they move it there.
  const drafted = view.drafted.shown.get(itemId);
  if (view.drafted.stored.has(itemId) && !drafted) return missing("Its drafts take it out of this view's filters.");
  const group = drafted ? draftedGroup(view, drafted) : undefined;
  if (drafted && group) {
    const { arrivals } = draftsFor(view, group);
    const arriving = arrivals.findIndex((item) => item.id === itemId);
    if (arriving >= 0) return found(group, arriving);
  }

  // A stored row: the rows before it in the order, in its group, under the drafts that arrive there.
  const keyColumns = Object.fromEntries(view.keys.map((key, index) => [`s${index}`, sql<string>`(${key.expr})::text`]));
  const [row] = await db
    .select({ group: view.groupBy ? sql<string | null>`(${GROUP_KEYS[view.groupBy].expr})` : sql<string | null>`NULL`, ...keyColumns })
    .from(w)
    .leftJoin(people, eq(people.id, w.assigneeId))
    .leftJoin(sprints, eq(sprints.id, w.sprintId))
    .where(and(eq(w.id, itemId), view.match));
  if (!row) {
    if (isTempId(itemId)) return missing(view.plan.includeDrafts ? "It's a drafted item the filters leave out." : "It's a drafted item, and drafts are hidden: show them in the Filter menu.");
    const [stored] = await db.select({ status: w.status }).from(w).where(eq(w.id, itemId));
    return missing(!stored || stored.status === "removed" ? "It isn't in Jira, Azure DevOps or GitHub any more, as of the last sync." : filtered);
  }
  const at = group ?? (view.groupBy ? groupKeyOf(row.group) : ALL);
  const values = view.keys.map((_, index) => String((row as Record<string, unknown>)[`s${index}`]));
  // Counted only as far as the list loads, with the first key's bound in front as a page has it, so a row far down costs no more than the last page there.
  const earlier = db
    .select({ id: w.id })
    .from(w)
    .leftJoin(people, eq(people.id, w.assigneeId))
    .leftJoin(sprints, eq(sprints.id, w.sprintId))
    .where(and(view.match, view.groupBy ? groupWhere(view.groupBy, at) : undefined, afterRow(reversed(view.keys), values)))
    .limit(LIST_ROW_LIMIT)
    .as("earlier");
  const [counted] = await db.select({ before: sql<number>`count(*)::int` }).from(earlier);
  return found(at, draftsFor(view, at).arrivals.length + (counted?.before ?? 0));
}
