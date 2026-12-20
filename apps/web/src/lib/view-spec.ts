/**
 * A view is its URL. The route's search params are a ViewSpec without `view`, which
 * comes from the path. packages/core's schema is the one definition, shared with the
 * api and the agent's show_view tool.
 */
import { viewSpecSchema, type Query, type ViewSpec } from "@planner/core";
import { z } from "zod";

export const VIEW_TYPES = ["graph", "board", "list", "plan"] as const;
export type ViewType = (typeof VIEW_TYPES)[number];
export const viewTypeSchema = z.enum(VIEW_TYPES);

export const VIEW_LABELS: Record<ViewType, string> = { graph: "Graph", board: "Board", list: "List", plan: "Planning" };

export type GraphSpec = Extract<ViewSpec, { view: "graph" }>;
export type BoardSpec = Extract<ViewSpec, { view: "board" }>;
export type ListSpec = Extract<ViewSpec, { view: "list" }>;
export type PlanSpec = Extract<ViewSpec, { view: "plan" }>;

export type ViewSearch = Record<string, unknown>;

export type ParsedView = { ok: true; spec: ViewSpec } | { ok: false; problem: string };

/** The URL's search params as a view, or what's wrong with them. */
export function parseViewSearch(type: ViewType, search: ViewSearch): ParsedView {
  // The board's lanes by the tools' own swimlanes ("lane"), and by tool, project or parent, are gone, and so is the
  // graph's "Hide done" (the Status filter does that). An old link or remembered view opens without them. The list
  // still groups by project.
  const { groupBy, hideDone: _hideDone, ...rest } = search;
  const gone = groupBy === "lane" || (type === "board" && (groupBy === "source" || groupBy === "project" || groupBy === "parent"));
  const current = groupBy === undefined || gone ? rest : { ...rest, groupBy };
  const parsed = viewSpecSchema.safeParse({ query: {}, ...current, view: type });
  if (parsed.success) return { ok: true, spec: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, problem: `${issue?.path.join(".") || "The link"}: ${issue?.message ?? "not valid"}` };
}

/** Shared with the agent's MCP endpoint, which links to views by the same URL. */
export { cleanQuery, toSearch } from "@planner/core";

/** Views show drafts unless Drafts is at Hide, which the URL keeps as `includeDrafts: false` (cleanQuery). */
export const showsDrafts = (query: Query): boolean => query.includeDrafts ?? true;

/**
 * What a view does with open drafts, the Filter menu's last row (PLAN.md section 15, "The filter
 * bar"): shows them with everything else, shows only what they touch, or leaves them out. Only is
 * the query's `drafted`, which the query line writes as `drafted = yes`; Hide is
 * `includeDrafts: false`. Only wins when a URL holds both.
 */
export type DraftsMode = ShowMode;

/** A row of the Filter menu with three buttons: Drafts, and Possible duplicates. */
export type ShowMode = "show" | "only" | "hide";

export const draftsModeOf = (query: Query): DraftsMode => (query.drafted ? "only" : query.includeDrafts === false ? "hide" : "show");

/** The query's change for a mode, to spread over the query: it sets one of the two and clears the other. */
export const draftsPatch = (mode: DraftsMode): Pick<Query, "drafted" | "includeDrafts"> =>
  mode === "only" ? { drafted: true, includeDrafts: undefined } : mode === "hide" ? { drafted: undefined, includeDrafts: false } : { drafted: undefined, includeDrafts: undefined };

/**
 * What a view does with items that have possible duplicates, the row under Drafts (PLAN.md
 * section 15, "The filter bar"): shows them with the rest, shows only them, or leaves them out.
 * It's the query's `duplicates`, which the query line writes as `duplicates = yes` or `= no`.
 */
export type DuplicatesMode = ShowMode;

export const duplicatesModeOf = (query: Query): DuplicatesMode => (query.duplicates === true ? "only" : query.duplicates === false ? "hide" : "show");

export const duplicatesPatch = (mode: DuplicatesMode): Pick<Query, "duplicates"> => ({ duplicates: mode === "only" ? true : mode === "hide" ? false : undefined });

/** Enter on a row goes round: Show, Only, Hide. */
export const nextShowMode = (mode: ShowMode): ShowMode => (mode === "show" ? "only" : mode === "only" ? "hide" : "show");

const LAST_VIEW_KEY = "planner.lastView";

const lastViewSchema = z.object({ type: viewTypeSchema, search: z.record(z.string(), z.unknown()) });

/** Remembers the last view, for its filters (`rememberedFilters`). Only a convenience: storage can be blocked, and then a view opens without any. */
export function rememberView(type: ViewType, search: ViewSearch): void {
  try {
    localStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ type, search }));
  } catch {
    // Nothing to do. See above.
  }
}

export function lastView(): { type: ViewType; search: ViewSearch } {
  try {
    const parsed = lastViewSchema.safeParse(JSON.parse(localStorage.getItem(LAST_VIEW_KEY) ?? "null"));
    if (parsed.success && parseViewSearch(parsed.data.type, parsed.data.search).ok) return parsed.data;
  } catch {
    // Falls through to the default.
  }
  return { type: "graph", search: {} };
}

/**
 * The filter bar's filters as I left them, on whichever view: what a view opens with when it's
 * opened without any (the menu from another page, a bookmark). Words searched for, the
 * agent's neighborhood and exceptions (PLAN.md M21) are of the moment.
 */
export function rememberedFilters(): Query {
  const { query } = lastView().search as { query?: Query };
  if (typeof query !== "object" || query === null) return {};
  const { text: _text, around: _around, limit: _limit, also: _also, ...filters } = query;
  return filters;
}

const TOOLS_KEY = "planner.viewTools";

const toolsSchema = z.partialRecord(viewTypeSchema, z.record(z.string(), z.unknown()));

/** What a view's own tools on the filter bar's line are set to, in its search params: the board's Lanes, the list's Group by, Columns and sorting, the chart's zoom. The filters and the selected item go from view to view instead. */
export function toolsIn(search: ViewSearch): ViewSearch {
  const { query: _query, focus: _focus, ...tools } = search;
  return tools;
}

function allTools(): z.infer<typeof toolsSchema> {
  try {
    const parsed = toolsSchema.safeParse(JSON.parse(localStorage.getItem(TOOLS_KEY) ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** Keeps a view's tools as they are in `search`: none, too, when I set the last of them back. */
export function rememberTools(type: ViewType, search: ViewSearch): void {
  try {
    localStorage.setItem(TOOLS_KEY, JSON.stringify({ ...allTools(), [type]: toolsIn(search) }));
  } catch {
    // Only a convenience, as the last view is.
  }
}

/** A view's tools as I left them on it: what it opens with from the menu, the command menu or another page. */
export function rememberedTools(type: ViewType): ViewSearch {
  const tools = allTools()[type] ?? {};
  return parseViewSearch(type, tools).ok ? tools : {};
}
