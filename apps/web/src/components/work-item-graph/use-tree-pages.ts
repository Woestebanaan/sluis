/**
 * The graph's pages and how they load (PLAN.md milestone 9); the Planning view's outline reads the
 * same tree through it (components/plan). Pages come from POST
 * /api/tree/levels, many in one request when several levels open at once; opening at an item
 * from POST /api/tree/reveal. A new filter
 * starts over, and an answer for an older view is dropped.
 *
 * Other exceptions under the same filters (the query's `also`, PLAN.md M21) don't start over:
 * what's loaded stays where it is and is read again with them, so opening a card's hidden
 * children leaves the rest of the canvas alone. An exception can put cards anywhere in a level,
 * so nothing is read again from a cursor then: a level's start is read from its first card, and
 * a run further in through the item it starts at (as opening the graph at an item does).
 */
import type { Query, TreeLevel, TreeReveal } from "@planner/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { addPage, replaceLevels, runsOf, type Levels } from "./loaded-tree";

export interface TreeView {
  query: Query;
  /** The Planning view's: each card also says when the planned work below it starts and ends. */
  spans?: boolean;
}

/** Pages one request may ask for (the api's limit). */
const BATCH = 200;
const EMPTY: Levels = new Map();
/** A level's start is read again a page after a page; none on the canvas is longer than this many. */
const MAX_ROUNDS = 60;
/** Runs further into a level that are read again under other exceptions; more than these load when they're opened. */
const MAX_ANCHORS = 8;

/** The view without its exceptions: pages loaded for one hold, to be read again, for another with the same filters. */
export function filtersKey(view: TreeView): string {
  const { also: _also, ...query } = view.query;
  return JSON.stringify({ ...view, query });
}

export interface TreePages {
  levels: Levels;
  /** Level keys and gap ids whose pages are on their way. */
  loading: ReadonlySet<string>;
  /** The last load that failed, if the one after it hasn't worked. */
  error: unknown;
  /** Loads pages; `markers` show as loading meanwhile. */
  load: (pages: { parent: string | null; after?: string }[], markers: string[]) => Promise<void>;
  /**
   * Reads these levels again, all their loaded runs, in one request. With `dropOthers`, the
   * levels not named go, to load again when opened: after a sync, rather than read them all.
   */
  reload: (keys: Iterable<string>, options?: { dropOthers?: boolean }) => Promise<void>;
  /** Loads what it takes to show `id`. Undefined when there's no such item. */
  reveal: (id: string) => Promise<TreeReveal | undefined>;
  /** For a change shown before the api has it (a move). */
  update: (change: (levels: Levels) => Levels) => void;
}

export function useTreePages(view: TreeView): TreePages {
  const viewKey = JSON.stringify(view);
  const baseKey = filtersKey(view);
  const [state, setState] = useState<{ viewKey: string; baseKey: string; levels: Levels; loading: ReadonlySet<string>; error: unknown; stale: boolean }>(() => ({
    viewKey,
    baseKey,
    levels: EMPTY,
    loading: new Set(),
    error: null,
    stale: false,
  }));
  // Another view starts over, also for answers still on their way. With the same filters and other
  // exceptions, what's loaded stays, marked to be read again (below).
  const kept = state.baseKey === baseKey;
  if (state.viewKey !== viewKey) setState({ viewKey, baseKey, levels: kept ? state.levels : EMPTY, loading: new Set(), error: null, stale: kept && state.levels.size > 0 });
  const current = useRef({ viewKey, view });
  current.current = { viewKey, view };

  const levels = kept ? state.levels : EMPTY;
  const loading = state.viewKey === viewKey ? state.loading : EMPTY_SET;
  const latest = useRef(levels);
  latest.current = levels;

  /** Applies a change to the pages, unless the view changed since `key`. */
  const apply = useCallback((key: string, change: (prev: typeof state) => Partial<typeof state>) => {
    setState((prev) => (prev.viewKey === key ? { ...prev, ...change(prev) } : prev));
  }, []);

  const fetchPages = useCallback(async (pages: { parent: string | null; after?: string }[]): Promise<TreeLevel[]> => {
    const { view: requested } = current.current;
    const results: TreeLevel[] = [];
    for (let i = 0; i < pages.length; i += BATCH) {
      results.push(...(await api.treeLevels({ query: requested.query, ...(requested.spans ? { spans: true } : {}), pages: pages.slice(i, i + BATCH) })));
    }
    return results;
  }, []);

  const load = useCallback(
    async (pages: { parent: string | null; after?: string }[], markers: string[]) => {
      if (pages.length === 0) return;
      const key = current.current.viewKey;
      apply(key, (prev) => ({ loading: new Set([...prev.loading, ...markers]) }));
      const done = (prev: typeof state) => {
        const next = new Set(prev.loading);
        for (const marker of markers) next.delete(marker);
        return next;
      };
      try {
        const results = await fetchPages(pages);
        apply(key, (prev) => ({ levels: results.reduce(addPage, prev.levels), loading: done(prev), error: null }));
      } catch (error) {
        apply(key, (prev) => ({ loading: done(prev), error }));
      }
    },
    [apply, fetchPages],
  );

  const reload = useCallback(
    async (keys: Iterable<string>, options: { dropOthers?: boolean } = {}) => {
      const key = current.current.viewKey;
      const wanted = new Set(keys);
      const pages = runsOf(latest.current, wanted).map(({ parent, after }) => ({ parent, ...(after ? { after } : {}) }));
      if (pages.length === 0) return;
      try {
        const results = await fetchPages(pages);
        apply(key, (prev) => ({ levels: replaceLevels(options.dropOthers ? new Map([...prev.levels].filter(([level]) => wanted.has(level))) : prev.levels, results), error: null }));
      } catch (error) {
        apply(key, () => ({ error }));
      }
    },
    [apply, fetchPages],
  );

  /**
   * Under other exceptions, everything loaded is read again from scratch, without cursors: their
   * places were counted for the view as it was. Each level's start comes a page after a page from
   * its first card, for as many cards as it had. A run further in comes through the item it
   * starts at, with the pages down to it. What's left out loads again when it's opened.
   */
  const refresh = useCallback(async () => {
    const { viewKey: key, view: requested } = current.current;
    const before = [...latest.current.values()];
    let heads = before.flatMap((level) => level.segments.filter((segment) => segment.offset === 0).map((segment) => ({ parent: level.parent, after: undefined as string | undefined, cards: segment.cards.length })));
    const anchors = before
      .flatMap((level) => level.segments.filter((segment) => segment.offset > 0).flatMap((segment) => segment.cards.flatMap((card) => (card.kind === "item" ? [card.item.id] : [])).slice(0, 1)))
      .slice(0, MAX_ANCHORS);
    try {
      const pages: TreeLevel[] = [];
      for (let round = 0; heads.length > 0 && round < MAX_ROUNDS; round++) {
        const answers = await fetchPages(heads.map(({ parent, after }) => ({ parent, ...(after ? { after } : {}) })));
        pages.push(...answers);
        // The page after each, while the level's start was longer than what's been read of it.
        heads = heads.flatMap((head, i) => {
          const page = answers[i];
          const left = head.cards - (page?.cards.length ?? 0);
          return page?.next && page.cards.length > 0 && left > 0 ? [{ parent: head.parent, after: page.next, cards: left }] : [];
        });
      }
      const found = await Promise.all(anchors.map((id) => api.treeReveal({ query: requested.query, ...(requested.spans ? { spans: true } : {}), id }).catch(() => undefined)));
      pages.push(...found.flatMap((reveal) => (reveal?.hidden === null ? reveal.levels : [])));
      apply(key, () => ({ levels: pages.reduce(addPage, EMPTY), error: null }));
    } catch (error) {
      apply(key, () => ({ error }));
    }
  }, [apply, fetchPages]);

  // Other exceptions: read what's loaded again with them. A reveal waits for it, so the pages it adds aren't replaced.
  const refreshing = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (!state.stale || state.viewKey !== viewKey) return;
    setState((prev) => (prev.viewKey === viewKey ? { ...prev, stale: false } : prev));
    const done: Promise<void> = refresh().finally(() => {
      if (refreshing.current === done) refreshing.current = null;
    });
    refreshing.current = done;
  }, [state.stale, state.viewKey, viewKey, refresh]);

  const reveal = useCallback(
    async (id: string) => {
      await refreshing.current;
      const { viewKey: key, view: requested } = current.current;
      let found: TreeReveal;
      try {
        found = await api.treeReveal({ query: requested.query, ...(requested.spans ? { spans: true } : {}), id });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return undefined;
        throw error;
      }
      if (found.hidden === null) apply(key, (prev) => ({ levels: found.levels.reduce(addPage, prev.levels) }));
      return found;
    },
    [apply],
  );

  const update = useCallback((change: (levels: Levels) => Levels) => apply(current.current.viewKey, (prev) => ({ levels: change(prev.levels) })), [apply]);

  return useMemo(
    () => ({ levels, loading, error: state.viewKey === viewKey ? state.error : null, load, reload, reveal, update }),
    [levels, loading, state.viewKey, state.error, viewKey, load, reload, reveal, update],
  );
}

const EMPTY_SET: ReadonlySet<string> = new Set();
