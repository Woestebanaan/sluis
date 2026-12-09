/**
 * The graph a level at a time (PLAN.md milestone 9). A million items can't go to the browser
 * at once, so the api sends one level of the tree, a page of cards at a time, in the tree's
 * order (compareItems): the top level, or the children of one item or group. Each card says
 * how many children it has, so the graph can show them before they're loaded.
 *
 * With filters, a level holds the cards that match or have a match below them, under their
 * real parents. A card that only has matches below shows dimmed. Exceptions (the query's `also`,
 * PLAN.md M21) show as matches do, marked: a card says how many children it has in all, and the
 * graph makes the ones that don't match exceptions when I open them.
 *
 * The links between the cards on the canvas (blocks, relates, ...) come on their own, for the
 * graph's dashed lines (PLAN.md section 15, Views, Graph).
 */
import { z } from "zod";
import { daySchema, kindSchema, querySchema, relationSchema, sourceSchema } from "./schemas";
import { viewItemSchema } from "./views";

/** Cards in one page. The top level can have a few more: its groups come together. */
export const TREE_PAGE = 50;

/** Matches a search returns, at most. */
export const TREE_SEARCH_LIMIT = 100;

const viewOptions = {
  /** The view's filters. Its limit doesn't apply: levels come a page at a time. */
  query: querySchema.default({}),
  /** Leave out done items, and everything under them. */
  hideDone: z.boolean().default(false),
  /**
   * For the Planning view (PLAN.md M20): each item card also says when the work below it starts
   * and ends (`below`). The graph leaves it out, and pays nothing for it.
   */
  spans: z.boolean().default(false),
};

export const treeLevelRequestSchema = z.strictObject({
  ...viewOptions,
  /** Null for the top level; otherwise an item's id or a group's ("group:jira:bug"). */
  parent: z.string().min(1).nullable(),
  /** The `next` of the page before. */
  after: z.string().min(1).optional(),
});
export type TreeLevelRequest = z.input<typeof treeLevelRequestSchema>;

const countsSchema = {
  /** Children that show with this view's filters and "Hide done". */
  childCount: z.number().int(),
  /** Children that show with "Hide done" but no filters: with filters, "3 of 40 match". */
  childTotal: z.number().int(),
  /** How many of all its children are done. Null when it has none. */
  rollup: z.object({ done: z.number().int(), total: z.number().int() }).nullable(),
};

const treeGroupSchema = z.object({
  id: z.string(),
  system: sourceSchema,
  kind: kindSchema,
  type: z.string(),
  title: z.string(),
});

const treeCardSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("item"),
    item: viewItemSchema,
    /** It passes the filters itself. False: it's an exception (`also`), or it's there because something below it shows. */
    matches: z.boolean(),
    /** It doesn't pass the filters and shows as an exception (PLAN.md M21). Left out otherwise. */
    also: z.literal(true).optional(),
    /**
     * With `spans`: the earliest start and the latest end of the planned items below it that
     * show in this view, whether or not they're loaded. Absent when nothing below it is planned.
     */
    below: z.object({ start: daySchema, end: daySchema }).optional(),
    /**
     * With `spans` and drafts shown: the dates the tool has, when a draft changes them, so the
     * chart can leave the bar's old place faintly behind the drafted one.
     */
    was: z.object({ startDate: daySchema.optional(), endDate: daySchema.optional() }).optional(),
    ...countsSchema,
  }),
  z.object({ kind: z.literal("group"), group: treeGroupSchema, ...countsSchema }),
]);
export type TreeCard = z.infer<typeof treeCardSchema>;

export const treeLevelSchema = z.object({
  parent: z.string().nullable(),
  cards: z.array(treeCardSchema),
  /** Where the first card sits among the level's cards: 0 on a first page. */
  offset: z.number().int(),
  /** Cards at this level in all. */
  total: z.number().int(),
  /** Ask with this as `after` for the next page. Null on the last one. */
  next: z.string().nullable(),
  /** Ask with this as `after` to read this page again; null for a first page. */
  start: z.string().nullable(),
  /** The view has filters, so cards that don't match show dimmed. */
  filtered: z.boolean(),
});
export type TreeLevel = z.infer<typeof treeLevelSchema>;

/** Several pages at once: the children of the cards on screen, or the pages to read again after a change. */
export const treeLevelsRequestSchema = z.strictObject({
  ...viewOptions,
  pages: z
    .array(z.strictObject({ parent: z.string().min(1).nullable(), after: z.string().min(1).optional() }))
    .min(1)
    .max(200),
});
export type TreeLevelsRequest = z.input<typeof treeLevelsRequestSchema>;

export const treeLevelsSchema = z.object({ levels: z.array(treeLevelSchema) });

export const treeRevealRequestSchema = z.strictObject({ ...viewOptions, id: z.string().min(1) });
export type TreeRevealRequest = z.input<typeof treeRevealRequestSchema>;

/** What it takes to show one item: its place, and for each level from the top down to it the page that starts with the next step. */
export const treeRevealSchema = z.object({
  id: z.string(),
  /**
   * Why it can't show in this view, if it can't: "done" when "Hide done" hides it (it or
   * something above is done), "filters" when neither it nor anything below it matches.
   * `levels` is empty then.
   */
  hidden: z.enum(["done", "filters"]).nullable(),
  /** Ancestors in the graph, top first, the group included. */
  path: z.array(z.string()),
  levels: z.array(treeLevelSchema),
});
export type TreeReveal = z.infer<typeof treeRevealSchema>;

export const treeSearchRequestSchema = z.strictObject({ ...viewOptions, text: z.string().trim().min(1) });
export type TreeSearchRequest = z.input<typeof treeSearchRequestSchema>;

export const treeSearchSchema = z.object({
  /** An item's own key first, then the best matches by words. */
  matches: z.array(z.object({ id: z.string(), path: z.array(z.string()) })),
  /** More matched than TREE_SEARCH_LIMIT. */
  truncated: z.boolean(),
});
export type TreeSearch = z.infer<typeof treeSearchSchema>;

/** Items a links request can name: more than the graph shows at once (MAX_LOADED_CARDS). */
export const TREE_LINKS_MAX = 5_000;

/** The links between the graph's cards, for its dashed lines. */
export const treeLinksRequestSchema = z.strictObject({
  /** The items on the canvas, draft items' ids (new:1) too. Only links with both ends among them come back. */
  ids: z.array(z.string().min(1)).max(TREE_LINKS_MAX),
  /** As open drafts would leave them: a drafted link marked, one a draft removes left out. */
  includeDrafts: z.boolean().default(false),
});
export type TreeLinksRequest = z.input<typeof treeLinksRequestSchema>;

const treeLinkSchema = relationSchema.extend({
  /** The draft that adds it, when it isn't in the tool (or this app) yet. */
  draftId: z.string().optional(),
});
export type TreeLink = z.infer<typeof treeLinkSchema>;

/** Links between items, without web links. Each is there once, in its stored direction. */
export const treeLinksSchema = z.object({ links: z.array(treeLinkSchema) });
export type TreeLinks = z.infer<typeof treeLinksSchema>;
