/**
 * What's open in a view that reads the tree a level at a time: the graph's canvas (PLAN.md
 * milestone 9) and the Planning view's outline (M20). It owns which cards are open, the first
 * look (the top level, then its cards opened), reading the children of what's opened, reading
 * everything again after a sync, and opening or closing a level at a time, as far as MAX_LOADED
 * allows.
 *
 * Exceptions (PLAN.md M21): opening a card none of whose children match the filters makes them
 * exceptions, and so does going to an item the filters leave out: it shows anyway, with a notice
 * that offers Undo. Each view says those notices in its own words.
 */
import { itemRef, type Query } from "@planner/core";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChanges } from "@/lib/changes";
import type { Exception } from "@/lib/exceptions";
import { queryKeys } from "@/lib/queries";
import { buildLoadedGraph, collapseOneLevel, expandOneLevel, expandTop, MAX_LOADED, openWithinLimit, TOP, visibleIds } from "./loaded-tree";
import { useExceptions } from "./use-exceptions";
import { filtersKey, useTreePages, type TreeView } from "./use-tree-pages";

/** A view's own words for the notices. `item` is the item as a notice names it; the numbers come written out. */
export interface OpenTreeWords {
  /** Where the item sits couldn't be read. */
  notLoaded: (item: string) => string;
  /** There's no such item. */
  gone: (item: string) => string;
  /** The view's filters leave the item out, and it became an exception. */
  shownAnyway: (item: string) => string;
  /** "Expand one level" opened `opened` of the `all` cards on the level, since the view holds up to `limit`. */
  stoppedShort: (limit: string, opened: string, all: string) => string;
}

/** Counts the times the views were told to read again: a number that's new each time, whatever the clock says. */
let reads = 0;

export function useOpenTree<Spec extends { view: string; query: Query }>({
  spec,
  onChange,
  view,
  words,
}: {
  spec: Spec;
  onChange: (spec: Spec, options?: { replace?: boolean }) => void;
  /** What the view reads of the tree: its filters, without the page's size. */
  view: TreeView;
  words: OpenTreeWords;
}) {
  const { notice } = useChanges();
  // What's open stays open under other exceptions: only another filter starts from the top again.
  const viewKey = useMemo(() => filtersKey(view), [view]);
  const pages = useTreePages(view);
  const exceptions = useExceptions(spec, onChange);

  // What's expanded, per view. `opened`: the top level's cards were opened.
  const [state, setState] = useState<{ viewKey: string; expanded: ReadonlySet<string>; opened: boolean }>({ viewKey, expanded: new Set(), opened: false });
  const current = state.viewKey === viewKey ? state : { viewKey, expanded: new Set<string>(), opened: false };
  if (current !== state) setState(current);
  const { expanded, opened } = current;
  const setExpanded = useCallback(
    (update: (prev: ReadonlySet<string>) => ReadonlySet<string>) => setState((prev) => (prev.viewKey === viewKey ? { ...prev, expanded: update(prev.expanded) } : prev)),
    [viewKey],
  );

  const graph = useMemo(() => buildLoadedGraph(pages.levels, expanded), [pages.levels, expanded]);

  // The first look: the top level's first page, then its cards opened.
  const topLoaded = pages.levels.has(TOP);
  useEffect(() => {
    if (!topLoaded && !pages.loading.has(TOP)) void pages.load([{ parent: null }], [TOP]);
  }, [topLoaded, pages]);
  useEffect(() => {
    if (!topLoaded || opened) return;
    setState((prev) => (prev.viewKey === viewKey ? { ...prev, expanded: new Set([...prev.expanded, ...expandTop(graph)]), opened: true } : prev));
  }, [topLoaded, opened, graph, viewKey]);

  /** What shows, depth-first: the cards, and a gap where cards aren't loaded. */
  const visible = useMemo(() => visibleIds(graph, expanded), [graph, expanded]);

  // Opened cards whose children haven't been read: one request for all of them.
  const unread = useMemo(() => visible.filter((id) => graph.gaps.get(id)?.unread), [visible, graph]);
  useEffect(() => {
    const waiting = unread.filter((id) => !pages.loading.has(id));
    if (waiting.length > 0) void pages.load(waiting.map((id) => ({ parent: graph.gaps.get(id)!.parent })), waiting);
  }, [unread, graph, pages]);

  const toggle = useCallback(
    (id: string) => {
      const card = graph.cards.get(id);
      // None of its children match the filters ("0/40"): opening it shows them anyway, as exceptions.
      if (card && card.childCount === 0 && card.childTotal > 0) {
        if (exceptions.add({ kind: "children", id })) setExpanded((prev) => (prev.has(id) ? prev : new Set([...prev, id])));
        return;
      }
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [graph, exceptions, setExpanded],
  );

  /** A gap was clicked: its next page, or the children the filters leave out. */
  const loadMore = useCallback(
    (gapId: string) => {
      const gap = graph.gaps.get(gapId);
      if (!gap || pages.loading.has(gapId)) return;
      // "Show 37 that don't match": the card's other children, as exceptions. They come with its level, read again.
      if (gap.rest) {
        if (gap.parent !== null) exceptions.add({ kind: "children", id: gap.parent });
        return;
      }
      void pages.load([{ parent: gap.parent, ...(gap.after ? { after: gap.after } : {}) }], [gapId]);
    },
    [graph, pages, exceptions],
  );

  // A sync or a change elsewhere: read the levels that show again, in one request.
  const epoch = useQuery({ queryKey: [...queryKeys.views, spec.view], queryFn: () => ++reads, staleTime: Infinity });
  const seenEpoch = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (epoch.data === undefined) return;
    const before = seenEpoch.current;
    seenEpoch.current = epoch.data;
    if (before === undefined || before === epoch.data) return;
    void pages.reload([TOP, ...visible.filter((id) => expanded.has(id) && pages.levels.has(id))], { dropOthers: true });
  }, [epoch.data, visible, expanded, pages]);

  /**
   * Loads the levels down to `id` and opens them; `arrived` then takes the view there. With filters
   * that leave it out, it becomes an exception and shows anyway (PLAN.md M21): this runs again once
   * the view has it (below), and a notice says so, with Undo.
   */
  const awaited = useRef<{ id: string; arrived: () => void } | null>(null);
  const reveal = useCallback(
    async (id: string, arrived: () => void) => {
      let found;
      try {
        found = await pages.reveal(id);
      } catch {
        return notice(words.notLoaded(itemRef(id)));
      }
      if (!found) return notice(words.gone(itemRef(id)));
      if (found.hidden) {
        const exception: Exception = { kind: "item", id };
        // An exception shows, so this is an answer from before the view had it.
        if (exceptions.has(exception)) return notice(`${itemRef(id)} doesn't match these filters, and nothing under it does. Clear the filters to see it.`, "info");
        if (!exceptions.add(exception)) return;
        awaited.current = { id, arrived };
        return notice(words.shownAnyway(itemRef(id)), "info", { label: "Undo", onClick: () => exceptions.remove(exception) });
      }
      setExpanded((prev) => (found.path.every((step) => prev.has(step)) ? prev : new Set([...prev, ...found.path])));
      arrived();
    },
    [pages, notice, words, setExpanded, exceptions],
  );
  // Once the view has the exception, open the tree down to the item it was made for.
  useEffect(() => {
    const target = awaited.current;
    if (!target || !exceptions.has({ kind: "item", id: target.id })) return;
    awaited.current = null;
    void reveal(target.id, target.arrived);
  }, [spec.query, reveal, exceptions]);

  const expandedOneMore = expandOneLevel(graph, expanded);
  const collapsedOneLess = collapseOneLevel(graph, expanded);
  /** Opens the next level, as far as MAX_LOADED allows, and says when it stopped short. */
  const expandLevel = () => {
    const toOpen = [...expandedOneMore].filter((id) => !expanded.has(id));
    const opening = openWithinLimit(graph, pages.levels, toOpen);
    if (opening.length < toOpen.length) notice(words.stoppedShort(MAX_LOADED.toLocaleString(), opening.length.toLocaleString(), toOpen.length.toLocaleString()), "info");
    if (opening.length > 0) setExpanded((prev) => new Set([...prev, ...opening]));
  };

  return {
    pages,
    graph,
    expanded,
    setExpanded,
    opened,
    topLoaded,
    visible,
    unread,
    toggle,
    loadMore,
    reveal,
    expandLevel,
    canExpand: expandedOneMore !== expanded,
    collapseLevel: () => setExpanded(() => collapsedOneLess),
    canCollapse: collapsedOneLess !== expanded,
  };
}
