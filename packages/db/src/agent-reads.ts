/**
 * What the api's internal port gives the agent (PLAN.md section 9, "Internal routes"):
 * compact rows, counts per group, one item with its links, a neighborhood, possible duplicates,
 * the drafts that wait and the catalog for its system prompt. Reads only. Drafts the agent
 * proposes go through saveDrafts (draft-store.ts), like mine.
 */
import {
  idConnectionsOf,
  AGENT_COMMENT_COUNT,
  AGENT_COMMENT_LIMIT,
  AGENT_DESCRIPTION_LIMIT,
  AGENT_DRAFT_LIMIT,
  AGENT_ROW_LIMIT,
  compileQuery,
  draftedItemIds,
  isTempId,
  itemRef,
  pairScope,
  peopleWhoAreMe,
  planSpan,
  PRIORITY_LABELS,
  draftSubject,
  namedItemIds,
  type AgentDraftList,
  type AgentMeta,
  type AgentQueryResponse,
  type CompactCandidate,
  type CompactItem,
  type CompactRow,
  type ItemDetail,
  type CountGroup,
  type CountMeasure,
  type CountResponse,
  type Priority,
  type Query,
  type QueryNames,
  type TraverseRequest,
  type TraverseResponse,
  type ViewCount,
  type ViewItem,
  type WorkItem,
} from "@planner/core";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { readLookups, toDraftRow } from "./activity";
import type { Db } from "./client";
import { listDrafts } from "./draft-store";
import { readDraftItemDetail, readItemDetail } from "./items";
import { rowToItem } from "./mapping";
import { filtersOf, loadOpenDrafts, neighborhood, possibleDuplicateIds, runQuery, selectItems } from "./query";
import { rowsOf } from "./raw";
import { people, sprints, workItems } from "./schema";
import { readMeta } from "./meta";
import { isSuggestion, readItemCandidates } from "./duplicate-store";

function compactRow(item: WorkItem | ViewItem): CompactRow {
  const draft = (item as ViewItem).draft;
  // Its sprint's days when it has none of its own: that's where the plan chart draws it, and what `end` in a where compares.
  const ofSprint = item.startDate || item.endDate ? undefined : planSpan(item);
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    state: item.source.state,
    status: item.status,
    project: item.source.project,
    type: item.source.type,
    ...(item.assignee ? { assignee: item.assignee.name } : {}),
    ...(item.parentId ? { parentId: item.parentId } : {}),
    ...(item.startDate ? { startDate: item.startDate } : {}),
    ...(item.endDate ? { endDate: item.endDate } : {}),
    ...(ofSprint?.start && ofSprint.end ? { startDate: ofSprint.start, endDate: ofSprint.end, datesFrom: "sprint" as const } : {}),
    ...(draft?.isNew ? { draft: true } : {}),
  };
}

/** POST /internal/query: the query, cut to rows the model can read. Open drafts count when the query asks. */
export async function agentQuery(db: Db, query: Query): Promise<AgentQueryResponse> {
  const limit = Math.min(query.limit ?? AGENT_ROW_LIMIT, AGENT_ROW_LIMIT);
  const result = await runQuery(db, { ...query, limit }, { omitDescription: true });
  return { rows: result.items.map(compactRow), truncated: result.truncated };
}

const trim = (text: string | undefined, limit: number) => (text && text.length > limit ? `${text.slice(0, limit)}…` : text);

/**
 * GET /internal/items/:id. Null when no such item was ever synced. A draft item (new:…) is read
 * from the draft that makes it, as the details show it, so the agent can look at what it's asked
 * to improve; once that draft is applied, it's the item it became.
 */
export async function agentItem(db: Db, id: string): Promise<CompactItem | null> {
  const detail = isTempId(id) ? await readDraftItemDetail(db, id) : await readItemDetail(db, id);
  return detail ? compactItemOf(db, detail) : null;
}

/**
 * An item's details as the agent reads one item. `item`: the item to say, which is the stored
 * one unless a field's agent is given it as the details show it, with what's drafted
 * (field-presses.ts).
 */
export async function compactItemOf(db: Db, detail: ItemDetail, item: WorkItem = detail.item): Promise<CompactItem> {
  const { linked, relations } = detail;
  const titles = new Map(linked.map((other) => [other.id, other.title]));
  const parent = item.parentId ? linked.find((other) => other.id === item.parentId) : undefined;
  const description = trim(item.description?.trim(), AGENT_DESCRIPTION_LIMIT);
  const open = (await loadOpenDrafts(db)).filter((draft) => detail.drafts.some((row) => row.id === draft.id));
  const names = await readLookups(db);
  // The other end of each "blocks" link, with where it stands: what blocks it, and what it blocks.
  const ends = new Map(linked.map((other) => [other.id, other]));
  const blockEnds = (blockedBy: boolean) =>
    relations
      .filter((relation) => relation.type === "blocks" && (blockedBy ? relation.to : relation.from) === item.id)
      .map((relation) => {
        const id = blockedBy ? relation.from : relation.to;
        const other = ends.get(id);
        return {
          id,
          ...(other ? { title: other.title, state: other.source.state, status: other.status } : {}),
          ...(relation.source.system === "app" ? { local: true } : {}),
          ...(relation.comment ? { comment: relation.comment } : {}),
        };
      });
  const blockedBy = blockEnds(true);
  const blocks = blockEnds(false);
  return {
    ...compactRow(item),
    url: item.source.url,
    system: item.source.system,
    ...(description ? { description } : {}),
    ...(item.priority ? { priority: item.priority } : {}),
    ...(item.sprint ? { sprint: item.sprint.name } : {}),
    ...(item.estimate?.points !== undefined ? { points: item.estimate.points } : {}),
    labels: item.labels,
    revision: item.source.revision,
    ...(parent ? { parent: { id: parent.id, title: parent.title } } : {}),
    children: linked.filter((other) => other.parentId === item.id && other.status !== "removed").slice(0, 30).map(compactRow),
    // "blocks" links are said in blockedBy and blocks, and only there.
    links: relations.filter((relation) => relation.type !== "blocks").map((relation) => {
      const outgoing = relation.from === item.id;
      const other = outgoing ? relation.to : relation.from;
      const otherTitle = titles.get(other);
      return {
        type: relation.type,
        direction: relation.type === "relates" ? ("both" as const) : outgoing ? ("out" as const) : ("in" as const),
        other,
        ...(otherTitle ? { otherTitle } : {}),
        ...(relation.source.system === "app" ? { local: true } : {}),
        ...(relation.comment ? { comment: relation.comment } : {}),
      };
    }),
    ...(blockedBy.length > 0 ? { blockedBy } : {}),
    ...(blocks.length > 0 ? { blocks } : {}),
    openDrafts: open.map((draft) => {
      const row = toDraftRow(draft, { items: new Map([[item.id, item]]), ...names });
      return { id: row.id, summary: row.summary };
    }),
    comments: detail.comments.slice(-AGENT_COMMENT_COUNT).map((comment) => ({
      ...(comment.author ? { author: comment.author.name } : {}),
      at: comment.createdAt,
      text: trim(comment.body.trim(), AGENT_COMMENT_LIMIT) ?? "",
    })),
    commentCount: detail.comments.length,
  };
}

/**
 * GET /internal/drafts: the drafts that wait for the person (open or failed), oldest first,
 * as the agent reads them. With `itemId`, only those that change it or name it, such as a
 * link to it, or a new item under it.
 */
export async function agentDrafts(db: Db, filter: { itemId?: string } = {}): Promise<AgentDraftList> {
  const { itemId: about } = filter;
  const { drafts: all } = await listDrafts(db);
  const drafts = about ? all.filter((entry) => entry.item?.id === about || (entry.op.kind === "create" && entry.op.tempId === about) || namedItemIds(entry.op).includes(about)) : all;
  return {
    drafts: drafts.slice(0, AGENT_DRAFT_LIMIT).map((entry) => {
      const created = entry.op.kind === "create" ? entry.op : undefined;
      const itemId = entry.item?.id ?? created?.tempId ?? draftSubject(entry.op) ?? undefined;
      const itemTitle = entry.item?.title ?? created?.fields.title;
      return {
        id: entry.id,
        summary: entry.summary,
        state: entry.state,
        ...(entry.error ? { error: entry.error } : {}),
        author: entry.author,
        createdAt: entry.createdAt,
        ...(itemId ? { itemId } : {}),
        ...(itemTitle ? { itemTitle } : {}),
        ...(created ? { newItem: true } : {}),
      };
    }),
    truncated: drafts.length > AGENT_DRAFT_LIMIT,
  };
}

/** POST /internal/traverse: the neighborhood around an item, as nodes and the edges between them. */
export async function agentTraverse(db: Db, request: TraverseRequest): Promise<TraverseResponse> {
  const result = await runQuery(db, { around: { id: request.id, depth: request.depth, ...(request.links ? { links: request.links } : {}) }, limit: 100 }, { omitDescription: true });
  const ids = new Set(result.items.map((item) => item.id));
  const edges: TraverseResponse["edges"] = [];
  for (const item of result.items) if (item.parentId && ids.has(item.parentId)) edges.push({ from: item.parentId, to: item.id, type: "parent" });
  for (const relation of result.relations) {
    if (relation.type === "link" || !ids.has(relation.from) || !ids.has(relation.to)) continue;
    edges.push({ from: relation.from, to: relation.to, type: relation.type });
  }
  return { nodes: result.items.map(compactRow), edges, truncated: result.truncated };
}

/**
 * POST /internal/analyze, after the scan it asked for: the item's pairs as that scan left them,
 * the strongest first. Pairs the judge looked at carry its verdict and reason; pairs I decided
 * carry my decision. Ones the judge or I called different are left out. Null when there's no such item.
 */
export async function agentItemPairs(db: Db, itemId: string): Promise<CompactCandidate[] | null> {
  const [row] = await db.select({ id: workItems.id }).from(workItems).where(eq(workItems.id, itemId));
  if (!row) return null;
  const stored = await readItemCandidates(db, itemId);
  const ids = [...new Set(stored.flatMap((pair) => [pair.aId, pair.bId]))];
  const byId = new Map(ids.length === 0 ? [] : (await selectItems(db, { omitDescription: true }).where(and(isNull(workItems.removedAt), inArray(workItems.id, ids)))).map(rowToItem).map((item) => [item.id, item]));
  const candidates: CompactCandidate[] = [];
  for (const pair of [...stored].sort((x, y) => (y.confidence ?? y.score) - (x.confidence ?? x.score))) {
    const a = byId.get(pair.aId);
    const b = byId.get(pair.bId);
    if (!a || !b || pair.decision === "different" || pair.verdict === "different") continue;
    if (!pair.verdict && !pair.decision && pair.status !== "confirmed" && !isSuggestion(pair)) continue;
    candidates.push({
      pairId: pair.pairId,
      a: { id: a.id, title: a.title },
      b: { id: b.id, title: b.title },
      scope: pair.scope ?? pairScope(a, b),
      ...(pair.verdict ? { verdict: pair.verdict } : {}),
      ...(pair.confidence !== null ? { confidence: pair.confidence } : {}),
      ...(pair.reason && pair.verdict ? { reason: pair.reason } : {}),
      score: pair.score,
      ...(pair.decision ? { decision: pair.decision } : pair.status === "confirmed" ? { decision: "same" as const } : {}),
    });
  }
  return candidates;
}

/**
 * The names the agent's `where` text may use (PLAN.md M22, part 4): every project, person and
 * sprint the sync has, closed sprints too, and who "me" is: `mine`, my person ids from the settings.
 */
export async function agentNames(db: Db, mine: readonly string[] = []): Promise<QueryNames> {
  const meta = await readMeta(db);
  return {
    projects: [...new Set(meta.projects.map((project) => project.key))],
    people: meta.people.map((person) => ({ id: person.id, name: person.name })),
    sprints: meta.sprints.map((sprint) => ({ id: sprint.id, name: sprint.name })),
    me: peopleWhoAreMe(meta.people, mine),
    connections: idConnectionsOf(meta.projects),
  };
}

/** The column each group counts by. Tags are counted an item at a tag (below). */
const GROUP_COLUMNS = {
  assignee: workItems.assigneeId,
  status: workItems.status,
  state: workItems.state,
  kind: workItems.kind,
  type: workItems.type,
  project: workItems.project,
  tool: workItems.source,
  sprint: workItems.sprintId,
  parent: workItems.parentId,
  priority: workItems.priority,
} as const;

const NO_VALUE: Record<CountGroup, string> = {
  assignee: "Unassigned",
  status: "No status",
  state: "No state",
  kind: "No kind",
  type: "No type",
  project: "No project",
  tool: "No tool",
  sprint: "No sprint",
  tag: "No tags",
  parent: "No parent",
  priority: "No priority",
};

export interface CountOptions {
  query: Query;
  groupBy: readonly CountGroup[];
  measure: CountMeasure;
  order: "most" | "fewest";
  limit: number;
}

/**
 * POST /internal/count: how many items the filters find, in all and per group, counted over
 * every one of them in Postgres, so "who has the most" has an exact answer however many there
 * are. Values are the tools' own: a draft that waits isn't counted. Groups come biggest first
 * (or smallest), by the names on screen, with the ids the next tool call needs.
 */
export async function agentCount(db: Db, options: CountOptions): Promise<CountResponse> {
  const { groupBy, measure, order, limit } = options;
  const plan = compileQuery(options.query);
  const open = plan.usesDrafted ? await loadOpenDrafts(db) : [];
  const aroundIds = plan.around ? await neighborhood(db, plan.around) : undefined;
  const where = filtersOf(plan, { around: aroundIds, drafted: draftedItemIds(open), duplicates: await possibleDuplicateIds(db, plan) }) ?? sql`true`;

  const column = measure === "points" ? workItems.points : workItems.remainingHours;
  const sum = measure === "items" ? sql`count(*)::int` : sql`coalesce(sum(${column}), 0)::float8`;
  const totals = await rowsOf<{ items: number; total: number }>(db, sql`SELECT count(*)::int AS items, ${sum} AS total FROM ${workItems} WHERE ${where}`);
  const totalItems = Number(totals[0]?.items ?? 0);
  const total = measure === "items" ? {} : { total: Number(totals[0]?.total ?? 0) };
  if (groupBy.length === 0) return { totalItems, ...total, groups: [], groupCount: 0, truncated: false };

  // An item without tags is one row, so it counts in "No tags"; one with three tags is three.
  const tagged = groupBy.includes("tag");
  const from = tagged
    ? sql`${workItems} LEFT JOIN LATERAL unnest(CASE WHEN cardinality(${workItems.labels}) = 0 THEN ARRAY[NULL]::text[] ELSE ${workItems.labels} END) AS tag_of(tag) ON true`
    : sql`${workItems}`;
  const valueOf = (group: CountGroup): SQL => (group === "tag" ? sql`tag_of.tag` : sql`(${GROUP_COLUMNS[group]})::text`);
  const values = sql.join(groupBy.map(valueOf), sql`, `);
  const places = sql.join(
    groupBy.map((_, index) => sql.raw(String(index + 1))),
    sql`, `,
  );
  const direction = order === "fewest" ? sql`ASC` : sql`DESC`;
  const [rows, counted] = await Promise.all([
    rowsOf<{ a: string | null; b?: string | null; items: number; total: number }>(
      db,
      sql`SELECT ${sql.join(
        groupBy.map((group, index) => sql`${valueOf(group)} AS ${sql.raw(index === 0 ? "a" : "b")}`),
        sql`, `,
      )}, count(*)::int AS items, ${sum} AS total
          FROM ${from} WHERE ${where} GROUP BY ${places}
          ORDER BY ${measure === "items" ? sql`count(*)` : sql`coalesce(sum(${column}), 0)`} ${direction}, ${places} LIMIT ${limit + 1}`,
    ),
    rowsOf<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM ${from} WHERE ${where} GROUP BY ${values}) AS grouped`),
  ]);
  const shown = rows.slice(0, limit);

  // Names for the ids in what's shown: people, sprints, parents.
  const idsOf = (group: CountGroup) => {
    const at = groupBy.indexOf(group);
    return at < 0 ? [] : [...new Set(shown.flatMap((row) => ((at === 0 ? row.a : row.b) ? [(at === 0 ? row.a : row.b)!] : [])))];
  };
  const named = async (ids: string[], read: () => Promise<{ id: string; name: string }[]>) => new Map(ids.length === 0 ? [] : (await read()).map((row) => [row.id, row.name]));
  const [peopleNames, sprintNames, parentTitles] = await Promise.all([
    named(idsOf("assignee"), () => db.select({ id: people.id, name: people.name }).from(people).where(inArray(people.id, idsOf("assignee")))),
    named(idsOf("sprint"), () => db.select({ id: sprints.id, name: sprints.name }).from(sprints).where(inArray(sprints.id, idsOf("sprint")))),
    named(idsOf("parent"), () => db.select({ id: workItems.id, name: workItems.title }).from(workItems).where(inArray(workItems.id, idsOf("parent")))),
  ]);
  const cell = (group: CountGroup, value: string | null | undefined): Record<string, string> => {
    if (value === null || value === undefined) return { [group]: NO_VALUE[group] };
    if (group === "assignee") return { assignee: peopleNames.get(value) ?? value, assigneeId: value };
    if (group === "sprint") return { sprint: sprintNames.get(value) ?? value, sprintId: value };
    if (group === "parent") return { parent: `${itemRef(value)} ${parentTitles.get(value) ?? ""}`.trim(), parentId: value };
    if (group === "priority") return { priority: PRIORITY_LABELS[Number(value) as Priority] ?? value };
    return { [group]: value };
  };
  return {
    totalItems,
    ...total,
    groups: shown.map((row) => ({
      ...cell(groupBy[0]!, row.a),
      ...(groupBy[1] ? cell(groupBy[1], row.b) : {}),
      items: Number(row.items),
      ...(measure === "items" ? {} : { [measure]: Number(row.total) }),
    })),
    groupCount: Number(counted[0]?.n ?? 0),
    truncated: rows.length > limit,
    ...(tagged ? { note: "An item with several tags counts once for each of them, so the groups can add up to more than totalItems." } : {}),
  };
}

/**
 * How many items a view's filters find, and how many there are with no filter at all: what
 * show_view tells the model about the view it opened (PLAN.md section 14). Counted as
 * count_work_items counts, so a draft that waits isn't counted.
 */
export async function countView(db: Db, query: Query): Promise<ViewCount> {
  const count = async (of: Query) => (await agentCount(db, { query: of, groupBy: [], measure: "items", order: "most", limit: 1 })).totalItems;
  const [items, all] = await Promise.all([count(query), count({})]);
  return { items, all };
}

/** GET /internal/meta: the catalog, compact, so drafts use real names. `mine`: my person ids from the settings, for who "me" is. */
export async function agentMeta(db: Db, mine: readonly string[] = []): Promise<Omit<AgentMeta, "tools">> {
  const meta = await readMeta(db);
  return {
    projects: meta.projects.map((project) => ({
      source: project.source,
      connection: project.connection,
      key: project.key,
      types: project.types.map((type) => ({ name: type.name, kind: type.kind, states: type.states.filter((s) => s.category !== "removed").map((s) => s.name) })),
    })),
    boards: meta.boards.map((board) => ({ id: board.id, source: board.source, name: board.name, columns: board.columns.map((column) => column.name) })),
    sprints: meta.sprints.filter((sprint) => sprint.state !== "closed").map((sprint) => ({ id: sprint.id, source: sprint.source, name: sprint.name, state: sprint.state })),
    people: meta.people.map((person) => ({ id: person.id, name: person.name, tools: person.tools })),
    me: peopleWhoAreMe(meta.people, mine),
  };
}
