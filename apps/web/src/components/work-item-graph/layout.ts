/**
 * Positions from dagre, then React Flow nodes and edges. Every card has a fixed size,
 * so dagre can lay out before React Flow measures anything.
 */
import dagre from "@dagrejs/dagre";
import { canHaveParent, SOURCE_ORDER, sourceSchema, type HierarchyOptions, type Source, type TreeGroup, type WorkItem } from "@planner/core";
import { Position, type Edge, type Node } from "@xyflow/react";
import type { Gap, LoadedGraph } from "./loaded-tree";

export const NODE_WIDTH = 272;
export const NODE_HEIGHT = 112;

interface CommonData {
  /** Children that show when this card is expanded. */
  childCount: number;
  /** Children without the view's filters: with filters, "3 of 40". */
  childTotal: number;
  filtered: boolean;
  expanded: boolean;
  rollup: { done: number; total: number } | null;
  /** While another card is dragged over this one: would dropping it here be allowed? */
  dropState: "valid" | "invalid" | null;
  onToggle: (id: string) => void;
  /** Allows indexing, which React Flow's node data needs. */
  [key: string]: unknown;
}

export type WorkItemNodeData = CommonData & {
  item: WorkItem;
  /** With filters: it doesn't match, it's there for what's below it. */
  dimmed: boolean;
  /** With filters: it doesn't match, and shows as an exception (PLAN.md M21). */
  also: boolean;
  highlighted: boolean;
  /** A parent change for this item is being saved. */
  saving: boolean;
};

type GroupNodeData = CommonData & { group: TreeGroup };

/** Cards the graph hasn't loaded: a card that loads the next page of them. */
type MoreCardsNodeData = {
  gap: Gap;
  loading: boolean;
  onLoad: (gapId: string) => void;
  [key: string]: unknown;
};

export type WorkItemFlowNode = Node<WorkItemNodeData, "workItem">;
/** "Bugs without a parent". */
export type GroupFlowNode = Node<GroupNodeData, "workItemGroup">;
export type MoreCardsFlowNode = Node<MoreCardsNodeData, "moreCards">;
export type GraphFlowNode = WorkItemFlowNode | GroupFlowNode | MoreCardsFlowNode;

export interface TreeLayout {
  /** Top-left corners. */
  positions: Map<string, { x: number; y: number }>;
  edges: Edge[];
}

/** Space between one tool's tree and the next tool's: Jira's first (SOURCE_ORDER). */
const TOOL_GAP = 160;
const SYSTEMS: Source[] = [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);

const systemOf = (graph: LoadedGraph, id: string): Source => graph.tree.items.get(id)?.source.system ?? graph.tree.groups.get(id)?.system ?? graph.gaps.get(id)!.system;

/**
 * Runs dagre over what's on the canvas, one tool at a time, and puts Azure DevOps' tree
 * to the right of Jira's. Siblings keep the tree's order, which is each tool's backlog
 * order. Only re-run it when what's on the canvas changes.
 */
export function layoutTree(graph: LoadedGraph, visibleIds: string[]): TreeLayout {
  const { tree } = graph;
  const visible = new Set(visibleIds);
  const positions = new Map<string, { x: number; y: number }>();
  const edges: Edge[] = [];
  let left = 0;

  for (const system of SYSTEMS) {
    const ids = visibleIds.filter((id) => systemOf(graph, id) === system);
    if (ids.length === 0) continue;
    const g = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
    g.setGraph({ rankdir: "LR", nodesep: 20, ranksep: 72, marginx: 0, marginy: 0 });
    for (const id of ids) {
      g.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT });
      const parentId = tree.parent.get(id);
      if (parentId !== undefined && visible.has(parentId)) {
        g.setEdge(parentId, id);
        edges.push({ id: `${parentId}->${id}`, source: parentId, target: id, type: "smoothstep" });
      }
    }
    // Without its ordering heuristic, dagre keeps the order the nodes went in. With it, siblings can come out reversed.
    dagre.layout(g, { disableOptimalOrderHeuristic: true });

    let right = left;
    for (const id of ids) {
      const { x, y } = g.node(id);
      // dagre gives the center; React Flow wants the top-left corner.
      const position = { x: left + x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 };
      positions.set(id, position);
      right = Math.max(right, position.x + NODE_WIDTH);
    }
    left = right + TOOL_GAP;
  }
  return { positions, edges };
}

/** Below this zoom a card's text is too small to read. */
export const READABLE_ZOOM = 0.7;
/** The zoom to start at when the whole tree doesn't fit at a readable one. */
export const START_ZOOM = 0.85;
/** Room above the tree for the toolbar, which floats over the canvas's top-left corner. */
const TOOLBAR_CLEARANCE = 80;

/**
 * Where to start when fitting the whole tree into a `width` by `height` canvas would make
 * the cards too small to read: its top-left corner, at a readable zoom. Null when it fits.
 */
export function startViewport(layout: TreeLayout, width: number, height: number, padding = 0.15): { x: number; y: number; zoom: number } | null {
  if (layout.positions.size === 0 || width <= 0 || height <= 0) return null;
  const xs = [...layout.positions.values()].map((p) => p.x);
  const ys = [...layout.positions.values()].map((p) => p.y);
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const treeWidth = Math.max(...xs) + NODE_WIDTH - minX;
  const treeHeight = Math.max(...ys) + NODE_HEIGHT - minY;
  const fitZoom = Math.min(width / (treeWidth * (1 + 2 * padding)), height / (treeHeight * (1 + 2 * padding)));
  if (fitZoom >= READABLE_ZOOM) return null;
  return { x: 24 - minX * START_ZOOM, y: TOOLBAR_CLEARANCE - minY * START_ZOOM, zoom: START_ZOOM };
}

export interface FlowNodeState {
  expanded: ReadonlySet<string>;
  /** Gaps whose cards are loading. */
  loadingIds: ReadonlySet<string>;
  onLoadMore: (gapId: string) => void;
  selectedId: string | null;
  highlightedId: string | null;
  onToggle: (id: string) => void;
  /** Whether the app can write to this item's tool. Its card can be dragged only then. */
  canEdit: (item: WorkItem) => boolean;
  hierarchy: HierarchyOptions;
  /** The card being dragged, and where it is now. */
  drag: { id: string; position: { x: number; y: number } } | null;
  dropTarget: { id: string; valid: boolean } | null;
  savingIds: ReadonlySet<string>;
}

/** Layout positions to React Flow nodes. Cheap, so it can run on every selection change. */
export function toFlowNodes(graph: LoadedGraph, visibleIds: string[], layout: TreeLayout, state: FlowNodeState): GraphFlowNode[] {
  const { tree } = graph;
  return visibleIds.map((id): GraphFlowNode => {
    const dragging = state.drag?.id === id;
    const common = {
      id,
      position: dragging ? state.drag!.position : layout.positions.get(id)!,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      // Keeps the dragged card above the others.
      zIndex: dragging ? 1000 : undefined,
    };
    const gap = graph.gaps.get(id);
    if (gap) return { ...common, type: "moreCards", draggable: false, data: { gap, loading: state.loadingIds.has(id) || gap.unread, onLoad: state.onLoadMore } };
    const card = graph.cards.get(id)!;
    const data = {
      childCount: card.childCount,
      childTotal: card.childTotal,
      filtered: card.childCount !== card.childTotal,
      expanded: state.expanded.has(id),
      rollup: card.rollup,
      dropState: state.dropTarget?.id === id ? (state.dropTarget.valid ? "valid" : "invalid") : null,
      onToggle: state.onToggle,
    } as const;

    if (card.kind === "group") {
      return { ...common, type: "workItemGroup", draggable: false, data: { ...data, group: card.group } };
    }
    const item = tree.items.get(id)!;
    return {
      ...common,
      type: "workItem",
      selected: id === state.selectedId,
      draggable: state.canEdit(item) && canHaveParent(item, state.hierarchy),
      data: { ...data, item, dimmed: !card.matches && !card.also, also: card.also === true, highlighted: id === state.highlightedId, saving: state.savingIds.has(id) },
    };
  });
}

/** The card under `point` (flow coordinates), leaving out `excludeId`. */
export function findNodeAt(layout: TreeLayout, visibleIds: string[], point: { x: number; y: number }, excludeId: string): string | null {
  for (const id of visibleIds) {
    if (id === excludeId) continue;
    const p = layout.positions.get(id);
    if (p && point.x >= p.x && point.x <= p.x + NODE_WIDTH && point.y >= p.y && point.y <= p.y + NODE_HEIGHT) return id;
  }
  return null;
}
