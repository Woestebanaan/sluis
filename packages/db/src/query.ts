/**
 * Runs a Query against the database. compileQuery in packages/core fills in the
 * defaults; this renders the result to SQL, including the `around` traversal,
 * and overlays open drafts when asked.
 *
 * filtersOf is the one place a view's filters become SQL: the flat fields, the `where` tree
 * (PLAN.md M22) and the exceptions (`also`, PLAN.md M21). The graph, the board, the list and
 * the search all go through it, with what a request looks up once for all its queries
 * (`FilterIds`: the neighborhood, the drafted items, the items with possible duplicates), which
 * viewFiltersOf reads for each of them.
 */
import {
  compileQuery,
  draftEdgeChanges,
  draftedItemIds,
  externalIdInText,
  fullTextSearch,
  titleSearchTerms,
  isTempId,
  matchesQuery,
  overlayDrafts,
  SUGGESTED_VERDICTS,
  UNJUDGED_SUGGESTION_SCORE,
  type CompiledQuery,
  type Condition,
  type DayComparison,
  type Draft,
  type DraftEdgeChanges,
  type DraftTarget,
  type ItemFacts,
  type OverlaidRelation,
  type OverlaidItem,
  type Person,
  type Query,
  type Relation,
  type Source,
  type SprintRef,
  type StatusCategory,
  type Where,
  UNASSIGNED,
  personById,
  byConnectionOrder,
} from "@planner/core";
import { and, arrayContains, arrayOverlaps, desc, asc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { Db } from "./client";
import { rowToDraft, rowToRelation, rowToItem } from "./mapping";
import { rowsOf } from "./raw";
import { drafts, localLinks, people, relations, sprints, workItemTypes, workItems } from "./schema";

export interface QueryResult {
  items: OverlaidItem[];
  /** Every link touching a returned item. */
  relations: OverlaidRelation[];
  /** More items matched than the limit, so some were left out. */
  truncated: boolean;
}

export interface RunQueryOptions {
  /** Leaves descriptions out, for views that don't show them. They can be long. */
  omitDescription?: boolean;
}

/**
 * A sprint's start or end as a day. Azure DevOps keeps an iteration's dates as midnight UTC of
 * the day meant, and Jira's sprints start and end during the day, so the UTC day is the day.
 */
const sprintDay = (column: typeof sprints.start) => sql<string | null>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

const itemColumns = {
  id: workItems.id,
  source: workItems.source,
  connection: workItems.connection,
  project: workItems.project,
  externalId: workItems.externalId,
  url: workItems.url,
  kind: workItems.kind,
  type: workItems.type,
  title: workItems.title,
  description: workItems.description,
  status: workItems.status,
  state: workItems.state,
  parentId: workItems.parentId,
  assigneeId: workItems.assigneeId,
  priority: workItems.priority,
  sprintId: workItems.sprintId,
  rank: workItems.rank,
  labels: workItems.labels,
  points: workItems.points,
  remainingHours: workItems.remainingHours,
  startDate: workItems.startDate,
  endDate: workItems.endDate,
  createdAt: workItems.createdAt,
  updatedAt: workItems.updatedAt,
  revision: workItems.revision,
  assigneeName: people.name,
  sprintName: sprints.name,
  sprintStart: sprintDay(sprints.start),
  sprintEnd: sprintDay(sprints.end),
};

/**
 * Planned items (PLAN.md M20): a date of their own, or a sprint that has both of its dates. As
 * isPlanned in packages/core decides for an item a draft changed.
 */
export const plannedFilter = (): SQL =>
  sql`(${workItems.startDate} IS NOT NULL OR ${workItems.endDate} IS NOT NULL OR ${workItems.sprintId} IN (SELECT id FROM sprints WHERE "start" IS NOT NULL AND "end" IS NOT NULL))`;

/**
 * The first or the last day of an item's bar on the plan chart, as planSpan in packages/core has
 * it: its own dates when it has either (the earlier first, should they be the wrong way round),
 * else its sprint's when that has both. Null for an item that has no such day.
 */
const spanDay = (field: "start" | "end"): SQL => {
  const own = field === "start" ? sql`LEAST(${workItems.startDate}, ${workItems.endDate})` : sql`GREATEST(${workItems.startDate}, ${workItems.endDate})`;
  const one = field === "start" ? workItems.startDate : workItems.endDate;
  const ofSprint = field === "start" ? sql`"start"` : sql`"end"`;
  return sql`(CASE
    WHEN ${workItems.startDate} IS NOT NULL AND ${workItems.endDate} IS NOT NULL THEN ${own}
    WHEN ${workItems.startDate} IS NOT NULL OR ${workItems.endDate} IS NOT NULL THEN ${one}
    ELSE (SELECT (${ofSprint} AT TIME ZONE 'UTC')::date FROM sprints WHERE sprints.id = ${workItems.sprintId} AND "start" IS NOT NULL AND "end" IS NOT NULL)
  END)`;
};

const DAY_COMPARES: Record<DayComparison, SQL> = { "<": sql`<`, "<=": sql`<=`, "=": sql`=`, ">=": sql`>=`, ">": sql`>` };

/** Items with their assignee and sprint names joined on, and the columns of `more` a view reads beside them. */
export const selectItems = <More extends Record<string, PgColumn | SQL> = Record<never, never>>(db: Db, options: RunQueryOptions = {}, more = {} as More) =>
  db
    .select({ ...(options.omitDescription ? { ...itemColumns, description: sql<string | null>`NULL` } : itemColumns), ...more })
    .from(workItems)
    .leftJoin(people, eq(people.id, workItems.assigneeId))
    .leftJoin(sprints, eq(sprints.id, workItems.sprintId));

export const textQuery = (text: string) => sql`websearch_to_tsquery('english', ${fullTextSearch(text)})`;

/** JSON goes in as text, cast on the database side. */
const jsonParam = (value: unknown) => sql`(${JSON.stringify(value)}::text)::jsonb`;

/** Whether a row's own id is what the search asked for, as in "SHOP-14" or "#1207". */
function idMatch(text: string): SQL | undefined {
  const id = externalIdInText(text);
  return id ? sql`lower(${workItems.externalId}) = ${id}` : undefined;
}

/** Text for a LIKE pattern, with its own % and _ taken as they are. */
export const likeText = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

/** A LIKE pattern for text anywhere. */
export const anywhere = (term: string) => `%${likeText(term)}%`;

/**
 * Titles with each word inside them, joined to other words or not: "northgate" finds
 * "NorthGateDock", which full-text search reads as one word. The trigram index makes it quick
 * (work_items_title_trgm_idx). Undefined when no word is long enough to look for (titleSearchTerms).
 */
function titleMatch(text: string): SQL | undefined {
  const terms = titleSearchTerms(text);
  if (!terms) return undefined;
  return and(
    ...terms.include.map((term) => sql`${workItems.title} ILIKE ${anywhere(term)}`),
    ...terms.exclude.map((term) => sql`${workItems.title} NOT ILIKE ${anywhere(term)}`),
  );
}

/** The words as whole words in the title or description, the item's key, or the words inside its title. */
function textFilter(text: string): SQL | undefined {
  return or(sql`${workItems.search} @@ ${textQuery(text)}`, idMatch(text), titleMatch(text));
}

/**
 * Items with any (or all) of the tags, or without tags when `unlabeled`. The overlap and
 * containment operators use the GIN index on labels (work_items_labels_idx).
 */
function labelsFilter(plan: CompiledQuery): SQL | undefined {
  const tagged = plan.labels && (plan.labelsMatch === "all" ? arrayContains(workItems.labels, plan.labels) : arrayOverlaps(workItems.labels, plan.labels));
  return or(tagged, plan.unlabeled ? sql`cardinality(${workItems.labels}) = 0` : undefined);
}

/** People's ids, and UNASSIGNED for items without an assignee. */
function assigneeFilter(ids: readonly string[]): SQL | undefined {
  const people = ids.filter((id) => id !== UNASSIGNED);
  return or(people.length > 0 ? inArray(workItems.assigneeId, people) : undefined, ids.includes(UNASSIGNED) ? isNull(workItems.assigneeId) : undefined);
}

const DEFAULT_STATUS = new Set(["todo", "in_progress", "done"]);

/**
 * Whether the plan asks for anything beyond the default statuses. Without filters, "todo, in
 * progress or done" is "not removed", which the views' partial indexes answer alone. A new
 * filter on the plan belongs here and in filtersOf.
 */
function isFiltered(plan: CompiledQuery): boolean {
  const statusFiltered = plan.status.length !== DEFAULT_STATUS.size || plan.status.some((status) => !DEFAULT_STATUS.has(status));
  return (
    statusFiltered ||
    plan.drafted ||
    plan.unlabeled ||
    plan.planned ||
    plan.duplicates !== undefined ||
    [plan.sources, plan.connections, plan.projects, plan.kinds, plan.assigneeIds, plan.sprintIds, plan.labels, plan.text, plan.parentId, plan.around, plan.updatedSince, plan.where].some((value) => value !== undefined)
  );
}

/** The stored items among those open drafts touch: draft items aren't in the table, the overlay adds them. */
const draftedFilter = (draftedIds: ReadonlySet<string>): SQL => {
  const stored = [...draftedIds].filter((id) => !isTempId(id));
  return stored.length > 0 ? inArray(workItems.id, stored) : sql`false`;
};

/** Every blocking link, the tools' and the ones this app keeps between them, as (from_id, to_id). */
const BLOCKS_LINKS = sql`(SELECT from_id, to_id FROM relations WHERE type = 'blocks' UNION ALL SELECT from_id, to_id FROM local_links WHERE type = 'blocks')`;

/**
 * Blocked items: an item that isn't done blocks it, as openBlockers in packages/core says for the
 * details ("Blocked by 1 open item"). A list of ids from the links, so it costs by how many
 * blocking links there are, not by how many items.
 */
const blockedFilter = (): SQL =>
  sql`${workItems.id} IN (SELECT link.to_id FROM ${BLOCKS_LINKS} AS link JOIN work_items AS blocker ON blocker.id = link.from_id WHERE blocker.status NOT IN ('done', 'removed'))`;

/** Blocking items: not done themselves, and blocking an item that isn't done. */
const blockingFilter = (): SQL =>
  sql`(${workItems.status} NOT IN ('done', 'removed') AND ${workItems.id} IN (SELECT link.from_id FROM ${BLOCKS_LINKS} AS link JOIN work_items AS held ON held.id = link.to_id WHERE held.status NOT IN ('done', 'removed')))`;

/** A pair a scan kept that shows as a suggestion, as isSuggestion in duplicate-store.ts says for the details. */
const SUGGESTED_PAIR = sql`status = 'candidate' AND decision IS NULL AND (verdict IN (${sql.join(
  SUGGESTED_VERDICTS.map((verdict) => sql`${verdict}`),
  sql`, `,
)}) OR (verdict IS NULL AND score >= ${UNJUDGED_SUGGESTION_SCORE}))`;

/**
 * Items with a possible duplicate I haven't decided on (the query's `duplicates`), as their
 * details suggest it: a suggested pair whose other item is still in its tool. A list of ids from
 * the pairs, so it costs by how many pairs scans kept, not by how many items.
 */
export const duplicatesFilter = (): SQL =>
  sql`${workItems.id} IN (SELECT pair.item_id FROM (SELECT a_id AS item_id, b_id AS other_id FROM duplicate_candidates WHERE ${SUGGESTED_PAIR} UNION ALL SELECT b_id, a_id FROM duplicate_candidates WHERE ${SUGGESTED_PAIR}) AS pair JOIN work_items AS other ON other.id = pair.other_id WHERE other.status <> 'removed' AND other.removed_at IS NULL)`;

/**
 * The ids of the items with a possible duplicate I haven't decided on, as duplicatesFilter finds
 * them, read once for a request that filters by them (plan.usesDuplicates), so each of its queries
 * checks a list instead: the board asks about a hundred (docs/notes/duplicate-scan.md, "The
 * filter"). Undefined when the plan doesn't ask.
 */
export async function possibleDuplicateIds(db: Db, plan: CompiledQuery): Promise<string[] | undefined> {
  if (!plan.usesDuplicates) return undefined;
  const rows = await rowsOf<{ id: string }>(db, sql`SELECT ${workItems.id} AS id FROM ${workItems} WHERE ${duplicatesFilter()}`);
  return rows.map((row) => row.id);
}

/** The query's `duplicates`, from the ids a request read once when it has them, else looked up in the query. */
const hasDuplicates = (ids: readonly string[] | undefined): SQL => (ids ? sql`${workItems.id} = ANY(${sql.param(ids)}::text[])` : duplicatesFilter());

const NO_FACTS: ItemFacts = { blocked: new Set(), blocking: new Set(), duplicates: new Set() };

/**
 * Which of these items are blocked, which block others and which have possible duplicates, for a
 * check in memory (matchesQuery): an item a draft changed is checked there, and its links and
 * pairs aren't on it. Undefined when the plan doesn't ask (plan.usesFacts), so nothing is read for it.
 */
export async function factsAmong(db: Db, plan: CompiledQuery, ids: readonly string[]): Promise<ItemFacts | undefined> {
  if (!plan.usesFacts) return undefined;
  const stored = ids.filter((id) => !isTempId(id));
  if (stored.length === 0) return NO_FACTS;
  const rows = await db
    .select({ id: workItems.id, blocked: sql<boolean>`${blockedFilter()}`, blocking: sql<boolean>`${blockingFilter()}`, duplicates: sql<boolean>`${duplicatesFilter()}` })
    .from(workItems)
    .where(inArray(workItems.id, stored));
  const which = (fact: "blocked" | "blocking" | "duplicates") => new Set(rows.filter((row) => row[fact]).map((row) => row.id));
  return { blocked: which("blocked"), blocking: which("blocking"), duplicates: which("duplicates") };
}

/**
 * Ids a request looked up once for its filters, so each of its queries reads a list instead of
 * looking again.
 */
export interface FilterIds {
  /** plan.around's neighborhood (neighborhood). */
  around?: ReadonlySet<string> | undefined;
  /** The items open drafts change (draftedItemIds), for `drafted`. */
  drafted?: ReadonlySet<string> | undefined;
  /** The items with possible duplicates (possibleDuplicateIds), for `duplicates`. Without them, each query looks them up itself. */
  duplicates?: readonly string[] | undefined;
}

const NO_IDS = new Set<string>();

/** One condition of `where`, as conditionMatches in packages/core says it in memory. */
function conditionFilter(condition: Condition, ids: FilterIds): SQL {
  if ("empty" in condition) {
    if (condition.field === "assignee") return isNull(workItems.assigneeId);
    if (condition.field === "sprint") return isNull(workItems.sprintId);
    if (condition.field === "tag") return sql`cardinality(${workItems.labels}) = 0`;
    if (condition.field === "start" || condition.field === "end") return sql`${spanDay(condition.field)} IS NULL`;
    return isNull(workItems.parentId);
  }
  if ("day" in condition) return sql`${spanDay(condition.field)} ${DAY_COMPARES[condition.compare]} ${condition.day}::date`;
  if ("has" in condition) return textFilter(condition.has) ?? sql`false`;
  if ("since" in condition) return gte(workItems.updatedAt, new Date(condition.since));
  if ("before" in condition) return lt(workItems.updatedAt, new Date(condition.before));
  if ("is" in condition) {
    if (condition.field === "drafted") return draftedFilter(ids.drafted ?? NO_IDS);
    if (condition.field === "planned") return plannedFilter();
    if (condition.field === "duplicates") return hasDuplicates(ids.duplicates);
    return condition.field === "blocked" ? blockedFilter() : blockingFilter();
  }
  switch (condition.field) {
    case "tool":
      return inArray(workItems.source, condition.in);
    case "connection":
      return inArray(workItems.connection, condition.in);
    case "project":
      return inArray(workItems.project, condition.in);
    case "kind":
      return inArray(workItems.kind, condition.in);
    case "status":
      return inArray(workItems.status, condition.in);
    case "assignee":
      return assigneeFilter(condition.in) ?? sql`false`;
    case "sprint":
      return inArray(workItems.sprintId, condition.in);
    case "tag":
      return arrayOverlaps(workItems.labels, condition.in);
    case "id":
      return inArray(workItems.id, condition.in);
    case "parent":
      return inArray(workItems.parentId, condition.in);
  }
}

/**
 * A `where` as SQL. `not` holds wherever the condition doesn't, an empty field included: SQL's
 * own NOT would leave out an item without an assignee from "assignee not in (…)", and the check
 * in memory (whereMatches) wouldn't.
 */
function whereFilter(where: Where, ids: FilterIds): SQL {
  if ("and" in where) return and(...where.and.map((part) => whereFilter(part, ids)))!;
  if ("or" in where) return or(...where.or.map((part) => whereFilter(part, ids)))!;
  if ("not" in where) return sql`(${whereFilter(where.not, ids)}) IS NOT TRUE`;
  return conditionFilter(where, ids);
}

/**
 * The plan's own filters as one SQL condition, exceptions and `parentId` aside: the flat fields
 * and `where`, with the ids the request looked up once (FilterIds). Undefined when nothing
 * filters, which only a plan that asks for every status can be.
 */
export function ownFiltersOf(plan: CompiledQuery, ids: FilterIds = {}): SQL | undefined {
  const draftedIds = ids.drafted ?? NO_IDS;
  const filters: (SQL | undefined)[] = [
    inArray(workItems.status, plan.status),
    plan.sources && inArray(workItems.source, plan.sources),
    plan.connections && inArray(workItems.connection, plan.connections),
    plan.projects && inArray(workItems.project, plan.projects),
    plan.kinds && inArray(workItems.kind, plan.kinds),
    plan.assigneeIds && assigneeFilter(plan.assigneeIds),
    plan.sprintIds && inArray(workItems.sprintId, plan.sprintIds),
    plan.labels || plan.unlabeled ? labelsFilter(plan) : undefined,
    plan.updatedSince !== undefined ? gte(workItems.updatedAt, new Date(plan.updatedSince)) : undefined,
    plan.text ? textFilter(plan.text) : undefined,
    ids.around && inArray(workItems.id, [...ids.around]),
    plan.drafted ? draftedFilter(draftedIds) : undefined,
    plan.planned ? plannedFilter() : undefined,
    plan.duplicates === true ? hasDuplicates(ids.duplicates) : plan.duplicates === false ? sql`(${hasDuplicates(ids.duplicates)}) IS NOT TRUE` : undefined,
    plan.where ? whereFilter(plan.where, ids) : undefined,
  ];
  return and(...filters);
}

/**
 * The plan's exceptions as SQL (PLAN.md M21): the items named, and the children of the items
 * and graph groups named, by their place in the stored tree (`tree_parent`, which is a group's id
 * for an item without a parent). Never a removed item. Undefined without exceptions.
 */
function exceptionsOf(plan: CompiledQuery): SQL | undefined {
  if (!plan.also) return undefined;
  const { ids, childrenOf } = plan.also;
  return and(sql`${workItems.status} <> 'removed'`, or(ids.length > 0 ? inArray(workItems.id, ids) : undefined, childrenOf.length > 0 ? inArray(workItems.treeParent, childrenOf) : undefined));
}

/**
 * What a plan shows, as one SQL condition: the items that pass its filters, or are exceptions.
 * `parentId` holds for both. `ids`: what the request looked up once (FilterIds); draft items
 * aren't in the table, the overlay adds them.
 */
export function filtersOf(plan: CompiledQuery, ids: FilterIds = {}): SQL | undefined {
  const own = ownFiltersOf(plan, ids);
  const exceptions = exceptionsOf(plan);
  return and(plan.parentId !== undefined ? eq(workItems.parentId, plan.parentId) : undefined, exceptions ? or(own, exceptions) : own);
}

const NO_EDGE_CHANGES: DraftEdgeChanges = { added: [], removed: [], reparented: [] };

/**
 * The ids within `depth` steps of an item, following links in either direction.
 *
 * A step never passes through a removed item: it's gone from the tool, and its
 * old links shouldn't connect two items that are still there. Unjudged and
 * judged-similar duplicate suggestions count as links; decided pairs don't,
 * because a confirmed pair has a real "duplicates" link instead.
 */
export async function neighborhood(
  db: Db,
  around: NonNullable<CompiledQuery["around"]>,
  changes: DraftEdgeChanges = NO_EDGE_CHANGES,
): Promise<Set<string>> {
  const types = sql.join(
    around.links.map((type) => sql`${type}`),
    sql`, `,
  );
  const rows = await db
    .select({ id: sql<string>`neighborhood.id` })
    .from(
      sql`(
        WITH RECURSIVE
          draft_added AS (SELECT * FROM jsonb_to_recordset(${jsonParam(changes.added)}) AS x(a text, b text, type text)),
          draft_removed AS (SELECT * FROM jsonb_to_recordset(${jsonParam(changes.removed)}) AS x(a text, b text, type text)),
          reparented AS (SELECT value AS id FROM jsonb_array_elements_text(${jsonParam(changes.reparented)})),
          gone AS (SELECT id FROM work_items WHERE status = 'removed'),
          stored(a, b, type) AS (
            SELECT parent_id, id, 'parent'::text FROM work_items
              WHERE parent_id IS NOT NULL AND id NOT IN (SELECT id FROM reparented)
            UNION ALL
            SELECT from_id, to_id, type FROM relations WHERE type <> 'link'
            UNION ALL
            SELECT from_id, to_id, type FROM local_links WHERE type <> 'link'
            UNION ALL
            SELECT a_id, b_id, 'possible-duplicate'::text FROM duplicate_candidates
              WHERE decision IS NULL AND (verdict IS NULL OR verdict IN ('duplicate', 'overlap'))
          ),
          edges(a, b) AS (
            SELECT a, b FROM stored s
              WHERE s.type IN (${types})
                AND NOT EXISTS (
                  SELECT 1 FROM draft_removed r
                  WHERE r.type = s.type AND ((r.a = s.a AND r.b = s.b) OR (r.a = s.b AND r.b = s.a))
                )
            UNION ALL
            SELECT a, b FROM draft_added d WHERE d.type IN (${types})
          ),
          steps(a, b) AS (SELECT a, b FROM edges UNION SELECT b, a FROM edges),
          walk(id, depth) AS (
            SELECT ${around.id}::text, 0
            UNION
            SELECT steps.b, walk.depth + 1
              FROM walk JOIN steps ON steps.a = walk.id
              WHERE walk.depth < ${around.depth} AND steps.b NOT IN (SELECT id FROM gone)
          )
        SELECT DISTINCT id FROM walk
      ) AS neighborhood`,
    );
  return new Set(rows.map((row) => row.id));
}

/** Active open drafts, oldest first. */
export async function loadOpenDrafts(db: Db): Promise<Draft[]> {
  const rows = await db
    .select()
    .from(drafts)
    .where(eq(drafts.state, "open"))
    .orderBy(asc(drafts.createdAt), asc(drafts.id));
  return rows.map(rowToDraft);
}

/** The tools' links and the ones this app keeps between them, where `ends` holds for a link's two ends. */
async function loadLinks(db: Db, itemIds: string[], ends: typeof or): Promise<Relation[]> {
  const [native, local] = await Promise.all([
    db
      .select()
      .from(relations)
      .where(ends(inArray(relations.fromId, itemIds), inArray(relations.toId, itemIds)))
      .orderBy(asc(relations.id)),
    db
      .select()
      .from(localLinks)
      .where(ends(inArray(localLinks.fromId, itemIds), inArray(localLinks.toId, itemIds)))
      .orderBy(asc(localLinks.id)),
  ]);
  return [...native, ...local].map(rowToRelation);
}

/** Every link that touches one of `itemIds`. */
export const loadRelations = async (db: Db, itemIds: string[]): Promise<Relation[]> => (itemIds.length === 0 ? [] : loadLinks(db, itemIds, or));

/** The links with both ends among `itemIds`: the graph's lines between the cards it shows. */
export const loadRelationsBetween = async (db: Db, itemIds: string[]): Promise<Relation[]> => (itemIds.length < 2 ? [] : loadLinks(db, itemIds, and));

/** What a request reads once, before the queries of its view. */
interface ViewFilters {
  plan: CompiledQuery;
  /** The open drafts, with "Show drafts" or a filter on drafted items. None without. */
  open: Draft[];
  /** What filtersOf looks its ids up in: the neighborhood (with the links the open drafts add and remove), the drafted items and the items with possible duplicates. */
  ids: FilterIds & { drafted: ReadonlySet<string> };
  /** Anything beyond the default statuses (isFiltered). */
  filtered: boolean;
}

/**
 * A view's query, compiled, with what its filters need looked up once: the graph, the board,
 * the list and the search all start here. Throws a ZodError when `query` isn't valid.
 */
export async function viewFiltersOf(db: Db, query: unknown): Promise<ViewFilters> {
  const plan = compileQuery(query as Query);
  const open = plan.includeDrafts ? await loadOpenDrafts(db) : [];
  const around = plan.around ? await neighborhood(db, plan.around, draftEdgeChanges(open)) : undefined;
  return { plan, open, ids: { around, drafted: draftedItemIds(open), duplicates: await possibleDuplicateIds(db, plan) }, filtered: isFiltered(plan) };
}

/** The projects whose states an overlay needs: the drafted items' own, and where new items go. Each by its tool and key, in every connection that has one. */
function overlayProjects(scope: OverlayScope): { system: Source; project: string }[] {
  const keys = new Map<string, { system: Source; project: string }>();
  const add = (system: Source, project: string) => keys.set(`${system}|${project}`, { system, project });
  for (const item of scope.items) add(item.source.system, item.source.project);
  for (const draft of scope.drafts) {
    if (draft.op.kind === "create") add(draft.op.target.system, draft.op.target.project);
  }
  return [...keys.values()];
}

export interface OverlayScope {
  /** The items the drafts will be laid over. */
  items: readonly { source: { system: Source; project: string } }[];
  /** The drafts, for the projects new items go to. */
  drafts: readonly Draft[];
}

/**
 * Names and state categories for draft values, which only hold ids and state names. Views and a
 * draft item's details use it. A state's category comes with each synced item, so it's learned
 * from those, in the projects of `scope` only: reading every item's states took a quarter of a
 * second at a million items. A type's kind, for a drafted type, comes from the types the sync read.
 */
export async function overlayContext(db: Db, scope: OverlayScope) {
  const projects = overlayProjects(scope);
  const [peopleRows, sprintRows, stateRows, typeRows] = await Promise.all([
    db.select({ id: people.id, name: people.name }).from(people),
    db.select({ id: sprints.id, name: sprints.name }).from(sprints),
    projects.length > 0
      ? db
          .selectDistinct({ system: workItems.source, connection: workItems.connection, project: workItems.project, type: workItems.type, state: workItems.state, status: workItems.status })
          .from(workItems)
          .where(or(...projects.map((p) => and(eq(workItems.source, p.system), eq(workItems.project, p.project)))))
      : [],
    projects.length > 0
      ? db
          .select({ system: workItemTypes.source, connection: workItemTypes.connection, project: workItemTypes.project, type: workItemTypes.name, kind: workItemTypes.kind })
          .from(workItemTypes)
          .where(or(...projects.map((p) => and(eq(workItemTypes.source, p.system), eq(workItemTypes.project, p.project)))))
      : [],
  ]);
  // First for the exact type, then for any type in the project unless the types disagree on it.
  // Two connections of a tool can each have a project of one key, so each row counts for its own. A target
  // that says no connection (a draft from before) is of the first of its tool's that has the project.
  const first = new Map<string, string>();
  for (const row of [...stateRows, ...typeRows]) {
    const key = `${row.system}|${row.project}`;
    const seen = first.get(key);
    if (seen === undefined || byConnectionOrder(row.system, row.connection, seen) < 0) first.set(key, row.connection);
  }
  const connectionOf = (t: DraftTarget) => t.connection ?? first.get(`${t.system}|${t.project}`) ?? "";
  const exactKey = (t: DraftTarget, state: string) => `${connectionOf(t)}|${t.project}|${t.type}|${state}`;
  const projectKey = (t: DraftTarget, state: string) => `${connectionOf(t)}|${t.project}|${state}`;
  const exact = new Map<string, StatusCategory>();
  const inProject = new Map<string, StatusCategory | "conflict">();
  for (const row of stateRows) {
    if (row.status === "removed") continue;
    exact.set(exactKey(row, row.state), row.status);
    const key = projectKey(row, row.state);
    const seen = inProject.get(key);
    inProject.set(key, seen === undefined || seen === row.status ? row.status : "conflict");
  }
  const projectCategory = (target: DraftTarget, state: string) => {
    const found = inProject.get(projectKey(target, state));
    return found === "conflict" ? undefined : found;
  };
  const typeKey = (t: DraftTarget) => `${connectionOf(t)}|${t.project}|${t.type}`;
  const kinds = new Map(typeRows.map((row) => [typeKey(row), row.kind]));
  return {
    people: new Map<string, Person>(peopleRows.map((p) => [p.id, personById(p.id, p.name)])),
    sprints: new Map<string, SprintRef>(sprintRows.map((s) => [s.id, s])),
    statusOfState: (target: DraftTarget, state: string) => exact.get(exactKey(target, state)) ?? projectCategory(target, state),
    kindOfType: (target: DraftTarget) => kinds.get(typeKey(target)),
  };
}

/** Runs a query. Throws a ZodError when `query` isn't valid. */
export async function runQuery(db: Db, query: Query, options: RunQueryOptions = {}): Promise<QueryResult> {
  const { plan, open, ids: filterIds } = await viewFiltersOf(db, query);
  const { around: aroundIds, drafted: touched } = filterIds;

  // An item's own id comes first, whatever the text ranks.
  const byId = plan.text ? idMatch(plan.text) : undefined;
  const order = plan.text
    ? [
        ...(byId ? [desc(byId)] : []),
        desc(sql`ts_rank(${workItems.search}, ${textQuery(plan.text)})`),
        desc(workItems.updatedAt),
        asc(workItems.id),
      ]
    : [desc(workItems.updatedAt), asc(workItems.id)];

  // A draft can move any touched item out of the results, so fetch enough to still fill the
  // limit, and one more to tell whether anything was left out. The overlay reads descriptions.
  const matched = await selectItems(db, plan.includeDrafts ? {} : options)
    .where(filtersOf(plan, filterIds))
    .orderBy(...order)
    .limit(plan.limit + touched.size + 1);
  const matchedIds = new Set(matched.map((row) => row.id));

  if (!plan.includeDrafts || open.length === 0) {
    const items = matched.slice(0, plan.limit).map(rowToItem);
    return {
      items,
      relations: await loadRelations(db, items.map((item) => item.id)),
      truncated: matched.length > plan.limit,
    };
  }

  // Drafted items count too, even if the database wouldn't match them as they stand.
  const missing = [...touched].filter((id) => !matchedIds.has(id));
  const extra = missing.length > 0 ? await selectItems(db).where(inArray(workItems.id, missing)) : [];
  const snapshot = [...matched, ...extra].map(rowToItem);
  const overlay = overlayDrafts(
    { items: snapshot, relations: await loadRelations(db, snapshot.map((item) => item.id)) },
    open,
    await overlayContext(db, { items: snapshot, drafts: open }),
  );

  // The database already vouched for matched items no draft changed. The rest get checked here.
  const facts = await factsAmong(db, plan, overlay.items.map((item) => item.id));
  const keep = overlay.items.filter((item) => {
    const vouched = matchedIds.has(item.id) && !item.draft?.changed.length && !item.draft?.isNew;
    return vouched || matchesQuery(item, plan, aroundIds, facts);
  });

  // Items that only match because of a draft come first: they're what's being worked on.
  const rank = new Map(matched.map((row, index) => [row.id, index]));
  keep.sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
  const items = keep.slice(0, plan.limit);

  const ids = new Set(items.map((item) => item.id));
  return {
    items,
    relations: overlay.relations.filter((r) => ids.has(r.from) || ids.has(r.to)),
    truncated: keep.length > plan.limit,
  };
}
