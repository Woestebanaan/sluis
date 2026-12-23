/**
 * The graph's loaded pages, and the tree they make (PLAN.md milestone 9). The api sends one
 * level of the tree a page at a time (POST /api/tree/levels), so the graph holds, for each
 * level it has opened, runs of cards at their place in the level. Between and after them are
 * cards it hasn't loaded yet; each such gap shows as a "more" card that loads the next page.
 *
 * With filters, a card whose level is open ends it with one more card for the children the
 * filters leave out ("Show 37 that don't match"): opening it makes them exceptions (PLAN.md M21).
 *
 * Pure: the graph keeps the pages in state and builds the tree from them on every change.
 */
import { TREE_PAGE, type Source, type TreeCard, type TreeGroup, type TreeLevel, type ViewItem, type WorkTree } from "@planner/core";

/** The top level's key. Any other level's is its parent's id. */
export const TOP = "";
export const levelKey = (parent: string | null) => parent ?? TOP;
const parentOfKey = (key: string): string | null => (key === TOP ? null : key);

/** A run of loaded cards, at `offset` in its level. */
interface Segment {
  offset: number;
  cards: TreeCard[];
  /** The cursor for the page after this run; null when it reaches the end. */
  next: string | null;
  /** The cursor that reads the run's first page again; null for the level's first page. */
  start: string | null;
}

interface LevelPages {
  parent: string | null;
  total: number;
  filtered: boolean;
  /** By offset, none overlapping. */
  segments: Segment[];
}

export type Levels = ReadonlyMap<string, LevelPages>;

const cardId = (card: TreeCard) => (card.kind === "item" ? card.item.id : card.group.id);

/** Merges two touching or overlapping runs; `b` is the newer read where they overlap. */
function mergeSegments(a: Segment, b: Segment): Segment {
  const first = a.offset <= b.offset ? a : b;
  const byPosition = new Map<number, TreeCard>();
  a.cards.forEach((card, i) => byPosition.set(a.offset + i, card));
  b.cards.forEach((card, i) => byPosition.set(b.offset + i, card));
  const end = Math.max(a.offset + a.cards.length, b.offset + b.cards.length);
  const seen = new Set<string>();
  const cards: TreeCard[] = [];
  for (let position = first.offset; position < end; position++) {
    const card = byPosition.get(position);
    if (!card || seen.has(cardId(card))) continue;
    seen.add(cardId(card));
    cards.push(card);
  }
  const last = b.offset + b.cards.length >= a.offset + a.cards.length ? b : a;
  return { offset: first.offset, cards, next: last.next, start: first.start };
}

/** A level's runs with one more page in it, merged with any run it touches or overlaps. */
function withSegment(segments: readonly Segment[], added: Segment): Segment[] {
  let merged = added;
  const rest: Segment[] = [];
  for (const segment of segments) {
    const touches = segment.offset <= merged.offset + merged.cards.length && merged.offset <= segment.offset + segment.cards.length;
    if (touches) merged = segment === merged ? merged : mergeSegments(segment, merged);
    else rest.push(segment);
  }
  // A card can only be in one place: an earlier run that holds one of these cards loses it.
  const ids = new Set(merged.cards.map(cardId));
  const others = rest.map((segment) => ({ ...segment, cards: segment.cards.filter((card) => !ids.has(cardId(card))) })).filter((segment) => segment.cards.length > 0 || segment.next !== null);
  return [...others, merged].sort((x, y) => x.offset - y.offset);
}

/** The pages with one more page in its level. */
export function addPage(levels: Levels, page: TreeLevel): Levels {
  const key = levelKey(page.parent);
  const level = levels.get(key);
  const segment: Segment = { offset: page.offset, cards: page.cards, next: page.next, start: page.start };
  const next = new Map(levels);
  next.set(key, {
    parent: page.parent,
    total: page.total,
    filtered: page.filtered,
    segments: level ? withSegment(level.segments, segment) : [segment],
  });
  return next;
}

/** The pages with these levels read again from scratch: what was loaded of them before is replaced. */
export function replaceLevels(levels: Levels, pages: readonly TreeLevel[]): Levels {
  const fresh = new Map<string, LevelPages>();
  for (const page of pages) {
    const key = levelKey(page.parent);
    const level = fresh.get(key);
    const segment: Segment = { offset: page.offset, cards: page.cards, next: page.next, start: page.start };
    fresh.set(key, { parent: page.parent, total: page.total, filtered: page.filtered, segments: level ? withSegment(level.segments, segment) : [segment] });
  }
  return new Map([...levels, ...fresh]);
}

/** For reading again: each loaded run's first page, and how many cards the run holds. */
export function runsOf(levels: Levels, keys: Iterable<string>): { parent: string | null; after?: string; cards: number }[] {
  return [...keys].flatMap((key) =>
    (levels.get(key)?.segments ?? []).map((segment) => ({ parent: parentOfKey(key), ...(segment.start ? { after: segment.start } : {}), cards: segment.cards.length })),
  );
}

/** Cards in a level the graph hasn't loaded, shown as one "more" card. */
export interface Gap {
  id: string;
  parent: string | null;
  /** Where the missing cards start in their level, and how many there are. */
  offset: number;
  count: number;
  /** The cursor to load them from; null loads the level's first page. */
  after: string | null;
  /** Their level hasn't been read yet: its parent was just opened. */
  unread: boolean;
  system: Source;
  /**
   * Not cards to load: the children of `parent` that the filters leave out. Opening it makes
   * them exceptions, and they load with the level.
   */
  rest?: true;
}

export const isGapId = (id: string) => id.startsWith("more:") || id.startsWith("rest:");
const gapId = (key: string, offset: number) => `more:${key}:${offset}`;
const restId = (parent: string) => `rest:${parent}`;

/** The children of a card that the view's filters leave out: with filters, "3 of 40" leaves 37. */
const hiddenChildren = (card: TreeCard) => Math.max(0, card.childTotal - card.childCount);

export interface LoadedGraph {
  /** The loaded cards as a tree, with gaps among the children where cards aren't loaded. */
  tree: WorkTree;
  cards: ReadonlyMap<string, TreeCard>;
  gaps: ReadonlyMap<string, Gap>;
  /** Cards loaded, gaps left out. */
  loadedCount: number;
}

const systemOfCard = (card: TreeCard): Source => (card.kind === "item" ? card.item.source.system : card.group.system);

/**
 * The tree the pages make. `expanded` cards whose level isn't loaded yet get one gap for all
 * their children, so the graph can show that they're coming.
 */
export function buildLoadedGraph(levels: Levels, expanded: ReadonlySet<string>): LoadedGraph {
  const items = new Map<string, ViewItem>();
  const groups = new Map<string, TreeGroup>();
  const cards = new Map<string, TreeCard>();
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const gaps = new Map<string, Gap>();
  let roots: string[] = [];

  const listOf = (key: string, level: LevelPages): string[] => {
    const ids: string[] = [];
    let position = 0;
    let previous: Segment | undefined;
    let system: Source = "jira";
    const addGap = (offset: number, count: number, after: string | null) => {
      if (count <= 0) return;
      const id = gapId(key, offset);
      gaps.set(id, { id, parent: level.parent, offset, count, after, unread: false, system });
      ids.push(id);
    };
    for (const segment of level.segments) {
      if (segment.offset > position) addGap(position, segment.offset - position, previous?.next ?? null);
      for (const card of segment.cards) {
        const id = cardId(card);
        if (cards.has(id)) continue;
        cards.set(id, card);
        if (card.kind === "item") items.set(id, card.item);
        else groups.set(id, card.group);
        system = systemOfCard(card);
        ids.push(id);
      }
      position = segment.offset + segment.cards.length;
      previous = segment;
    }
    if (previous?.next) addGap(position, Math.max(1, level.total - position), previous.next);
    return ids;
  };

  const top = levels.get(TOP);
  if (top) roots = listOf(TOP, top);
  // Levels hang under cards, so read them from the top down; a level whose card isn't loaded stays out.
  const queue = [...roots];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const card = cards.get(id);
    if (!card || card.childCount === 0) continue;
    const level = levels.get(id);
    let ids: string[];
    if (level) {
      ids = listOf(id, level);
      // After the ones that match: the rest, to show as exceptions.
      const rest = hiddenChildren(card);
      if (level.filtered && rest > 0) {
        const gid = restId(id);
        gaps.set(gid, { id: gid, parent: id, offset: card.childCount, count: rest, after: null, unread: false, system: systemOfCard(card), rest: true });
        ids.push(gid);
      }
    } else if (expanded.has(id)) {
      const gid = gapId(id, 0);
      gaps.set(gid, { id: gid, parent: id, offset: 0, count: card.childCount, after: null, unread: true, system: systemOfCard(card) });
      ids = [gid];
    } else continue;
    children.set(id, ids);
    for (const child of ids) {
      parent.set(child, id);
      queue.push(child);
    }
  }

  const depth = new Map<string, number>();
  const stack: [string, number][] = roots.map((id) => [id, 0]);
  while (stack.length > 0) {
    const [id, d] = stack.pop()!;
    if (depth.has(id)) continue;
    depth.set(id, d);
    for (const child of children.get(id) ?? []) stack.push([child, d + 1]);
  }

  return { tree: { items, groups, parent, children, roots, depth }, cards, gaps, loadedCount: cards.size };
}

/** Depth-first: what's on the canvas. A card's children show when it's expanded; gaps have none. */
export function visibleIds(graph: LoadedGraph, expanded: ReadonlySet<string>): string[] {
  const visible: string[] = [];
  const walk = (id: string) => {
    visible.push(id);
    if (expanded.has(id)) for (const child of graph.tree.children.get(id) ?? []) walk(child);
  };
  graph.tree.roots.forEach(walk);
  return visible;
}

const hasChildren = (graph: LoadedGraph, id: string) => (graph.cards.get(id)?.childCount ?? 0) > 0;

/** Opened so that the top level's cards show their children: the graph's first look. */
export const expandTop = (graph: LoadedGraph): Set<string> => new Set(graph.tree.roots.filter((id) => hasChildren(graph, id)));

/** "Expand one level": every card on the canvas with children that are hidden. Same set when there's nothing to open. */
export function expandOneLevel(graph: LoadedGraph, expanded: ReadonlySet<string>): ReadonlySet<string> {
  const toOpen = visibleIds(graph, expanded).filter((id) => !expanded.has(id) && hasChildren(graph, id));
  return toOpen.length === 0 ? expanded : new Set([...expanded, ...toOpen]);
}

/** "Expand one level" stops here: dagre and the browser slow down well before a million cards. */
export const MAX_LOADED = 2_000;

/**
 * Which of `ids`, in their order, "Expand one level" opens: as many as keep what's loaded within
 * MAX_LOADED. A card whose level is loaded costs nothing, another the first page of its children.
 */
export function openWithinLimit(graph: LoadedGraph, levels: Levels, ids: readonly string[]): string[] {
  let room = MAX_LOADED - graph.loadedCount;
  const opening: string[] = [];
  for (const id of ids) {
    const cost = levels.has(id) ? 0 : Math.min(TREE_PAGE, graph.cards.get(id)?.childCount ?? 0);
    if (cost > room) break;
    room -= cost;
    opening.push(id);
  }
  return opening;
}

/** "Collapse one level": closes the deepest open level on the canvas. Same set when only the top level shows. */
export function collapseOneLevel(graph: LoadedGraph, expanded: ReadonlySet<string>): ReadonlySet<string> {
  const open = visibleIds(graph, expanded).filter((id) => expanded.has(id) && hasChildren(graph, id));
  if (open.length === 0) return expanded;
  const deepest = Math.max(...open.map((id) => graph.tree.depth.get(id) ?? 0));
  const next = new Set(expanded);
  for (const id of open) if (graph.tree.depth.get(id) === deepest) next.delete(id);
  return next;
}

/**
 * A card moved under another parent at once, before the change is applied: out of its level,
 * first in `to`'s level when that's loaded, and each parent's counts changed by one. `to` is a
 * card's id, or a group's for "no parent". The levels read again after the change replace this.
 */
export function moveCard(levels: Levels, id: string, to: string, parentId: string | null): Levels {
  let moving: TreeCard | undefined;
  let from: string | undefined;
  for (const [key, level] of levels) {
    for (const segment of level.segments) {
      const found = segment.cards.find((card) => cardId(card) === id);
      if (found) {
        moving = found;
        from = key;
      }
    }
  }
  if (!moving || from === undefined || from === to) return levels;
  const moved: TreeCard =
    moving.kind === "item" ? { ...moving, item: parentId ? { ...moving.item, parentId } : (({ parentId: _old, ...rest }) => rest)(moving.item) } : moving;
  const recount = (card: TreeCard): TreeCard => {
    const change = cardId(card) === from ? -1 : cardId(card) === to ? 1 : 0;
    return change === 0 ? card : { ...card, childCount: Math.max(0, card.childCount + change), childTotal: Math.max(0, card.childTotal + change) };
  };
  const next = new Map<string, LevelPages>();
  for (const [key, level] of levels) {
    let removedAt: number | undefined;
    let segments = level.segments.map((segment) => {
      if (key !== from) return segment;
      const index = segment.cards.findIndex((card) => cardId(card) === id);
      if (index < 0) return removedAt !== undefined && segment.offset > removedAt ? { ...segment, offset: segment.offset - 1 } : segment;
      removedAt = segment.offset + index;
      return { ...segment, cards: segment.cards.filter((_, i) => i !== index) };
    });
    let total = level.total - (key === from ? 1 : 0);
    if (key === to) {
      const first = segments[0];
      if (first && first.offset === 0) segments = [{ ...first, cards: [moved, ...first.cards] }, ...segments.slice(1).map((segment) => ({ ...segment, offset: segment.offset + 1 }))];
      total += 1;
    }
    next.set(key, { ...level, total, segments: segments.map((segment) => ({ ...segment, cards: segment.cards.map(recount) })) });
  }
  return next;
}
