/**
 * Turns a Query into a plan with every default filled in, and checks single
 * items against that plan.
 *
 * packages/db renders the plan to SQL. matchesQuery does the same check in
 * memory, for items that a draft changes or creates: the database hasn't seen
 * those values, so it can't filter on them.
 *
 * An item shows when it passes the filters (the flat fields and `where`, PLAN.md M22) or is
 * an exception (`also`, PLAN.md M21).
 *
 * `blocked` and `blocking` are about an item's links, and `duplicates` about the pairs duplicate
 * scans found: the item holds neither, so the database says which items they hold for
 * (ItemFacts), also for the check in memory.
 */
import { dayCompares, isPlanned, planSpan } from "./dates";
import { connectionOfItem, idNow, type IdConnection } from "./ids";
import { conditionsOf, edgeTypeSchema, querySchema, type Condition, type EdgeType, type Kind, type Query, type Source, type ItemStatus, type Where, type WorkItem } from "./schemas";
import { treeParentOf } from "./tree";

export const DEFAULT_QUERY_LIMIT = 500;

/** In a query's assigneeIds: items without an assignee. No person has this id. */
export const UNASSIGNED = "unassigned";

/** What views show unless a query asks for removed items by name. */
const DEFAULT_STATUS: ItemStatus[] = ["todo", "in_progress", "done"];

export interface CompiledQuery {
  sources?: Source[];
  /** Connections by name: only the items read through one of these (PLAN.md M40). */
  connections?: string[];
  projects?: string[];
  kinds?: Kind[];
  status: ItemStatus[];
  assigneeIds?: string[];
  sprintIds?: string[];
  labels?: string[];
  labelsMatch: "any" | "all";
  unlabeled: boolean;
  text?: string;
  parentId?: string;
  around?: { id: string; depth: 1 | 2 | 3; links: EdgeType[] };
  updatedSince?: string;
  includeDrafts: boolean;
  /** Only items an open draft changes or creates. */
  drafted: boolean;
  /** `drafted` or a condition of `where` asks which items drafts touch, so the drafts have to be read. */
  usesDrafted: boolean;
  /** Only planned items (isPlanned). */
  planned: boolean;
  /** True: only items with possible duplicates; false: only items without. Undefined doesn't filter. */
  duplicates?: boolean;
  /**
   * The query asks which items are blocked, block others or have possible duplicates, so a check
   * in memory needs what the database knows of them read (ItemFacts).
   */
  usesFacts: boolean;
  /** `duplicates` or a condition of `where` asks which items have possible duplicates, so the database reads their ids once for the request. */
  usesDuplicates: boolean;
  /** Conditions joined by and, or and not; an item passes them and the fields above. */
  where?: Where;
  /** Exceptions: these items, and the children of these, show whatever the filters say. Absent without any. */
  also?: { ids: string[]; childrenOf: string[] };
  limit: number;
}

/** Whether an item's tags pass the plan's tag filter: any or all of plan.labels, or none at all when plan.unlabeled. */
function labelsMatch(labels: readonly string[], plan: Pick<CompiledQuery, "labels" | "labelsMatch" | "unlabeled">): boolean {
  if (plan.unlabeled && labels.length === 0) return true;
  if (!plan.labels) return false;
  return plan.labelsMatch === "all" ? plan.labels.every((label) => labels.includes(label)) : plan.labels.some((label) => labels.includes(label));
}

/** Whether an item was read through one of these connections. A draft's new item is of the connection its target says. */
function inConnections(item: Pick<WorkItem, "id" | "source">, connections: readonly string[]): boolean {
  const connection = connectionOfItem(item);
  return connection !== undefined && connections.includes(connection);
}

/** An empty list means nothing was picked, so it doesn't filter. Duplicates are dropped. */
function list<T>(values: T[] | undefined): T[] | undefined {
  return values && values.length > 0 ? [...new Set(values)] : undefined;
}

/** The fields of `where` whose values are ids a tool's connection is written in. */
const ID_FIELDS: ReadonlySet<string> = new Set(["id", "parent", "sprint"]);

function whereWithIdsNow(where: Where, connections: readonly IdConnection[]): Where {
  if ("and" in where) return { and: where.and.map((one) => whereWithIdsNow(one, connections)) };
  if ("or" in where) return { or: where.or.map((one) => whereWithIdsNow(one, connections)) };
  if ("not" in where) return { not: whereWithIdsNow(where.not, connections) };
  if (!("in" in where) || !ID_FIELDS.has(where.field)) return where;
  const now = (id: string) => idNow(id, connections);
  return { ...where, in: (where.in as string[]).map(now) } as Where;
}

/**
 * A query with its ids as they're written now (ids.ts's idNow): a view saved, an address kept or
 * an agent's call from before ids said their connection still finds its items. A value that is no
 * tool's short id (a sprint's "current", a draft's new item) stays.
 */
export function queryWithIdsNow<Q extends Query>(query: Q, connections: readonly IdConnection[] = []): Q {
  const now = (id: string) => idNow(id, connections);
  const each = (ids: string | readonly string[] | undefined) => (ids === undefined ? undefined : typeof ids === "string" ? now(ids) : ids.map(now));
  return {
    ...query,
    ...(query.sprintIds !== undefined ? { sprintIds: each(query.sprintIds) } : {}),
    ...(query.parentId !== undefined ? { parentId: now(query.parentId) } : {}),
    ...(query.around ? { around: { ...query.around, id: now(query.around.id) } } : {}),
    ...(query.also ? { also: { ...query.also, ...(query.also.ids !== undefined ? { ids: each(query.also.ids) } : {}), ...(query.also.childrenOf !== undefined ? { childrenOf: each(query.also.childrenOf) } : {}) } } : {}),
    ...(query.where ? { where: whereWithIdsNow(query.where, connections) } : {}),
  };
}

/**
 * Validates a query and fills in the defaults. Throws a ZodError on anything
 * that isn't a valid Query.
 *
 * Every filter applies to every row, including `around`: a filter can exclude
 * the item the traversal started from.
 */
export function compileQuery(input: Query): CompiledQuery {
  const query = queryWithIdsNow(querySchema.parse(input));
  const text = query.text?.trim();
  const conditions = query.where === undefined ? [] : conditionsOf(query.where);
  const usesDrafted = query.drafted === true || conditions.some((condition) => condition.field === "drafted");
  const also = { ids: list(query.also?.ids) ?? [], childrenOf: list(query.also?.childrenOf) ?? [] };
  return {
    sources: list(query.sources),
    connections: list(query.connections),
    projects: list(query.projects),
    kinds: list(query.kinds),
    status: list(query.status) ?? DEFAULT_STATUS,
    assigneeIds: list(query.assigneeIds),
    sprintIds: list(query.sprintIds),
    labels: list(query.labels),
    labelsMatch: query.labelsMatch ?? "any",
    unlabeled: query.unlabeled ?? false,
    text: text ? text : undefined,
    parentId: query.parentId,
    around: query.around && {
      id: query.around.id,
      depth: query.around.depth,
      links: list(query.around.links) ?? edgeTypeSchema.options,
    },
    updatedSince: query.updatedSince,
    // Drafted items show with their drafts.
    includeDrafts: (query.includeDrafts ?? false) || usesDrafted,
    drafted: query.drafted ?? false,
    usesDrafted,
    planned: query.planned ?? false,
    ...(query.duplicates === undefined ? {} : { duplicates: query.duplicates }),
    usesFacts: query.duplicates !== undefined || conditions.some((condition) => condition.field === "blocked" || condition.field === "blocking" || condition.field === "duplicates"),
    usesDuplicates: query.duplicates !== undefined || conditions.some((condition) => condition.field === "duplicates"),
    ...(query.where ? { where: query.where } : {}),
    ...(also.ids.length > 0 || also.childrenOf.length > 0 ? { also } : {}),
    limit: query.limit ?? DEFAULT_QUERY_LIMIT,
  };
}

/** Dashes with a space or the end of the text after them: "Task 1 - test2", "a -- b". */
const LONE_DASHES = /(?<=^|\s)-+(?=\s|$)/g;

/**
 * The search text as the database's full-text search should read it. Postgres's
 * websearch_to_tsquery takes any dash before a word as "leave this out", even with a
 * space between, so "Task 1 - test2" would find everything but the item with that
 * title. A dash on its own is punctuation; one against a word, as in "-draft", still
 * leaves that word out.
 */
export function fullTextSearch(text: string): string {
  return text.replace(LONE_DASHES, " ");
}

const words = (text: string) => fullTextSearch(text).toLowerCase().split(/\s+/).filter(Boolean);

/** Shorter than this, a word is in too many titles to look for inside them; full-text search still finds it as a word. */
const TITLE_TERM_MIN = 3;

/**
 * What to look for inside titles, so "northgate" finds "Connect NorthGateDock": full-text search
 * matches whole words only, and a word joined to others (camel case, a Dutch compound) is one
 * word to it. Text in quotes is one term; a dash before a word or quote ("-draft") means the
 * title mustn't have it. Undefined when there's nothing worth looking for this way: a search with
 * "or" in it (full-text search reads that as either), or no term of at least three characters.
 */
export function titleSearchTerms(text: string): { include: string[]; exclude: string[] } | undefined {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const match of fullTextSearch(text).toLowerCase().matchAll(/(-?)"([^"]*)"?|(-?)(\S+)/g)) {
    const quoted = match[2] !== undefined;
    const term = (quoted ? match[2] : match[4])?.trim() ?? "";
    if (!term) continue;
    if (!quoted && term === "or") return undefined;
    ((quoted ? match[1] : match[3]) === "-" ? exclude : include).push(term);
  }
  return include.some((term) => term.length >= TITLE_TERM_MIN) ? { include, exclude } : undefined;
}

/**
 * The external id a search could mean, lowercased: "SHOP-14", "#1207" or "acme/shop#12".
 * Full-text search doesn't cover ids, and an id is what people paste into a search box. Only
 * something shaped like a key counts (a Jira key, an Azure DevOps number, a GitHub issue with
 * its repository): a plain word can't be one, and treating it as one kept the list from walking
 * an index in order.
 */
export function externalIdInText(text: string): string | undefined {
  const term = text.trim().replace(/^#/, "").toLowerCase();
  return /^([a-z][a-z0-9_]*-[0-9]+|[0-9]+|[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+#[0-9]+)$/.test(term) ? term : undefined;
}

/** An item as the checks read it: with the overlay's mark, when drafts were laid over it. */
type Checked = WorkItem & { draft?: { draftIds: readonly string[] } };

/**
 * What `blocked`, `blocking` and `duplicates` ask, and an item alone can't answer: which items are
 * blocked and which block others, by the links the tools and this app hold, and which have
 * possible duplicates, by the pairs scans found. The database reads it for the items a check in
 * memory is about (factsAmong in packages/db). A link that's only drafted doesn't count, and
 * neither does a drafted state: it's what holds in the tools now.
 */
export interface ItemFacts {
  /** Items that an item that isn't done blocks: what the details call "Blocked by 1 open item". */
  blocked: ReadonlySet<string>;
  /** Items that aren't done and block an item that isn't done. */
  blocking: ReadonlySet<string>;
  /** Items with a possible duplicate I haven't decided on: what the details suggest. */
  duplicates: ReadonlySet<string>;
}

/** Every word of the search in the title or description, or the item's own id: a close stand-in for the database's full-text search. */
function textMatches(item: WorkItem, text: string): boolean {
  if (item.source.externalId.toLowerCase() === externalIdInText(text)) return true;
  const haystack = `${item.title} ${item.description ?? ""}`.toLowerCase();
  return words(text).every((word) => haystack.includes(word));
}

/** One condition of `where`, as conditionFilter in packages/db says it in SQL. Without `facts`, nothing is blocked, blocking or a possible duplicate. */
function conditionMatches(item: Checked, condition: Condition, facts?: ItemFacts): boolean {
  if ("empty" in condition) {
    if (condition.field === "assignee") return !item.assignee;
    if (condition.field === "sprint") return !item.sprint;
    if (condition.field === "tag") return item.labels.length === 0;
    if (condition.field === "start" || condition.field === "end") return planSpan(item)?.[condition.field] === undefined;
    return !item.parentId;
  }
  if ("day" in condition) {
    const day = planSpan(item)?.[condition.field];
    return day !== undefined && dayCompares(day, condition.compare, condition.day);
  }
  if ("has" in condition) return textMatches(item, condition.has);
  if ("since" in condition) return Date.parse(item.updatedAt) >= Date.parse(condition.since);
  if ("before" in condition) return Date.parse(item.updatedAt) < Date.parse(condition.before);
  if ("is" in condition) {
    if (condition.field === "drafted") return Boolean(item.draft?.draftIds.length);
    if (condition.field === "planned") return isPlanned(item);
    return facts?.[condition.field].has(item.id) ?? false;
  }
  const values: readonly string[] = condition.in;
  switch (condition.field) {
    case "tool":
      return values.includes(item.source.system);
    case "connection":
      return inConnections(item, values);
    case "project":
      return values.includes(item.source.project);
    case "kind":
      return values.includes(item.kind);
    case "status":
      return values.includes(item.status);
    case "assignee":
      return values.includes(item.assignee?.id ?? UNASSIGNED);
    case "sprint":
      return item.sprint !== undefined && values.includes(item.sprint.id);
    case "tag":
      return item.labels.some((label) => values.includes(label));
    case "id":
      return values.includes(item.id);
    case "parent":
      return item.parentId !== undefined && values.includes(item.parentId);
  }
}

/** Whether an item passes a `where`. `not` is plain: without an assignee, "assignee not in (…)" holds. */
function whereMatches(item: Checked, where: Where, facts?: ItemFacts): boolean {
  if ("and" in where) return where.and.every((part) => whereMatches(item, part, facts));
  if ("or" in where) return where.or.some((part) => whereMatches(item, part, facts));
  if ("not" in where) return !whereMatches(item, where.not, facts);
  return conditionMatches(item, where, facts);
}

/**
 * Whether an item passes the plan's own filters, exceptions aside: the flat fields and
 * `where`. `aroundIds` is the neighborhood found for plan.around, and `facts` what the links and
 * the scans' pairs say when plan.usesFacts.
 *
 * For text, the item's id can match exactly, or every word has to appear somewhere
 * in the title or description. It's a close stand-in for the database's full-text
 * search, for values it hasn't seen.
 */
export function passesFilters(item: Checked, plan: CompiledQuery, aroundIds?: ReadonlySet<string>, facts?: ItemFacts): boolean {
  // Drafted: the overlay marked it (overlayDrafts), so this only holds for overlaid items.
  if (plan.drafted && !item.draft?.draftIds.length) return false;
  if (plan.planned && !isPlanned(item)) return false;
  if (plan.duplicates !== undefined && (facts?.duplicates.has(item.id) ?? false) !== plan.duplicates) return false;
  if (plan.sources && !plan.sources.includes(item.source.system)) return false;
  if (plan.connections && !inConnections(item, plan.connections)) return false;
  if (plan.projects && !plan.projects.includes(item.source.project)) return false;
  if (plan.kinds && !plan.kinds.includes(item.kind)) return false;
  if (!plan.status.includes(item.status)) return false;
  if (plan.assigneeIds && !plan.assigneeIds.includes(item.assignee?.id ?? UNASSIGNED)) return false;
  if (plan.sprintIds && !(item.sprint && plan.sprintIds.includes(item.sprint.id))) return false;
  if ((plan.labels || plan.unlabeled) && !labelsMatch(item.labels, plan)) return false;
  if (plan.updatedSince !== undefined && Date.parse(item.updatedAt) < Date.parse(plan.updatedSince)) return false;
  if (aroundIds && !aroundIds.has(item.id)) return false;
  if (plan.text && !textMatches(item, plan.text)) return false;
  if (plan.where && !whereMatches(item, plan.where, facts)) return false;
  return true;
}

/**
 * Whether an item is one of the plan's exceptions (PLAN.md M21): named itself, or a child of a
 * named item or graph group. A removed item never is: it's gone from its tool.
 */
export function isException(item: WorkItem, plan: Pick<CompiledQuery, "also">): boolean {
  if (!plan.also || item.status === "removed") return false;
  if (plan.also.ids.includes(item.id)) return true;
  const parent = treeParentOf(item);
  return parent !== null && plan.also.childrenOf.includes(parent);
}

/**
 * Whether an item shows for the plan: it passes the filters, or it's an exception. `parentId`
 * (an item's direct children, the details' own question) holds for exceptions too.
 */
export function matchesQuery(item: Checked, plan: CompiledQuery, aroundIds?: ReadonlySet<string>, facts?: ItemFacts): boolean {
  if (plan.parentId !== undefined && item.parentId !== plan.parentId) return false;
  return isException(item, plan) || passesFilters(item, plan, aroundIds, facts);
}
