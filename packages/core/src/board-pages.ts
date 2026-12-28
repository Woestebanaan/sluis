/**
 * The board a page at a time (PLAN.md milestone 11). A million items can't go to the browser
 * at once, so the api counts in Postgres and sends cards one cell (lane × column) at a time,
 * in the cell's order (compareItems): the first look has the boards, the column totals, the
 * first lanes and the first page of each of their cells; more cells and lanes come as the
 * board scrolls. Without lanes a column loads its next page as its end comes near; with lanes
 * each cell ends in "Show more".
 *
 * Each item has one card: its first board by (source, name, id), stored with the item
 * (migration 0010). Drafts work as buildBoard showed them: ghosts first in their cell, then
 * the cards a draft waits on, then the rest in the tool's order.
 *
 * With `stacks`, each column is a tree (section 15, "Views"): a card sits under its highest
 * ancestor that passes the filters, with the levels between. Items on no board come in too, in the
 * first column of their status (NO_BOARD in board.ts). So each page also names the items above its
 * cards, how many of the cell's cards each holds, and how many of its children there the filters hide.
 *
 * Going to the selected item (the board's toolbar): POST /api/board/reveal says which lane and
 * column its card is in and how far down, and a page can then be as long as it takes to reach it
 * (`size`), so the board loads up to the card in one request.
 */
import { z } from "zod";
import { nativeBoardSchema, placementSchema } from "./board";
import { boardGroupBySchema, querySchema, workItemSchema } from "./schemas";
import { viewItemSchema } from "./views";

/** Cards per page without lanes, and what "Show more" adds in a lane. */
export const BOARD_PAGE = 25;
/** A lane cell's first page: a few cards, so many lanes fit on screen. */
export const LANE_CELL_PAGE = 8;
/** Lanes per page, for lanes by assignee, which can be thousands. */
export const LANE_PAGE = 50;
/** Lanes whose cells come with the first look. */
export const BOARD_FIRST_LANES = 6;
/** Cards one cell loads at most; then it says to filter. */
export const BOARD_CELL_LIMIT = 2_000;
/** Pages in one request: the cells on screen after a sync, say. */
export const BOARD_PAGES_PER_REQUEST = 100;
/** Lanes one page holds at most, when it's longer to reach the selected item's lane. */
export const LANE_PAGE_LIMIT = 2_000;

const boardOptions = {
  /** The view's filters. Its limit doesn't apply: cells come a page at a time. */
  query: querySchema.default({}),
  groupBy: boardGroupBySchema.default("none"),
  /** To do, In progress and Done even for one board (unifiedConfigFor). */
  statusColumns: z.boolean().default(false),
  /** Stacks: items on no board come in, and each cell page names what's above its cards. */
  stacks: z.boolean().default(false),
};

const boardCardSchema = z.object({ item: viewItemSchema, placement: placementSchema });
export type BoardCardData = z.infer<typeof boardCardSchema>;

/** A faded card where a draft would put an item, or a draft item. */
const boardGhostSchema = boardCardSchema.extend({ draftId: z.string() });
export type BoardGhostData = z.infer<typeof boardGhostSchema>;

/**
 * An item above a page's cards, at or below the highest one of their ancestors that passes the
 * filters: whether it passes them itself (one that doesn't shows dimmed, as on the graph), how many
 * of the cell's cards are below it, on every page and with drafts, and how many of its children in
 * the cell the filters hide with nothing below them that shows.
 */
const boardParentSchema = z.object({
  item: workItemSchema,
  matches: z.boolean().default(true),
  count: z.number().int(),
  hidden: z.number().int().default(0),
  /** The column its own card is in, when it has one in this view: it passes the filters and its column is on the board. */
  column: z.string().optional(),
});
export type BoardParent = z.infer<typeof boardParentSchema>;

const boardCellSchema = z.object({
  /** The lane's key, as laneFor makes it ("all" without lanes). */
  lane: z.string(),
  /** The unified column's id. */
  column: z.string(),
  /** Only on a cell's first page. */
  ghosts: z.array(boardGhostSchema),
  cards: z.array(boardCardSchema),
  /** Where the first card sits among the cell's cards: 0 on a first page. */
  offset: z.number().int(),
  /** Cards in the cell in all. */
  total: z.number().int(),
  /** Ask with this as `after` for the next page. Null on the last one, or at the cap. */
  next: z.string().nullable(),
  /** Ask with this as `after` to read this page again; null for a first page. */
  start: z.string().nullable(),
  /** The cell has more than BOARD_CELL_LIMIT cards, and this is as far as it loads. */
  capped: z.boolean(),
  /** With `stacks`: the items above this page's cards, up to the highest that passes the filters. Empty otherwise. */
  parents: z.array(boardParentSchema).default([]),
});
export type BoardCell = z.infer<typeof boardCellSchema>;

const boardLaneSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** Cards in the lane. */
  count: z.number().int(),
  /** Cards per unified column id. */
  counts: z.record(z.string(), z.number().int()),
});
export type BoardLaneData = z.infer<typeof boardLaneSchema>;

const boardLanePageSchema = z.object({
  lanes: z.array(boardLaneSchema),
  /** Where the first lane sits among all lanes. */
  offset: z.number().int(),
  total: z.number().int(),
  /** Ask for the next lanes with this. Null on the last page. */
  next: z.string().nullable(),
});
export type BoardLanePage = z.infer<typeof boardLanePageSchema>;

export const boardRequestSchema = z.strictObject(boardOptions);
export type BoardRequest = z.input<typeof boardRequestSchema>;

export const boardSchema = z.object({
  /** Boards with a card in view, and boards drafts put ghosts on, in a stable order. */
  boards: z.array(nativeBoardSchema),
  /** Cards per unified column id. */
  totals: z.record(z.string(), z.number().int()),
  /** Items in view that aren't on any of these boards. */
  unplaced: z.number().int(),
  /** Cards whose column is no longer on their board, so they're left off: how many, and a few of them. */
  unmapped: z.object({
    count: z.number().int(),
    examples: z.array(z.object({ id: z.string(), label: z.string(), column: z.string() })),
  }),
  lanes: boardLanePageSchema,
  /** The first page of every cell of the first BOARD_FIRST_LANES lanes. */
  cells: z.array(boardCellSchema),
});
export type Board = z.infer<typeof boardSchema>;

const boardPageRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("cell"),
    lane: z.string().min(1),
    column: z.string().min(1),
    after: z.string().min(1).optional(),
    /** Cards to read when that's more than a page, to reach the selected item's card. */
    size: z.number().int().min(1).max(BOARD_CELL_LIMIT).optional(),
  }),
  z.strictObject({
    kind: z.literal("lanes"),
    after: z.string().min(1),
    /** Lanes to read when that's more than a page, to reach the selected item's lane. */
    size: z.number().int().min(1).max(LANE_PAGE_LIMIT).optional(),
  }),
]);
export type BoardPageRequest = z.infer<typeof boardPageRequestSchema>;

/** More cells or lanes of a board the first look described. */
export const boardPagesRequestSchema = z.strictObject({
  ...boardOptions,
  /** The board ids from the first look, so the columns don't have to be counted again. */
  boards: z.array(z.string().min(1)).max(1_000),
  pages: z.array(boardPageRequestSchema).min(1).max(BOARD_PAGES_PER_REQUEST),
});
export type BoardPagesRequest = z.input<typeof boardPagesRequestSchema>;

export const boardPagesSchema = z.object({ cells: z.array(boardCellSchema), lanes: z.array(boardLanePageSchema) });
export type BoardPages = z.infer<typeof boardPagesSchema>;

/** Where an item's card is on a board the first look described: POST /api/board/reveal. */
export const boardRevealRequestSchema = z.strictObject({
  ...boardOptions,
  boards: z.array(z.string().min(1)).max(1_000),
  itemId: z.string().min(1),
});
export type BoardRevealRequest = z.input<typeof boardRevealRequestSchema>;

export const boardRevealSchema = z.discriminatedUnion("found", [
  z.object({
    found: z.literal(true),
    lane: z.string(),
    column: z.string(),
    /** Lanes before its lane, for lanes that come a page at a time (by assignee); 0 otherwise, where the first look has every lane. Lanes only drafts fill aren't counted. */
    laneIndex: z.number().int(),
    /** Cards before it in its cell, its drafted cards first, as the cell's pages put them. */
    index: z.number().int(),
  }),
  /** Why the board doesn't show it, in words for a toast. */
  z.object({ found: z.literal(false), reason: z.string() }),
]);
export type BoardReveal = z.infer<typeof boardRevealSchema>;
