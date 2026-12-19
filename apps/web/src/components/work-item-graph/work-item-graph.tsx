/**
 * The graph: each tool's own tree of work items (Epic, Feature, Story, Task), Jira's
 * and Azure DevOps' side by side, laid out by dagre on a React Flow canvas.
 *
 * It loads one level at a time (PLAN.md milestone 9): the top level's first page, and the
 * children of each card as it's opened, 50 at a time, from the api. A level with more cards
 * than it loaded ends in a "more" card. Filters keep matches under their real parents; a
 * parent that's only there for what's below it shows dimmed. Opening at an item (from the URL,
 * the details or the command menu) asks the api where it sits and loads the pages down to it.
 *
 * Exceptions (PLAN.md M21): an item the filters hide becomes one when it's opened here, and
 * shows anyway. A card says how many children it has in all ("3/40"); opening the ones that
 * don't match makes them exceptions too. They're in the URL with the filters (the query's
 * `also`), and what's open on the canvas stays as it is when they change.
 *
 * What it shows lives in the URL (the filters and the selected item), so a graph can be linked
 * to and back and forward work. Done items show unless the Status filter leaves them out. What's expanded and
 * the zoom are local to the page. Opening or closing cards, one or a level of them from the toolbar, leaves the
 * canvas where I put it: only the first look, an item being opened and the canvas's own buttons move it.
 *
 * The toolbar is on the filter bar's line, where every view's own tools are (components/view-tools.tsx,
 * graph-toolbar.tsx). Its "Go to the selected item" also answers the middle mouse button pressed twice.
 *
 * Changing a parent drafts it, and nothing reaches the tool until I apply it: dragging a
 * card onto another, or Change and Remove in the details, each save a draft. The card moves
 * at once, with the dashed outline drafts have, and goes back if the draft isn't saved; then
 * the levels it touched load again. The toast offers
 * Apply when the app can change that tool; the item's details (Activity) have Apply,
 * Discard and Edit too.
 *
 * The + on a card opens the New item dialog for an item under it (components/new-item-dialog.tsx):
 * saved, the draft item shows under its parent and its details open.
 *
 * The links between cards on the canvas (blocks, relates to, ...) show as dashed lines, from
 * POST /api/tree/links (relation-lines.ts, relation-edge.tsx), as drafts would leave them when the
 * view shows drafts. The toolbar turns them off and on, remembered in this browser.
 */
import { checkMove, displayId, isGroupId, itemRef, TOOL_HAS_FEATURES, TREE_LINKS_MAX, TREE_PAGE, type HierarchyOptions, type Meta, type WorkItem } from "@planner/core";
import {
  Background,
  BackgroundVariant,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  useStoreApi,
  type EdgeTypes,
  type FitViewOptions,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
} from "@xyflow/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { NewItemDialog } from "@/components/new-item-dialog";
import { RequestProblem } from "@/components/problem-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useDetailsControls } from "@/lib/details";
import { canWrite } from "@/lib/editing";
import { hasException, type Exception } from "@/lib/exceptions";
import { childChoice } from "@/lib/new-item";
import { queryKeys, useMeta } from "@/lib/queries";
import { remember, remembered } from "@/lib/remembered";
import { showsDrafts, type GraphSpec } from "@/lib/view-spec";
import { draftOf } from "@/components/draft-mark";
import { DragHint, type DragHintState } from "./drag-hint";
import { WorkItemGraphContext } from "./graph-context";
import { useGraphDetails } from "./graph-details";
import { GraphToolbar } from "./graph-toolbar";
import { ViewTools } from "@/components/view-tools";
import { findNodeAt, layoutTree, NODE_HEIGHT, NODE_WIDTH, START_ZOOM, startViewport, toFlowNodes, type GraphFlowNode } from "./layout";
import { RelationEdge } from "./relation-edge";
import { relationEdges } from "./relation-lines";
import { buildLoadedGraph, collapseOneLevel, expandOneLevel, expandTop, isGapId, levelKey, moveCard, TOP, visibleIds, type LoadedGraph } from "./loaded-tree";
import { useExceptions } from "./use-exceptions";
import { filtersKey, useTreePages, type TreeView } from "./use-tree-pages";
import { MoreCardsNode, WorkItemGroupNode, WorkItemNode } from "./work-item-node";

// Outside the component, so React Flow doesn't see new node types on every render.
const nodeTypes: NodeTypes = { workItem: WorkItemNode, workItemGroup: WorkItemGroupNode, moreCards: MoreCardsNode };
const edgeTypes: EdgeTypes = { relation: RelationEdge };
/**
 * No "React Flow" link in the canvas's corner (asked for on 2026-12-04). The library is MIT, so
 * hiding it is allowed. Its makers ask those who hide it to subscribe: "attribution visible, no
 * subscription needed; no attribution, please subscribe" (https://reactflow.dev/remove-attribution,
 * read 2026-12-04). That's mine to weigh; `false` here puts the link back.
 */
const proOptions = { hideAttribution: true };

/** Whether the links between cards show, remembered in this browser. They do unless I turned them off. */
const LINKS_KEY = "planner.graph.links";

// maxZoom 1 keeps a few cards (only epics, say) from being blown up to fill the screen.
const FIT_VIEW_OPTIONS: FitViewOptions = { padding: 0.15, maxZoom: 1 };
/** "Expand one level" stops here: dagre and the browser slow down well before a million cards. */
const MAX_LOADED_CARDS = 2_000;

/**
 * "overview" is the first look: it fits the whole tree when its cards stay readable, and otherwise starts at its
 * top-left corner. Opening or closing cards, one or a level of them, asks for nothing: the canvas stays where I put it.
 */
type ViewportRequest = { kind: "overview" } | { kind: "focus"; id: string; keepZoom?: boolean; instant?: boolean };
type Reveal = { id: string; keepZoom?: boolean };

export interface WorkItemGraphProps {
  spec: GraphSpec;
  /** `replace`: the address changes without a step in the history, for an exception the graph adds on its own. */
  onChange: (spec: GraphSpec, options?: { replace?: boolean }) => void;
}

export function WorkItemGraph(props: WorkItemGraphProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {/* The selected item's details are in the sidebar beside the page (DetailsSidebar). */}
      <div className="relative flex min-h-48 min-w-0 flex-1 overflow-hidden rounded-xl border bg-card">
        <ReactFlowProvider>
          <Canvas {...props} />
        </ReactFlowProvider>
      </div>
    </div>
  );
}

/** Whether a project has a Feature level, from the types the sync found. Azure DevOps' Basic process has none. */
function hierarchyFor(meta: Meta | undefined, items: Iterable<WorkItem>): HierarchyOptions {
  const withFeatures = new Set([...items].filter((item) => item.kind === "feature").map((item) => `${item.source.system}:${item.source.project}`));
  return {
    hasFeatures: (system, project) => {
      const known = meta?.projects.find((p) => p.source === system && p.key === project);
      if (known && known.types.length > 0) return known.types.some((type) => type.kind === "feature");
      return TOOL_HAS_FEATURES[system] || withFeatures.has(`${system}:${project}`);
    },
  };
}

/** Two presses of a mouse button this close in time (ms) and place (px) are a double click, as most systems set it. */
const DOUBLE_CLICK = { ms: 500, px: 8 };
const isDoubleClick = (first: { at: number; x: number; y: number }, second: { at: number; x: number; y: number }): boolean =>
  second.at - first.at <= DOUBLE_CLICK.ms && Math.hypot(second.x - first.x, second.y - first.y) <= DOUBLE_CLICK.px;

/** The level a card sits in: its tree parent's, or the top level's. */
const levelOfCard = (graph: LoadedGraph, id: string) => levelKey(graph.tree.parent.get(id) ?? null);

function Canvas({ spec, onChange }: WorkItemGraphProps) {
  const { data: meta } = useMeta();
  const { saveDraft, notice } = useChanges();
  const focusId = spec.focus ?? null;
  const view = useMemo<TreeView>(() => {
    const { limit: _limit, ...query } = spec.query;
    return { query: { ...query, includeDrafts: showsDrafts(spec.query) } };
  }, [spec.query]);
  // What's open stays open under other exceptions: only another filter starts from the top again.
  const viewKey = useMemo(() => filtersKey(view), [view]);
  const pages = useTreePages(view);

  // What's expanded, per view: another filter starts from the top again.
  // `opened`: the top level's cards were opened; `settled`: their children came, and the canvas fitted them.
  const [expandState, setExpandState] = useState<{ viewKey: string; expanded: ReadonlySet<string>; opened: boolean; settled: boolean }>({
    viewKey,
    expanded: new Set(),
    opened: false,
    settled: false,
  });
  const current = expandState.viewKey === viewKey ? expandState : { viewKey, expanded: new Set<string>(), opened: false, settled: false };
  if (current !== expandState) setExpandState(current);
  const { expanded } = current;
  const setExpanded = useCallback(
    (update: (prev: ReadonlySet<string>) => ReadonlySet<string>) =>
      setExpandState((state) => (state.viewKey === viewKey ? { ...state, expanded: update(state.expanded) } : state)),
    [viewKey],
  );

  const graph = useMemo(() => buildLoadedGraph(pages.levels, expanded), [pages.levels, expanded]);
  const { tree } = graph;
  const hierarchy = useMemo(() => hierarchyFor(meta, tree.items.values()), [meta, tree]);
  // With drafts on, a card shows what drafts would make it, so it moves once they're applied or discarded; a draft
  // item isn't in the tool yet. A move is a draft, so it doesn't need a write token: applying it does.
  const canEdit = useCallback((item: WorkItem) => !draftOf(item), []);

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; position: { x: number; y: number } } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; valid: boolean } | null>(null);
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [hint, setHint] = useState<DragHintState | null>(null);

  const { fitView, setCenter, setViewport, getZoom } = useReactFlow();
  const store = useStoreApi<GraphFlowNode>();
  const paneWidth = useStore((state) => state.width);
  const [viewportRequest, setViewportRequest] = useState<ViewportRequest | null>(null);

  // The first look: the top level's first page, then its cards opened.
  const topLoaded = pages.levels.has(TOP);
  useEffect(() => {
    if (!topLoaded && !pages.loading.has(TOP)) void pages.load([{ parent: null }], [TOP]);
  }, [topLoaded, pages]);
  useEffect(() => {
    if (!topLoaded || current.opened) return;
    setExpandState((state) => (state.viewKey === viewKey ? { ...state, expanded: new Set([...state.expanded, ...expandTop(graph)]), opened: true } : state));
  }, [topLoaded, current.opened, graph, viewKey]);

  const exceptions = useExceptions(spec, onChange);
  const addException = exceptions.add;

  const toggle = useCallback(
    (id: string) => {
      const card = graph.cards.get(id);
      // None of its children match the filters ("0/40"): opening it shows them anyway, as exceptions.
      if (card && card.childCount === 0 && card.childTotal > 0) {
        if (addException({ kind: "children", id })) setExpanded((prev) => (prev.has(id) ? prev : new Set([...prev, id])));
        return;
      }
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [graph, addException, setExpanded],
  );

  // 1. What's visible, 2. dagre positions (only when that changes), 3. React Flow nodes.
  const visible = useMemo(() => visibleIds(graph, expanded), [graph, expanded]);

  // Opened cards whose children haven't been read: one request for all of them.
  const unread = useMemo(() => visible.filter((id) => graph.gaps.get(id)?.unread), [visible, graph]);
  useEffect(() => {
    const waiting = unread.filter((id) => !pages.loading.has(id));
    if (waiting.length > 0) void pages.load(waiting.map((id) => ({ parent: graph.gaps.get(id)!.parent })), waiting);
  }, [unread, graph, pages]);

  // The first look is in once the top level's children are: fit it then, unless an item from the URL is the place to start.
  useEffect(() => {
    if (!current.opened || current.settled || unread.length > 0) return;
    setExpandState((state) => (state.viewKey === viewKey ? { ...state, settled: true } : state));
    if (!focusId) setViewportRequest({ kind: "overview" });
  }, [current.opened, current.settled, unread, viewKey, focusId]);

  const loadMore = useCallback(
    (gapId: string) => {
      const gap = graph.gaps.get(gapId);
      if (!gap || pages.loading.has(gapId)) return;
      // "Show 37 that don't match": the card's other children, as exceptions. They come with its level, read again.
      if (gap.rest) {
        if (gap.parent !== null) addException({ kind: "children", id: gap.parent });
        return;
      }
      void pages.load([{ parent: gap.parent, ...(gap.after ? { after: gap.after } : {}) }], [gapId]);
    },
    [graph, pages, addException],
  );

  const layout = useMemo(() => layoutTree(graph, visible), [graph, visible]);

  // The links between cards: asked for every loaded item, so closing and opening a loaded level asks for nothing new.
  const [linksShown, setLinksShown] = useState(() => remembered(LINKS_KEY, (text) => (text === "true" ? true : text === "false" ? false : undefined), true));
  const onLinksShownChange = useCallback((shown: boolean) => {
    setLinksShown(shown);
    remember(LINKS_KEY, String(shown));
  }, []);
  const linkIds = useMemo(() => {
    const loaded = [...tree.items.keys()].sort();
    return loaded.length <= TREE_LINKS_MAX ? loaded : visible.filter((id) => tree.items.has(id)).slice(0, TREE_LINKS_MAX);
  }, [tree, visible]);
  const linkIdsKey = useMemo(() => linkIds.join(" "), [linkIds]);
  const includeDrafts = view.query.includeDrafts === true;
  const links = useQuery({
    queryKey: [...queryKeys.views, "graph-links", includeDrafts, linkIdsKey],
    queryFn: () => api.treeLinks({ ids: linkIds, includeDrafts }),
    enabled: linksShown && linkIds.length > 1,
    placeholderData: keepPreviousData,
  });
  const shownIds = useMemo(() => new Set(visible), [visible]);
  const linkEdges = useMemo(
    () => (linksShown && links.data ? relationEdges(links.data, shownIds, tree.items, focusId) : []),
    [linksShown, links.data, shownIds, tree, focusId],
  );
  const edges = useMemo(() => (linkEdges.length > 0 ? [...layout.edges, ...linkEdges] : layout.edges), [layout.edges, linkEdges]);
  const nodes = useMemo(
    () =>
      toFlowNodes(graph, visible, layout, {
        expanded,
        loadingIds: pages.loading,
        onLoadMore: loadMore,
        selectedId: focusId,
        highlightedId,
        onToggle: toggle,
        canEdit,
        hierarchy,
        drag,
        dropTarget,
        savingIds,
      }),
    [graph, visible, layout, expanded, pages.loading, loadMore, focusId, highlightedId, toggle, canEdit, hierarchy, drag, dropTarget, savingIds],
  );

  useEffect(() => {
    // The canvas has no size until React Flow has measured it.
    if (!viewportRequest || paneWidth === 0) return;
    // A card being revealed may not be laid out yet: wait for it.
    if (viewportRequest.kind === "focus" && !layout.positions.has(viewportRequest.id)) return;
    const frame = requestAnimationFrame(() => {
      if (viewportRequest.kind === "overview") {
        const { width, height } = store.getState();
        const start = startViewport(layout, width, height, FIT_VIEW_OPTIONS.padding as number);
        void (start ? setViewport(start) : fitView(FIT_VIEW_OPTIONS));
      } else {
        const position = layout.positions.get(viewportRequest.id)!;
        void setCenter(position.x + NODE_WIDTH / 2, position.y + NODE_HEIGHT / 2, {
          zoom: viewportRequest.keepZoom ? getZoom() : Math.max(getZoom(), START_ZOOM),
          duration: viewportRequest.instant ? 0 : 500,
        });
      }
      setViewportRequest(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [viewportRequest, paneWidth, layout, store, fitView, setViewport, setCenter, getZoom]);

  const select = useCallback(
    (id: string | null) => {
      const { focus: _focus, ...rest } = spec;
      onChange(id ? { ...rest, focus: id } : rest);
    },
    [spec, onChange],
  );

  /**
   * Loads the levels down to `id`, opens them and pans there. With filters that leave it out,
   * it becomes an exception and shows anyway (PLAN.md M21): the graph comes back here once the
   * view has it (below), and a notice says so, with Undo.
   */
  const awaited = useRef<Reveal | null>(null);
  const reveal = useCallback(
    async (target: Reveal) => {
      let found;
      try {
        found = await pages.reveal(target.id);
      } catch {
        return notice(`Couldn't load where ${itemRef(target.id)} sits in the graph. Try again.`);
      }
      if (!found) return notice(`There's no ${itemRef(target.id)} in the graph. It may be gone from its tool.`);
      if (found.hidden) {
        const exception: Exception = { kind: "item", id: target.id };
        // An exception shows, so this is "Hide done", or an answer from before the view had it.
        if (found.hidden !== "filters" || exceptions.has(exception)) {
          return notice(`${itemRef(target.id)} doesn't match these filters, and nothing under it does. Clear the filters to see it.`, "info");
        }
        if (!addException(exception)) return;
        awaited.current = target;
        return notice(`${itemRef(target.id)} doesn't match the filters. Showing it anyway.`, "info", { label: "Undo", onClick: () => exceptions.remove(exception) });
      }
      setExpanded((prev) => (found.path.every((id) => prev.has(id)) ? prev : new Set([...prev, ...found.path])));
      setViewportRequest({ kind: "focus", ...target });
    },
    [pages, notice, setExpanded, addException, exceptions],
  );
  // Once the view has the exception, open the graph down to the item it was made for.
  useEffect(() => {
    const target = awaited.current;
    if (!target || !hasException(spec.query, { kind: "item", id: target.id })) return;
    awaited.current = null;
    void reveal(target);
  }, [spec.query, reveal]);

  // A selection from outside the canvas (a link, back and forward, the details): open the graph down to it.
  const revealedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) revealedFocus.current = null;
    if (!focusId || revealedFocus.current === focusId || !topLoaded) return;
    revealedFocus.current = focusId;
    if (visible.includes(focusId)) setViewportRequest({ kind: "focus", id: focusId });
    else void reveal({ id: focusId });
  }, [focusId, topLoaded, visible, reveal]);

  /** The toolbar's button: back to the selected item after panning away or closing its level. It lights up for a moment. */
  const goToSelected = useCallback(() => {
    if (!focusId) return;
    setHighlightedId(focusId);
    if (visible.includes(focusId)) setViewportRequest({ kind: "focus", id: focusId });
    else void reveal({ id: focusId });
  }, [focusId, visible, reveal]);

  // The middle mouse button pressed twice, anywhere on the canvas, does what that button does. Browsers send
  // dblclick for the left button only, so two presses close together in time and place count.
  const lastMiddle = useRef<{ at: number; x: number; y: number } | null>(null);
  const onMouseDownCapture = useCallback(
    (event: ReactMouseEvent) => {
      if (event.button !== 1) return;
      // No autoscroll, nor a paste on Linux.
      event.preventDefault();
      const before = lastMiddle.current;
      if (before && isDoubleClick(before, { at: event.timeStamp, x: event.clientX, y: event.clientY })) {
        lastMiddle.current = null;
        goToSelected();
      } else lastMiddle.current = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    },
    [goToSelected],
  );

  // Selecting an item shows the details sidebar, also after I hid it; a click on the item that's already selected too.
  const { show: showDetails } = useDetailsControls();

  /** A card was clicked: it's on screen already, so no panning. */
  const open = useCallback(
    (id: string) => {
      revealedFocus.current = id;
      select(id);
      showDetails();
    },
    [select, showDetails],
  );

  /** A parent or child in the details was clicked: select it, and the graph opens down to it. */
  const navigateTo = useCallback(
    (id: string) => {
      setHighlightedId(id);
      select(id);
    },
    [select],
  );

  // A sync or a change elsewhere: read the levels on the canvas again, in one request.
  const epoch = useQuery({ queryKey: [...queryKeys.views, "graph"], queryFn: () => Date.now(), staleTime: Infinity });
  const seenEpoch = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (epoch.data === undefined) return;
    const before = seenEpoch.current;
    seenEpoch.current = epoch.data;
    if (before === undefined || before === epoch.data) return;
    void pages.reload([TOP, ...visible.filter((id) => expanded.has(id) && pages.levels.has(id))], { dropOthers: true });
  }, [epoch.data, visible, expanded, pages]);

  /**
   * Drafts moving `id` under `target` (null, or its own group, removes the parent). `parent`: the
   * target as the details' "Move under…" found it, from the whole project; it needn't be loaded on
   * the canvas. The card leaves its level at once, and the canvas opens down to it under its new
   * parent once the draft is saved.
   */
  const moveItem = useCallback(
    async (id: string, target: string | null, parent?: WorkItem) => {
      const item = tree.items.get(id);
      if (!item) return;
      const known = parent && !tree.items.has(parent.id) ? { ...tree, items: new Map([...tree.items, [parent.id, parent] as const]) } : tree;
      const check = checkMove(known, id, target, hierarchy);
      if (!check.ok) return notice(check.reason);
      const newParentId = check.parentId;
      const previousParentId = item.parentId ?? null;
      const from = levelOfCard(graph, id);
      const to = newParentId ?? `group:${item.source.system}:${item.kind}`;
      // The levels the move changes, and the ones that show their parents' counts.
      const touched = new Set([from, to, levelOfCard(graph, from), levelOfCard(graph, to)]);

      pages.update((levels) => moveCard(levels, id, to, newParentId));
      setSavingIds((prev) => new Set(prev).add(id));
      setHighlightedId(id);

      // The toast says it's a draft, and offers Apply when the app can change the tool.
      const outcome = await saveDraft(
        { kind: "update", itemId: id, fields: { parentId: newParentId } },
        {
          baseRevision: item.source.revision,
          offerApply: canWrite(meta, item.source.system),
          // Applied, it takes its place among the parent's children: the canvas goes there, as it did for the draft.
          onApplied: (applied) => {
            if (applied.status === "applied") void revealRef.current({ id, keepZoom: true });
          },
        },
      );

      setSavingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (outcome.status !== "drafted") pages.update((levels) => moveCard(levels, id, from === TOP ? `group:${item.source.system}:${item.kind}` : from, previousParentId));
      await pages.reload(touched);
      if (outcome.status === "drafted") void reveal({ id, keepZoom: true });
    },
    [tree, graph, meta, hierarchy, pages, saveDraft, notice, reveal],
  );
  const moveItemRef = useRef(moveItem);
  moveItemRef.current = moveItem;
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const reparent = useCallback((id: string, parent: WorkItem | null) => void moveItemRef.current(id, parent?.id ?? null, parent ?? undefined), []);

  useGraphDetails({ tree, hierarchy, canEdit, onReparent: reparent, savingIds, onOpen: navigateTo });

  // The + on a card: the New item dialog, for an item under it. A draft item can't be a parent until it's applied.
  const [newChild, setNewChild] = useState<{ open: boolean; parent?: WorkItem }>({ open: false });
  const canAddChild = useCallback((item: WorkItem) => !draftOf(item)?.isNew && childChoice(meta, item) !== undefined, [meta]);
  const onAddChild = useCallback((item: WorkItem) => setNewChild({ open: true, parent: item }), []);
  // Lets a card's title open its details, and its + add an item under it.
  const graphContext = useMemo(() => ({ onOpen: open, canAddChild, onAddChild }), [open, canAddChild, onAddChild]);

  // Dragging a card onto its new parent. Positions come from the layout, so only the
  // dragged card is tracked; once it's dropped, the layout puts it in its new place.
  const onNodesChange: OnNodesChange<GraphFlowNode> = useCallback((changes) => {
    for (const change of changes) {
      if (change.type === "position" && change.dragging && change.position) setDrag({ id: change.id, position: change.position });
    }
  }, []);

  /** The card under the dragged card's center, if any. "More" cards aren't parents. */
  const dropTargetOf = useCallback(
    (node: GraphFlowNode) => {
      const id = findNodeAt(layout, visible, { x: node.position.x + NODE_WIDTH / 2, y: node.position.y + NODE_HEIGHT / 2 }, node.id);
      return id && isGapId(id) ? null : id;
    },
    [layout, visible],
  );

  const onNodeDrag: OnNodeDrag<GraphFlowNode> = useCallback(
    (_, node) => {
      const id = node.id;
      const item = tree.items.get(id);
      const name = item ? displayId(item) : id;
      const targetId = dropTargetOf(node);
      const check = targetId === null ? null : checkMove(tree, id, targetId, hierarchy);
      const target = targetId && tree.items.get(targetId);
      const next: DragHintState =
        check === null
          ? { valid: true, message: `Drop ${name} on its new parent` }
          : check.ok
            ? { valid: true, message: check.parentId === null ? `Drop to draft removing the parent of ${name}` : `Drop to draft moving ${name} under ${target ? displayId(target) : targetId}` }
            : { valid: false, message: check.reason };
      setDropTarget((prev) => (targetId === null || check === null ? null : prev?.id === targetId && prev.valid === check.ok ? prev : { id: targetId, valid: check.ok }));
      setHint((prev) => (prev?.valid === next.valid && prev.message === next.message ? prev : next));
    },
    [dropTargetOf, tree, hierarchy],
  );

  // Where the card was let go decides, not the last drag hint: a quick drop can come before that hint has rendered.
  const onNodeDragStop: OnNodeDrag<GraphFlowNode> = useCallback(
    (_, node) => {
      setDrag(null);
      setDropTarget(null);
      setHint(null);
      const targetId = dropTargetOf(node);
      if (targetId === null) return;
      const check = checkMove(tree, node.id, targetId, hierarchy);
      if (check.ok) void moveItem(node.id, targetId);
      else notice(check.reason);
    },
    [dropTargetOf, moveItem, tree, hierarchy, notice],
  );

  const onNodeClick: NodeMouseHandler<GraphFlowNode> = useCallback(
    (_, node) => {
      if (isGapId(node.id)) return loadMore(node.id);
      // A group has no details of its own; clicking it opens or closes it.
      if (isGroupId(node.id)) toggle(node.id);
      else open(node.id);
    },
    [toggle, open, loadMore],
  );

  const expandedOneMore = expandOneLevel(graph, expanded);
  const collapsedOneLess = collapseOneLevel(graph, expanded);

  /** Opens the next level, as far as MAX_LOADED_CARDS allows, and says when it stopped short. The canvas stays where it is. */
  const onExpandLevel = () => {
    const toOpen = [...expandedOneMore].filter((id) => !expanded.has(id));
    let room = MAX_LOADED_CARDS - graph.loadedCount;
    const opening: string[] = [];
    for (const id of toOpen) {
      const cost = pages.levels.has(id) ? 0 : Math.min(TREE_PAGE, graph.cards.get(id)?.childCount ?? 0);
      if (cost > room) break;
      room -= cost;
      opening.push(id);
    }
    if (opening.length < toOpen.length) {
      notice(
        `The graph shows up to ${MAX_LOADED_CARDS.toLocaleString()} cards at once, so it opened ${opening.length.toLocaleString()} of the ${toOpen.length.toLocaleString()} cards on this level. Open the others one at a time, or filter.`,
        "info",
      );
    }
    if (opening.length === 0) return;
    setExpanded((prev) => new Set([...prev, ...opening]));
  };

  const top = pages.levels.get(TOP);
  // On the filter bar's line, not the canvas (components/view-tools.tsx), and outside the canvas's element, so its
  // own mouse and keys don't hear the buttons. It's there while the graph loads and with nothing to show too, first
  // in the same element each time, so it's the same toolbar throughout: the bar doesn't jump with each filter, and a
  // button keeps the keyboard.
  const tools = (
    <ViewTools>
      <GraphToolbar
        onExpandLevel={onExpandLevel}
        onCollapseLevel={() => setExpanded(() => collapsedOneLess)}
        canExpand={expandedOneMore !== expanded}
        canCollapse={collapsedOneLess !== expanded}
        onGoToSelected={goToSelected}
        canGo={top !== undefined && top.total > 0}
        selected={focusId === null ? null : tree.items.has(focusId) ? displayId(tree.items.get(focusId)!) : focusId}
        shownCount={top ? visible.filter((id) => tree.items.has(id)).length : null}
        linksShown={linksShown}
        onLinksShownChange={onLinksShownChange}
        linkCount={!linksShown || (links.isPending && linkIds.length > 1) ? null : linkEdges.length}
        linksFailed={links.isError}
      />
    </ViewTools>
  );
  if (!top) {
    return (
      <WorkItemGraphContext.Provider value={graphContext}>
        {tools}
        {pages.error ? (
          <div className="m-auto max-w-md p-6">
            <RequestProblem error={pages.error} onRetry={() => void pages.load([{ parent: null }], [TOP])} />
          </div>
        ) : (
          <Skeleton className="m-4 flex-1" aria-label="Loading" />
        )}
      </WorkItemGraphContext.Provider>
    );
  }
  if (top.total === 0) {
    return (
      <WorkItemGraphContext.Provider value={graphContext}>
        {tools}
        <p className="m-auto max-w-md px-6 text-center text-sm text-muted-foreground">No work items match these filters. Clear them, or run a sync if this is a new setup.</p>
      </WorkItemGraphContext.Provider>
    );
  }

  return (
    <WorkItemGraphContext.Provider value={graphContext}>
      {tools}
      <div className="relative flex min-w-0 flex-1" onMouseDownCapture={onMouseDownCapture}>
        <ReactFlow<GraphFlowNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodeClick={onNodeClick}
          onPaneClick={() => setHighlightedId(null)}
          onNodesChange={onNodesChange}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          // Only the cards on screen are in the page: a few thousand cards stay smooth.
          onlyRenderVisibleElements
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          minZoom={0.1}
          maxZoom={1.5}
          colorMode="system"
          proOptions={proOptions}
          aria-label="Work item tree"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          <Controls showInteractive={false} fitViewOptions={{ ...FIT_VIEW_OPTIONS, duration: 400 }} />
          <Panel position="bottom-center">
            <DragHint hint={hint} />
          </Panel>
        </ReactFlow>
      </div>
      <NewItemDialog open={newChild.open} onOpenChange={(open) => setNewChild((was) => ({ ...was, open }))} parent={newChild.parent} />
    </WorkItemGraphContext.Provider>
  );
}
