/**
 * The list a page at a time (PLAN.md milestone 12). Sorting and grouping happen in Postgres over
 * every matching item; the browser loads rows as it scrolls. The order of each column is the one
 * the table had: text by its lowercased characters, missing values ("—") last, and items that
 * tie in the order the api read them, most recently changed first.
 *
 * Grouped, groups start open and come a page at a time, each with its count, and each group's
 * rows page on their own. Groups follow the grouped column when it's sorted; otherwise the group
 * whose first row comes first in the sort, and without a sort, the most recently changed group.
 *
 * Going to the selected item (the list's tools): POST /api/list/reveal says which group its row
 * is in and how many rows come before it there, and a page of rows can be longer than usual
 * (`size`), so the list loads up to the row in one request.
 */
import { z } from "zod";
import { querySchema } from "./schemas";
import { viewItemSchema } from "./views";

/** Rows per page. */
export const LIST_PAGE = 100;
/** Groups per page. */
export const LIST_GROUP_PAGE = 100;
/** Groups whose rows come with the first look. */
export const LIST_FIRST_GROUPS = 5;
/** Rows the list loads at most, in all; then it says to filter or sort. */
export const LIST_ROW_LIMIT = 10_000;
/** Above this many word matches, ranking them all is too slow: the list sorts them newest first. */
export const LIST_RANK_LIMIT = 20_000;
export const LIST_PAGES_PER_REQUEST = 100;

/**
 * What the list sorts by: its columns, and `rank`, the backlog order the board and the graph
 * show (compareItems: Jira first, then each tool's rank, priority, title). A rank has no value
 * to show, so the table has no column for it.
 */
export const LIST_FIELDS = ["id", "title", "kind", "type", "state", "status", "assignee", "priority", "sprint", "points", "remaining", "start", "end", "labels", "project", "tool", "parent", "updated", "created", "rank"] as const;
const listFieldSchema = z.enum(LIST_FIELDS);
export type ListField = z.infer<typeof listFieldSchema>;

export const LIST_GROUP_FIELDS = ["kind", "type", "state", "status", "assignee", "priority", "sprint", "project", "tool", "parent"] as const;
const listGroupFieldSchema = z.enum(LIST_GROUP_FIELDS);
export type ListGroupField = z.infer<typeof listGroupFieldSchema>;

const listSortSchema = z.array(z.strictObject({ field: listFieldSchema, dir: z.enum(["asc", "desc"]) })).max(4);
export type ListSort = z.infer<typeof listSortSchema>;

const listOptions = {
  /** The view's filters. Its limit doesn't apply: rows come a page at a time. */
  query: querySchema.default({}),
  sort: listSortSchema.default([]),
  groupBy: listGroupFieldSchema.optional(),
};

const listRowsPageSchema = z.object({
  /** The group's key, null without grouping. */
  group: z.string().nullable(),
  rows: z.array(viewItemSchema),
  /** Where the first row sits among the list's (or the group's) rows. */
  offset: z.number().int(),
  total: z.number().int(),
  /** Ask with this as `after` for the next page. Null on the last one, or at the limit. */
  next: z.string().nullable(),
  /** Ask with this as `after` to read this page again; null for a first page. */
  start: z.string().nullable(),
  /** The list stops loading here: there are more rows than LIST_ROW_LIMIT. */
  capped: z.boolean(),
});
export type ListRowsPage = z.infer<typeof listRowsPageSchema>;

const listGroupSchema = z.object({
  /** The grouped value as the api keys it: "v:" and the value, or "none" for items without one. */
  key: z.string(),
  label: z.string(),
  count: z.number().int(),
});
export type ListGroup = z.infer<typeof listGroupSchema>;

const listGroupPageSchema = z.object({
  groups: z.array(listGroupSchema),
  offset: z.number().int(),
  total: z.number().int(),
  next: z.string().nullable(),
});
export type ListGroupPage = z.infer<typeof listGroupPageSchema>;

export const listRequestSchema = z.strictObject(listOptions);
export type ListRequest = z.input<typeof listRequestSchema>;

export const listSchema = z.object({
  /** Items in the list in all. */
  total: z.number().int(),
  /**
   * "sort": the columns asked for, or most recently changed first. "relevance": a word search
   * without a sort, best matches first. "recent": a word search with too many matches to rank,
   * newest first.
   */
  order: z.enum(["sort", "relevance", "recent"]),
  /** Grouped: the first page of groups. */
  groups: listGroupPageSchema.nullable(),
  /** Not grouped: the first page of rows. Grouped: the first page of each of the first LIST_FIRST_GROUPS groups. */
  pages: z.array(listRowsPageSchema),
});
export type List = z.infer<typeof listSchema>;

const listPageRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("rows"),
    group: z.string().min(1).nullable(),
    after: z.string().min(1).optional(),
    /** Rows in the page: LIST_PAGE when left out. Longer to reach the selected item's row, and to read such a page again. */
    size: z.number().int().min(1).max(LIST_ROW_LIMIT).optional(),
  }),
  z.strictObject({ kind: z.literal("groups"), after: z.string().min(1) }),
]);
export type ListPageRequest = z.infer<typeof listPageRequestSchema>;

export const listPagesRequestSchema = z.strictObject({
  ...listOptions,
  pages: z.array(listPageRequestSchema).min(1).max(LIST_PAGES_PER_REQUEST),
});
export type ListPagesRequest = z.input<typeof listPagesRequestSchema>;

export const listPagesSchema = z.object({ pages: z.array(listRowsPageSchema), groups: z.array(listGroupPageSchema) });
export type ListPages = z.infer<typeof listPagesSchema>;

/** Where an item's row is in the list a request describes: POST /api/list/reveal. */
export const listRevealRequestSchema = z.strictObject({ ...listOptions, itemId: z.string().min(1) });
export type ListRevealRequest = z.input<typeof listRevealRequestSchema>;

export const listRevealSchema = z.discriminatedUnion("found", [
  z.object({
    found: z.literal(true),
    /** Its group's key; null when the list isn't grouped. */
    group: z.string().nullable(),
    /**
     * Rows before it in its group's pages (or the list's): the drafted ones that arrive there
     * first, then the stored ones, counting those its drafts take out. A first page this many
     * rows and one longer reaches it.
     */
    index: z.number().int(),
  }),
  /** Why the list doesn't show it, in words for a toast. */
  z.object({ found: z.literal(false), reason: z.string() }),
]);
export type ListReveal = z.infer<typeof listRevealSchema>;
