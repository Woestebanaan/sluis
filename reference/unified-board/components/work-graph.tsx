"use client";

/**
 * Knowledge-graph view of work items from Jira and Azure DevOps and the links between them.
 *
 * It also suggests items that are the same work in both tools (see lib/duplicates.ts).
 * Suggestions show as dashed amber links with a match score. People confirm or dismiss
 * them, and "Merge duplicates" collapses each pair into one node.
 *
 *   npx shadcn@latest add badge button card input select separator toggle-group
 *   npm install d3-force && npm install -D @types/d3-force
 */

import * as React from "react";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { Check, Combine, ExternalLink, Maximize, RotateCcw, Search, X, ZoomIn, ZoomOut } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  duplicateRelation,
  findDuplicates,
  STRICTNESS,
  type DuplicateCandidate,
  type Strictness,
} from "@/lib/duplicates";
import { displayId, KIND_LABELS, SOURCE_LABELS, type Kind, type Source, type WorkItem } from "@/lib/unified-board";
import {
  buildGraph,
  connectionsOf,
  EDGE_META,
  EDGE_TYPES,
  openBlockers,
  presentEdgeTypes,
  type EdgeType,
  type GraphEdge,
  type GraphNode,
  type Relation,
  type WorkGraph,
} from "@/lib/work-graph";
import { cn } from "@/lib/utils";

const RADIUS: Record<Kind, number> = { epic: 24, feature: 19, story: 14, task: 12, bug: 14 };
const KIND_LETTER: Record<Kind, string> = { epic: "E", feature: "F", story: "S", task: "T", bug: "B" };
const LINK_DISTANCE: Record<EdgeType, number> = {
  parent: 70,
  blocks: 120,
  relates: 130,
  // Duplicates sit close together so each pair reads as one thing.
  duplicates: 56,
  "possible-duplicate": 56,
  clones: 90,
  tests: 110,
};
const SOURCE_ORDER: Source[] = ["jira", "azure-devops"];

/** Merged nodes are a little bigger than their largest member. */
const nodeRadius = (node: GraphNode) =>
  Math.max(...node.members.map((item) => RADIUS[item.kind])) + (node.members.length > 1 ? 3 : 0);

// Plain sRGB values of blue-500 and teal-500. Tailwind 4's wide-gamut versions can render
// with stray yellow pixels inside a faded (dimmed) group in some browsers.
const NODE_STYLE: Record<Source, string> = {
  jira: "fill-[#3b82f6]/15 stroke-[#3b82f6]",
  "azure-devops": "fill-[#14b8a6]/15 stroke-[#14b8a6]",
};
const DOT: Record<Source, string> = { jira: "bg-blue-500", "azure-devops": "bg-teal-500" };

// Amber always means "the same work": solid when confirmed, dashed when suggested.
const EDGE_STYLE: Record<EdgeType, string> = {
  parent: "stroke-muted-foreground/50",
  blocks: "stroke-destructive",
  relates: "stroke-muted-foreground [stroke-dasharray:6_5]",
  duplicates: "stroke-amber-500",
  "possible-duplicate": "stroke-amber-500 [stroke-dasharray:5_4]",
  clones: "stroke-muted-foreground [stroke-dasharray:1_3]",
  tests: "stroke-muted-foreground [stroke-dasharray:8_3_2_3]",
};
const EDGE_WIDTH: Partial<Record<EdgeType, number>> = { duplicates: 2.5, "possible-duplicate": 2.25 };
// A plain sRGB violet: some renderers draw out-of-gamut colors wrongly inside a faded group.
const CROSS_TOOL_HALO = "#8b5cf6";

const STATUS_LABELS: Record<WorkItem["status"], string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  removed: "Removed",
};

type Depth = "all" | "1" | "2";
type View = { x: number; y: number; k: number };
type Saved = { x: number; y: number; fx?: number | null; fy?: number | null };
type Gesture =
  | { kind: "pan"; startX: number; startY: number; origin: View; moved: boolean }
  | { kind: "node"; id: string; startX: number; startY: number; moved: boolean };

interface SimNode extends SimulationNodeDatum {
  id: string;
  r: number;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  type: EdgeType;
}

export interface WorkGraphViewProps {
  items: WorkItem[];
  relations: Relation[];
  defaultSelectedId?: string;
  /** Called when the selection changes, for example to sync it to the URL. */
  onSelect?: (itemId: string | null) => void;
  /**
   * Called when someone confirms that two items are the same work. Store the relation in
   * your app: neither tool can link to an item in the other. Throw to undo the confirmation.
   */
  onConfirmDuplicate?: (relation: Relation, candidate: DuplicateCandidate) => void | Promise<void>;
  /** Called when someone marks a suggestion as not a duplicate. Store candidate.id so it stays hidden. */
  onDismissDuplicate?: (candidate: DuplicateCandidate) => void | Promise<void>;
  /** Pair ids (DuplicateCandidate.id) dismissed earlier. */
  dismissedDuplicates?: string[];
  defaultStrictness?: Strictness;
  className?: string;
}

export function WorkGraphView({
  items,
  relations,
  defaultSelectedId,
  onSelect,
  onConfirmDuplicate,
  onDismissDuplicate,
  dismissedDuplicates,
  defaultStrictness = "balanced",
  className,
}: WorkGraphViewProps) {
  const markerId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");

  // Confirmations and dismissals apply right away; the callbacks persist them.
  const [confirmedLinks, setConfirmedLinks] = React.useState<Relation[]>([]);
  const [dismissed, setDismissed] = React.useState<string[]>(dismissedDuplicates ?? []);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [strictness, setStrictness] = React.useState<Strictness>(defaultStrictness);
  const [merge, setMerge] = React.useState(false);

  const allRelations = React.useMemo(() => [...relations, ...confirmedLinks], [relations, confirmedLinks]);
  const candidates = React.useMemo(
    () => findDuplicates(items, allRelations, { threshold: STRICTNESS[strictness].threshold, dismissed }),
    [items, allRelations, strictness, dismissed],
  );
  const suggestions = React.useMemo(() => candidates.filter((c) => c.status === "suggested"), [candidates]);
  const presentTypes = React.useMemo(
    () => presentEdgeTypes(items, allRelations, candidates),
    [items, allRelations, candidates],
  );

  const [source, setSource] = React.useState<"all" | Source>("all");
  // Track hidden link types, so a type that appears later (a new suggestion) shows by default.
  const [hiddenTypes, setHiddenTypes] = React.useState<EdgeType[]>([]);
  const [query, setQuery] = React.useState("");
  const [depth, setDepth] = React.useState<Depth>("all");
  const [selectedId, setSelectedId] = React.useState<string | null>(defaultSelectedId ?? null);
  const [hoverId, setHoverId] = React.useState<string | null>(null);
  const [view, setView] = React.useState<View>({ x: 0, y: 0, k: 1 });
  const [animateView, setAnimateView] = React.useState(false);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [needsFit, setNeedsFit] = React.useState(true);
  const [layoutVersion, setLayoutVersion] = React.useState(0);
  const [, setFrame] = React.useState(0);

  const svgRef = React.useRef<SVGSVGElement>(null);
  const viewRef = React.useRef(view);
  viewRef.current = view;
  const sizeRef = React.useRef(size);
  sizeRef.current = size;
  const simRef = React.useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodesRef = React.useRef(new Map<string, SimNode>());
  const memory = React.useRef(new Map<string, Saved>());
  const frameRef = React.useRef(0);
  const gesture = React.useRef<Gesture | null>(null);
  const fittedOnce = React.useRef(false);

  // The selection only changes the graph when the view is limited to its neighborhood.
  const focusKey = selectedId && depth !== "all" ? `${selectedId}|${depth}` : "";
  const graph = React.useMemo(() => {
    const [focusId, focusDepth] = focusKey.split("|");
    return buildGraph(items, allRelations, {
      sources: source === "all" ? undefined : [source],
      types: EDGE_TYPES.filter((t) => !hiddenTypes.includes(t)),
      focus: focusKey ? { id: focusId, depth: Number(focusDepth) } : undefined,
      candidates,
      merge,
    });
  }, [items, allRelations, source, hiddenTypes, focusKey, candidates, merge]);
  const nodeOf = (id: string) => graph.repOf.get(id) ?? id;

  // Layout: settle the simulation before painting, keep positions across filter changes.
  React.useEffect(() => {
    const saved = memory.current;
    const neighbors = new Map<string, string[]>();
    for (const e of graph.edges) {
      neighbors.set(e.from, [...(neighbors.get(e.from) ?? []), e.to]);
      neighbors.set(e.to, [...(neighbors.get(e.to) ?? []), e.from]);
    }

    const nodes: SimNode[] = graph.nodes.map((node, i) => {
      const { item } = node;
      const r = nodeRadius(node);
      const own = saved.get(item.id);
      if (own) return { id: item.id, r, ...own };
      // A new node starts next to a neighbor that already has a position.
      const anchor = (neighbors.get(item.id) ?? []).map((id) => saved.get(id)).find(Boolean);
      const angle = i * 2.4;
      return anchor
        ? { id: item.id, r, x: anchor.x + 40 * Math.cos(angle), y: anchor.y + 40 * Math.sin(angle) }
        : { id: item.id, r };
    });
    const warm = nodes.some((n) => saved.has(n.id));
    const links: SimLink[] = graph.edges.map((e) => ({ source: e.from, target: e.to, type: e.type }));

    const sim = forceSimulation<SimNode, SimLink>(nodes)
      .force(
        "link",
        forceLink<SimNode, SimLink>(links)
          .id((n) => n.id)
          .distance((l) => LINK_DISTANCE[l.type])
          .strength((l) =>
            l.type === "duplicates" || l.type === "possible-duplicate" ? 1.4 : l.type === "parent" ? 0.8 : 0.35,
          ),
      )
      .force("charge", forceManyBody<SimNode>().strength(-420))
      .force("collide", forceCollide<SimNode>((n) => n.r + 28))
      .force("x", forceX<SimNode>(0).strength(0.05))
      .force("y", forceY<SimNode>(0).strength(0.05))
      .alpha(warm ? 0.4 : 1)
      .stop();
    sim.tick(warm ? 120 : 300);

    const remember = () => {
      for (const n of nodes) saved.set(n.id, { x: n.x ?? 0, y: n.y ?? 0, fx: n.fx, fy: n.fy });
    };
    remember();
    nodesRef.current = new Map(nodes.map((n) => [n.id, n]));
    simRef.current = sim;

    sim.on("tick", () => {
      remember();
      if (!frameRef.current) {
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = 0;
          setFrame((f) => f + 1);
        });
      }
    });
    setFrame((f) => f + 1);
    setNeedsFit(true);

    return () => {
      sim.on("tick", null);
      sim.stop();
    };
  }, [graph, layoutVersion]);

  // Track the canvas size for fitting and centering.
  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const moveView = React.useCallback((next: View, animate: boolean) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate && !reduce) {
      setAnimateView(true);
      window.setTimeout(() => setAnimateView(false), 320);
    }
    setView(next);
  }, []);

  const fit = React.useCallback(
    (animate: boolean) => {
      const { width, height } = sizeRef.current;
      const nodes = [...nodesRef.current.values()];
      if (!width || !height || nodes.length === 0) return;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const n of nodes) {
        const x = n.x ?? 0;
        const y = n.y ?? 0;
        // Leave room for the labels under and beside each node.
        x0 = Math.min(x0, x - Math.max(n.r, 48));
        x1 = Math.max(x1, x + Math.max(n.r, 48));
        y0 = Math.min(y0, y - n.r);
        y1 = Math.max(y1, y + n.r + 34);
      }
      const pad = 24;
      const k = clamp(Math.min((width - pad * 2) / (x1 - x0), (height - pad * 2) / (y1 - y0)), 0.3, 1.5);
      moveView({ k, x: width / 2 - ((x0 + x1) / 2) * k, y: height / 2 - ((y0 + y1) / 2) * k }, animate);
    },
    [moveView],
  );

  React.useEffect(() => {
    if (!needsFit || !size.width) return;
    fit(fittedOnce.current);
    fittedOnce.current = true;
    setNeedsFit(false);
  }, [needsFit, size.width, fit]);

  const zoomAt = React.useCallback((px: number, py: number, factor: number) => {
    setView((v) => {
      const k = clamp(v.k * factor, 0.25, 3);
      return { k, x: px - (px - v.x) * (k / v.k), y: py - (py - v.y) * (k / v.k) };
    });
  }, []);

  // Ctrl/⌘ + scroll (and trackpad pinch) zooms; plain scroll keeps scrolling the page.
  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      // Mouse wheels send large steps, trackpad pinches small ones. Clamp so both feel similar.
      const delta = clamp(event.deltaY, -40, 40);
      zoomAt(event.clientX - rect.left, event.clientY - rect.top, Math.exp(-delta * 0.006));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const select = (id: string | null) => {
    setSelectedId(id);
    onSelect?.(id);
  };

  const centerOn = (id: string) => {
    const node = nodesRef.current.get(nodeOf(id));
    const { width, height } = sizeRef.current;
    if (!node || !width) return;
    const k = Math.max(viewRef.current.k, 0.9);
    moveView({ k, x: width / 2 - (node.x ?? 0) * k, y: height / 2 - (node.y ?? 0) * k }, true);
  };

  const selectAndCenter = (id: string) => {
    select(id);
    centerOn(id);
  };

  const toGraph = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - rect.left - v.x) / v.k, y: (clientY - rect.top - v.y) / v.k };
  };

  const onCanvasPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind: "pan", startX: event.clientX, startY: event.clientY, origin: viewRef.current, moved: false };
  };

  const onNodePointerDown = (id: string) => (event: React.PointerEvent<SVGGElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    svgRef.current?.setPointerCapture(event.pointerId);
    gesture.current = { kind: "node", id, startX: event.clientX, startY: event.clientY, moved: false };
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;

    if (g.kind === "pan") {
      g.moved = true;
      setView({ ...g.origin, x: g.origin.x + dx, y: g.origin.y + dy });
      return;
    }
    const node = nodesRef.current.get(g.id);
    if (!node) return;
    if (!g.moved) {
      g.moved = true;
      simRef.current?.alphaTarget(0.25).restart();
    }
    // Dragged nodes stay pinned where they are dropped. "Reset layout" releases them.
    const p = toGraph(event.clientX, event.clientY);
    node.fx = p.x;
    node.fy = p.y;
  };

  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    if (!g) return;
    if (g.kind === "node") {
      if (g.moved) simRef.current?.alphaTarget(0);
      else select(selectedNodeId === g.id ? null : g.id);
    } else if (!g.moved) {
      select(null);
    }
  };

  const resetLayout = () => {
    memory.current.clear();
    fittedOnce.current = true;
    setLayoutVersion((v) => v + 1);
  };

  const confirmDuplicate = async (candidate: DuplicateCandidate) => {
    const relation = duplicateRelation(candidate);
    setSaveError(null);
    setConfirmedLinks((links) => [...links, relation]);
    try {
      await onConfirmDuplicate?.(relation, candidate);
    } catch (error) {
      setConfirmedLinks((links) => links.filter((l) => l !== relation));
      setSaveError(`Couldn't save that ${displayId(candidate.a)} and ${displayId(candidate.b)} are the same work. ${errorText(error)}`);
    }
  };

  const dismissDuplicate = async (candidate: DuplicateCandidate) => {
    setSaveError(null);
    setDismissed((ids) => [...ids, candidate.id]);
    try {
      await onDismissDuplicate?.(candidate);
    } catch (error) {
      setDismissed((ids) => ids.filter((id) => id !== candidate.id));
      setSaveError(`Couldn't hide the suggestion for ${displayId(candidate.a)} and ${displayId(candidate.b)}. ${errorText(error)}`);
    }
  };

  // With merge on, a selected item may live inside a merged node.
  const selectedNodeId = selectedId ? nodeOf(selectedId) : null;
  const selectedNode = graph.nodes.find((n) => n.item.id === selectedNodeId);

  // Highlighting: the selected (or hovered) node and its direct neighbors, or search matches.
  const focusId = selectedNode ? selectedNode.item.id : hoverId;
  const adjacent = React.useMemo(() => {
    if (!focusId) return null;
    const ids = new Set([focusId]);
    for (const e of graph.edges) {
      if (e.from === focusId) ids.add(e.to);
      if (e.to === focusId) ids.add(e.from);
    }
    return ids;
  }, [graph, focusId]);
  const q = query.trim().toLowerCase();
  const matches = React.useMemo(
    () =>
      q
        ? new Set(
            graph.nodes
              .filter((n) => n.members.some((item) => `${displayId(item)} ${item.title}`.toLowerCase().includes(q)))
              .map((n) => n.item.id),
          )
        : null,
    [graph, q],
  );

  // Draw the highlighted nodes last so they sit on top.
  const orderedNodes = [...graph.nodes].sort(
    (a, b) => Number(adjacent?.has(a.item.id) ?? false) - Number(adjacent?.has(b.item.id) ?? false),
  );
  const selectedItem = selectedNode?.item ?? (selectedId ? items.find((item) => item.id === selectedId) : undefined);
  const selectedMembers = selectedNode?.members ?? (selectedItem ? [selectedItem] : []);
  const visibleTypes = presentTypes.filter((t) => !hiddenTypes.includes(t));

  return (
    <div className={cn("flex min-w-0 flex-col gap-4", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="graph-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !matches?.size) return;
              const first = graph.nodes.find((n) => matches.has(n.item.id));
              if (first) selectAndCenter(first.item.id);
            }}
            placeholder="Find by title or ID"
            aria-label="Find a work item"
            className="pl-8"
          />
        </div>

        <ToggleGroup
          type="single"
          variant="outline"
          value={source}
          onValueChange={(value: string) => value && setSource(value as "all" | Source)}
          aria-label="Show work items from"
        >
          <ToggleGroupItem value="all" className="px-3">All</ToggleGroupItem>
          {(Object.keys(SOURCE_LABELS) as Source[]).map((system) => (
            <ToggleGroupItem key={system} value={system} className="gap-2 px-3">
              <span aria-hidden className={cn("size-2 rounded-full", DOT[system])} />
              {SOURCE_LABELS[system]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        {/* Scrolls sideways on narrow screens instead of widening the page. */}
        <div className="max-w-full overflow-x-auto">
          <ToggleGroup
            type="multiple"
            variant="outline"
            value={visibleTypes}
            onValueChange={(value: string[]) => setHiddenTypes(presentTypes.filter((t) => !value.includes(t)))}
            aria-label="Link types to show"
          >
            {presentTypes.map((type) => (
              <ToggleGroupItem key={type} value={type} className="px-3">
                {EDGE_META[type].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <label htmlFor="graph-strictness" className="text-sm text-muted-foreground">
            Duplicate matching
          </label>
          <Select value={strictness} onValueChange={(value: string) => setStrictness(value as Strictness)}>
            <SelectTrigger id="graph-strictness" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(STRICTNESS) as Strictness[]).map((level) => (
                <SelectItem key={level} value={level}>
                  {STRICTNESS[level].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          variant="outline"
          aria-pressed={merge}
          onClick={() => setMerge((m) => !m)}
          className={cn(merge && "border-amber-500 bg-amber-500/10 hover:bg-amber-500/15")}
          title="Show each duplicate pair as one node"
        >
          <Combine />
          Merge duplicates
        </Button>

        <div className="flex items-center gap-2 sm:ml-auto">
          <label htmlFor="graph-depth" className="text-sm text-muted-foreground">
            Show
          </label>
          <Select value={depth} onValueChange={(value: string) => setDepth(value as Depth)} disabled={!selectedId}>
            <SelectTrigger id="graph-depth" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Whole graph</SelectItem>
              <SelectItem value="1">1 step from selection</SelectItem>
              <SelectItem value="2">2 steps from selection</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="relative min-w-0 gap-0 overflow-hidden py-0">
          <svg
            ref={svgRef}
            role="group"
            aria-label="Work item graph"
            className="block h-[440px] w-full cursor-grab touch-none select-none active:cursor-grabbing sm:h-[560px]"
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <defs>
              <marker id={`${markerId}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0 0 10 5 0 10z" className="fill-muted-foreground" />
              </marker>
              <marker id={`${markerId}-arrow-blocks`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0 0 10 5 0 10z" className="fill-destructive" />
              </marker>
              <marker id={`${markerId}-arrow-duplicates`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0 0 10 5 0 10z" className="fill-amber-500" />
              </marker>
            </defs>

            <g
              style={{
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
                transition: animateView ? "transform 300ms ease" : undefined,
              }}
            >
              {graph.edges.map((edge) => (
                <EdgeLine
                  key={edge.id}
                  edge={edge}
                  nodes={nodesRef.current}
                  markerId={markerId}
                  dimmed={
                    adjacent
                      ? edge.from !== focusId && edge.to !== focusId
                      : matches
                        ? !matches.has(edge.from) || !matches.has(edge.to)
                        : false
                  }
                />
              ))}

              {orderedNodes.map((node) => {
                const id = node.item.id;
                const sim = nodesRef.current.get(id);
                if (!sim) return null;
                const dimmed = adjacent ? !adjacent.has(id) : matches ? !matches.has(id) : false;
                return (
                  <NodeMark
                    key={id}
                    node={node}
                    x={sim.x ?? 0}
                    y={sim.y ?? 0}
                    selected={id === selectedNodeId}
                    matched={!!matches?.has(id)}
                    dimmed={dimmed}
                    showTitle={node.item.kind === "epic" || id === focusId || (!!matches && matches.size <= 6 && matches.has(id))}
                    onPointerDown={onNodePointerDown(id)}
                    onPointerEnter={() => setHoverId(id)}
                    onPointerLeave={() => setHoverId((current) => (current === id ? null : current))}
                    onActivate={() => select(selectedNodeId === id ? null : id)}
                  />
                );
              })}
            </g>
          </svg>

          {graph.nodes.length === 0 && (
            <p className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 text-center text-sm text-muted-foreground">
              Nothing to show with these filters. Turn a tool or link type back on.
            </p>
          )}

          <div className="absolute top-3 right-3 flex flex-col gap-1">
            <Button variant="outline" size="icon" className="size-8 bg-card" aria-label="Zoom in" title="Zoom in"
              onClick={() => zoomAt(size.width / 2, size.height / 2, 1.25)}>
              <ZoomIn />
            </Button>
            <Button variant="outline" size="icon" className="size-8 bg-card" aria-label="Zoom out" title="Zoom out"
              onClick={() => zoomAt(size.width / 2, size.height / 2, 0.8)}>
              <ZoomOut />
            </Button>
            <Button variant="outline" size="icon" className="size-8 bg-card" aria-label="Fit graph to view" title="Fit to view"
              onClick={() => fit(true)}>
              <Maximize />
            </Button>
            <Button variant="outline" size="icon" className="size-8 bg-card" aria-label="Reset layout" title="Reset layout and unpin nodes"
              onClick={resetLayout}>
              <RotateCcw />
            </Button>
          </div>

          <Legend markerId={markerId} merged={merge} />
        </Card>

        <Card className="min-w-0 gap-4 py-4 lg:max-h-[700px] lg:overflow-y-auto">
          {saveError && (
            <p role="alert" className="mx-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {saveError}
            </p>
          )}
          {selectedItem ? (
            <ItemDetails
              item={selectedItem}
              members={selectedMembers}
              graph={graph}
              blockers={selectedMembers.flatMap((item) => openBlockers(items, allRelations, item.id))}
              candidates={candidates.filter((c) => selectedMembers.some((item) => item.id === c.a.id || item.id === c.b.id))}
              visible={!!selectedNode}
              onClear={() => select(null)}
              onOpen={selectAndCenter}
              onConfirm={confirmDuplicate}
              onDismiss={dismissDuplicate}
            />
          ) : (
            <GraphSummary
              graph={graph}
              items={items}
              relations={allRelations}
              candidates={candidates}
              suggestions={suggestions}
              strictness={strictness}
              merged={merge}
              onOpen={selectAndCenter}
              onConfirm={confirmDuplicate}
              onDismiss={dismissDuplicate}
            />
          )}
        </Card>
      </div>
    </div>
  );
}

function EdgeLine({ edge, nodes, markerId, dimmed }: {
  edge: GraphEdge;
  nodes: Map<string, SimNode>;
  markerId: string;
  dimmed: boolean;
}) {
  const a = nodes.get(edge.from);
  const b = nodes.get(edge.to);
  if (!a || !b) return null;

  // Stop the line at both circles so arrowheads stay visible.
  const ax = a.x ?? 0, ay = a.y ?? 0, bx = b.x ?? 0, by = b.y ?? 0;
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  // Confirmed duplicates between the two tools have no meaningful direction, so no arrow.
  const directed = EDGE_META[edge.type].directed && !(edge.type === "duplicates" && edge.crossTool);
  const x1 = ax + ux * (a.r + 2);
  const y1 = ay + uy * (a.r + 2);
  const x2 = bx - ux * (b.r + (directed ? 4 : 2));
  const y2 = by - uy * (b.r + (directed ? 4 : 2));
  const markerName = edge.type === "blocks" ? "arrow-blocks" : edge.type === "duplicates" ? "arrow-duplicates" : "arrow";
  const marker = directed && edge.type !== "parent" ? `url(#${markerId}-${markerName})` : undefined;
  // Suggestions are stored nowhere yet, so they don't get the "stored in your app" halo.
  const halo = edge.crossTool && edge.type !== "possible-duplicate";
  const score = edge.candidate ? `${Math.round(edge.candidate.score * 100)}%` : null;

  return (
    <g className={cn("transition-opacity", dimmed && "opacity-15")}>
      {halo && (
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={CROSS_TOOL_HALO} strokeOpacity={0.35} strokeWidth={7} strokeLinecap="round" />
      )}
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        className={EDGE_STYLE[edge.type]}
        strokeWidth={EDGE_WIDTH[edge.type] ?? 1.5}
        markerEnd={marker}
      >
        <title>{edgeTitle(edge)}</title>
      </line>
      {score && !dimmed && (
        // The match score sits beside the middle of the link, clear of the dashes.
        <text
          x={(x1 + x2) / 2 - uy * 11}
          y={(y1 + y2) / 2 + ux * 11}
          dy="0.35em"
          textAnchor="middle"
          className="pointer-events-none fill-foreground stroke-card text-[10px] font-medium tabular-nums select-none [paint-order:stroke]"
          strokeWidth={4}
        >
          {score}
        </text>
      )}
    </g>
  );
}

function NodeMark(props: {
  node: GraphNode;
  x: number;
  y: number;
  selected: boolean;
  matched: boolean;
  dimmed: boolean;
  showTitle: boolean;
  onPointerDown: (event: React.PointerEvent<SVGGElement>) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onActivate: () => void;
}) {
  const { item, members, blocked } = props.node;
  const r = nodeRadius(props.node);
  const merged = members.length > 1;
  const systems = SOURCE_ORDER.filter((s) => members.some((m) => m.source.system === s));
  const twins = members.slice(1);
  const label =
    `${displayId(item)}, ${KIND_LABELS[item.kind]}: ${item.title}. ${STATUS_LABELS[item.status]}${blocked ? ", blocked" : ""}.` +
    (merged ? ` Same work as ${twins.map(displayId).join(", ")}.` : "");
  const idLabel = !merged
    ? displayId(item)
    : members.length === 2
      ? `${displayId(members[0])} · ${displayId(members[1])}`
      : `${displayId(item)} +${members.length - 1}`;
  const done = members.every((m) => m.status === "done");
  // Merged nodes carry an amber ring, so the other rings move out to stay visible.
  const ring = merged ? 4 : 0;

  return (
    <g
      transform={`translate(${props.x},${props.y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={props.selected}
      className={cn("group/node cursor-pointer outline-none transition-opacity", props.dimmed && "opacity-25")}
      onPointerDown={props.onPointerDown}
      onPointerEnter={props.onPointerEnter}
      onPointerLeave={props.onPointerLeave}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onActivate();
        }
      }}
    >
      <title>{label}</title>
      {blocked && <circle r={r + ring + 6} className="fill-none stroke-destructive [stroke-dasharray:3_3]" strokeWidth={1.5} />}
      <circle r={r + ring + 4} className="fill-none stroke-ring opacity-0 group-focus-visible/node:opacity-100" strokeWidth={3} />
      {(props.selected || props.matched) && (
        <circle r={r + ring + 3} className={props.selected ? "fill-none stroke-foreground" : "fill-none stroke-primary/60"} strokeWidth={2} />
      )}
      {merged && systems.length === 2 ? (
        // One half per tool: Jira on the left, Azure DevOps on the right.
        <g className={cn(done && "opacity-50")}>
          <circle r={r} className="fill-card" />
          <path d={`M0 ${-r} A ${r} ${r} 0 0 0 0 ${r} Z`} className={NODE_STYLE[systems[0]]} strokeWidth={2} />
          <path d={`M0 ${-r} A ${r} ${r} 0 0 1 0 ${r} Z`} className={NODE_STYLE[systems[1]]} strokeWidth={2} />
          <circle r={r + 3} className="fill-none stroke-amber-500" strokeWidth={1.5} />
        </g>
      ) : (
        <>
          <circle r={r} className={cn(NODE_STYLE[item.source.system], done && "opacity-50")} strokeWidth={2} />
          {merged && <circle r={r + 3} className="fill-none stroke-amber-500" strokeWidth={1.5} />}
        </>
      )}
      <text dy="0.35em" textAnchor="middle" className="pointer-events-none fill-foreground text-[10px] font-medium select-none">
        {KIND_LETTER[item.kind]}
      </text>
      <text
        y={r + ring + 14}
        textAnchor="middle"
        className="pointer-events-none fill-muted-foreground stroke-card font-mono text-[11px] select-none [paint-order:stroke]"
        strokeWidth={4}
      >
        {idLabel}
      </text>
      {props.showTitle && (
        <text
          y={r + ring + 28}
          textAnchor="middle"
          className="pointer-events-none fill-foreground stroke-card text-xs select-none [paint-order:stroke]"
          strokeWidth={4}
        >
          {truncate(item.title, 30)}
        </text>
      )}
    </g>
  );
}

function ItemDetails(props: {
  item: WorkItem;
  /** The item, plus any items merged into its node. */
  members: WorkItem[];
  graph: WorkGraph;
  blockers: WorkItem[];
  candidates: DuplicateCandidate[];
  visible: boolean;
  onClear: () => void;
  onOpen: (id: string) => void;
  onConfirm: (candidate: DuplicateCandidate) => void;
  onDismiss: (candidate: DuplicateCandidate) => void;
}) {
  const { item, members } = props;
  const merged = members.length > 1;
  // Possible duplicates get their own section with actions, so they're left out of the link list.
  const groups = connectionsOf(props.graph, item.id).filter((g) => g.label !== EDGE_META["possible-duplicate"].outgoing);
  const suggested = props.candidates.filter((c) => c.status === "suggested");
  const meta = [SOURCE_LABELS[item.source.system], item.source.project, item.source.type, item.source.state, item.assignee?.name]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <CardHeader className="gap-2 px-4">
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="font-mono">
            <span aria-hidden className={cn("size-1.5 rounded-full", DOT[item.source.system])} />
            {displayId(item)}
          </Badge>
          <Badge variant="secondary">{KIND_LABELS[item.kind]}</Badge>
          <Badge variant="outline">{STATUS_LABELS[item.status]}</Badge>
          <Button variant="ghost" size="icon" className="ml-auto size-7" aria-label="Clear selection" onClick={props.onClear}>
            <X />
          </Button>
        </div>
        <CardTitle className="text-base leading-snug">{item.title}</CardTitle>
        <p className="text-xs text-muted-foreground">{meta}</p>
      </CardHeader>

      <CardContent className="flex flex-col gap-4 px-4">
        {!props.visible && (
          <p className="text-sm text-muted-foreground">This item is hidden by the current filters.</p>
        )}

        {merged && (
          <section className="flex flex-col gap-1">
            <h4 className="flex gap-1.5 px-2 text-xs font-medium text-muted-foreground">
              Same work, merged <span className="tabular-nums">{members.length}</span>
            </h4>
            {members.map((member) => (
              <a
                key={member.id}
                href={member.source.url}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[member.source.system])} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>
                    <span className="font-mono text-xs text-muted-foreground">{displayId(member)}</span> {member.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {SOURCE_LABELS[member.source.system]} · {member.source.type} · {member.source.state}
                  </span>
                </span>
                <ExternalLink aria-hidden className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
              </a>
            ))}
          </section>
        )}

        {suggested.length > 0 && (
          <section className="flex flex-col gap-2">
            <h4 className="flex gap-1.5 px-2 text-xs font-medium text-muted-foreground">
              Possible duplicates <span className="tabular-nums">{suggested.length}</span>
            </h4>
            <ul className="flex flex-col gap-2">
              {suggested.map((candidate) => (
                <DuplicateRow
                  key={candidate.id}
                  candidate={candidate}
                  // A merged node already shows its members, so show the whole pair.
                  self={merged ? undefined : item.id}
                  onOpen={props.onOpen}
                  onConfirm={props.onConfirm}
                  onDismiss={props.onDismiss}
                />
              ))}
            </ul>
          </section>
        )}

        {props.blockers.length > 0 && (
          <div role="status" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <p className="font-medium text-destructive">
              Blocked by {props.blockers.length === 1 ? "1 open item" : `${props.blockers.length} open items`}
            </p>
            <p className="text-muted-foreground">
              {props.blockers.map((b) => `${displayId(b)} (${STATUS_LABELS[b.status].toLowerCase()})`).join(", ")}
            </p>
          </div>
        )}

        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No links with the current filters.</p>
        ) : (
          groups.map((group) => (
            <section key={group.label} className="flex flex-col gap-1">
              <h4 className="flex gap-1.5 px-2 text-xs font-medium text-muted-foreground">
                {group.label}
                <span className="tabular-nums">{group.items.length}</span>
              </h4>
              {group.items.map(({ item: other, edge }) => (
                <ConnectionRow key={edge.id} item={other} edge={edge} onOpen={props.onOpen} />
              ))}
            </section>
          ))
        )}

        <Separator />
        <div className="flex flex-wrap gap-2">
          {members.map((member) => (
            <Button key={member.id} asChild variant="outline" size="sm" className="w-fit">
              <a href={member.source.url} target="_blank" rel="noreferrer">
                <ExternalLink />
                {merged ? `Open ${displayId(member)}` : `Open in ${SOURCE_LABELS[member.source.system]}`}
              </a>
            </Button>
          ))}
        </div>
      </CardContent>
    </>
  );
}

/** A suggested pair with its evidence and the two decisions a person can make about it. */
function DuplicateRow({ candidate, self, onOpen, onConfirm, onDismiss }: {
  candidate: DuplicateCandidate;
  /** When set, show only the other item of the pair. */
  self?: string;
  onOpen: (id: string) => void;
  onConfirm: (candidate: DuplicateCandidate) => void;
  onDismiss: (candidate: DuplicateCandidate) => void;
}) {
  const pct = Math.round(candidate.score * 100);
  const shown = self ? [candidate.a.id === self ? candidate.b : candidate.a] : [candidate.a, candidate.b];

  return (
    <li className="flex flex-col gap-2 rounded-md border px-3 py-2.5">
      <div className="flex flex-col gap-1">
        {shown.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onOpen(item.id)}
            className="flex items-start gap-2 rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.source.system])} />
            <span className="min-w-0">
              <span className="font-mono text-xs text-muted-foreground">{displayId(item)}</span> {item.title}
            </span>
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 text-xs">
        <span aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-amber-500" style={{ width: `${pct}%` }} />
        </span>
        <span className="font-medium tabular-nums">{pct}% match</span>
      </div>
      <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
        {candidate.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => onConfirm(candidate)}>
          <Check />
          Same work
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDismiss(candidate)}>
          <X />
          Not the same
        </Button>
      </div>
    </li>
  );
}

function ConnectionRow({ item, edge, onOpen }: { item: WorkItem; edge: GraphEdge; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item.id)}
      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.source.system])} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>
          <span className="font-mono text-xs text-muted-foreground">{displayId(item)}</span> {item.title}
        </span>
        <span className="text-xs text-muted-foreground">
          {STATUS_LABELS[item.status]}
          {edge.relation?.comment ? ` · ${edge.relation.comment}` : ""}
        </span>
      </span>
      {edge.crossTool && (
        <Badge variant="outline" className="shrink-0" title="Stored in your app. Neither tool can link to the other.">
          Cross-tool
        </Badge>
      )}
    </button>
  );
}

function GraphSummary(props: {
  graph: WorkGraph;
  items: WorkItem[];
  relations: Relation[];
  candidates: DuplicateCandidate[];
  suggestions: DuplicateCandidate[];
  strictness: Strictness;
  merged: boolean;
  onOpen: (id: string) => void;
  onConfirm: (candidate: DuplicateCandidate) => void;
  onDismiss: (candidate: DuplicateCandidate) => void;
}) {
  const { graph, items, relations, suggestions, onOpen } = props;
  const blocked = graph.nodes.filter((n) => n.blocked);
  const confirmed = props.candidates.filter((c) => c.status === "confirmed");
  const links = graph.edges.filter((e) => e.type !== "possible-duplicate");
  const stats = [
    { label: props.merged ? "Unique work items" : "Work items", value: graph.nodes.length },
    { label: "Links", value: links.length },
    { label: "Cross-tool links", value: links.filter((e) => e.crossTool).length },
    { label: "Possible duplicates", value: suggestions.length },
  ];

  return (
    <>
      <CardHeader className="gap-1 px-4">
        <CardTitle className="text-base">Overview</CardTitle>
        <p className="text-sm text-muted-foreground">Select a work item to see what it's linked to.</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 px-4">
        <dl className="grid grid-cols-2 gap-2">
          {stats.map((stat) => (
            <div key={stat.label} className="flex flex-col gap-0.5 rounded-md bg-muted/60 px-3 py-2">
              <dt className="text-xs text-muted-foreground">{stat.label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>

        <section className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5 px-2">
            <h4 className="flex gap-1.5 text-xs font-medium text-muted-foreground">
              Possible duplicates <span className="tabular-nums">{suggestions.length}</span>
            </h4>
            <p className="text-xs text-muted-foreground">
              Items that look like the same work in Jira and Azure DevOps. Matching: {STRICTNESS[props.strictness].label.toLowerCase()}.
            </p>
          </div>
          {suggestions.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">
              {props.strictness === "loose"
                ? "No likely duplicates found."
                : "No likely duplicates at this setting. Set matching to Loose to see weaker matches."}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {suggestions.map((candidate) => (
                <DuplicateRow
                  key={candidate.id}
                  candidate={candidate}
                  onOpen={onOpen}
                  onConfirm={props.onConfirm}
                  onDismiss={props.onDismiss}
                />
              ))}
            </ul>
          )}
        </section>

        {confirmed.length > 0 && (
          <section className="flex flex-col gap-1">
            <h4 className="flex gap-1.5 px-2 text-xs font-medium text-muted-foreground">
              Confirmed as the same work <span className="tabular-nums">{confirmed.length}</span>
            </h4>
            {confirmed.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                onClick={() => onOpen(candidate.a.id)}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span aria-hidden className="mt-1.5 flex shrink-0 gap-0.5">
                  <span className={cn("size-2 rounded-full", DOT[candidate.a.source.system])} />
                  <span className={cn("size-2 rounded-full", DOT[candidate.b.source.system])} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>{candidate.a.title}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {displayId(candidate.a)} · {displayId(candidate.b)}
                  </span>
                </span>
              </button>
            ))}
          </section>
        )}

        <section className="flex flex-col gap-1">
          <h4 className="flex gap-1.5 px-2 text-xs font-medium text-muted-foreground">
            Blocked <span className="tabular-nums">{blocked.length}</span>
          </h4>
          {blocked.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">Nothing is blocked.</p>
          ) : (
            blocked.map(({ item, members }) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpen(item.id)}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.source.system])} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>
                    <span className="font-mono text-xs text-muted-foreground">{displayId(item)}</span> {item.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Waiting on{" "}
                    {[...new Set(members.flatMap((m) => openBlockers(items, relations, m.id)).map(displayId))].join(", ")}
                  </span>
                </span>
              </button>
            ))
          )}
        </section>
      </CardContent>
    </>
  );
}

function Legend({ markerId, merged }: { markerId: string; merged: boolean }) {
  const edges: { label: string; type?: EdgeType; crossTool?: boolean }[] = [
    { label: "Parent", type: "parent" },
    { label: "Blocks", type: "blocks" },
    { label: "Relates", type: "relates" },
    { label: "Duplicate", type: "duplicates" },
    { label: "Possible duplicate", type: "possible-duplicate" },
    { label: "Cross-tool, stored in your app", crossTool: true },
  ];
  const arrow: Partial<Record<EdgeType, string>> = {
    blocks: "arrow-blocks",
    duplicates: "arrow-duplicates",
  };
  return (
    <div className="flex flex-col gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {(Object.keys(SOURCE_LABELS) as Source[]).map((system) => (
          <li key={system} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2.5 rounded-full", DOT[system])} />
            {SOURCE_LABELS[system]}
          </li>
        ))}
        {merged && (
          <li className="flex items-center gap-1.5">
            <svg aria-hidden width="16" height="16" viewBox="-8 -8 16 16">
              <path d="M0 -5 A 5 5 0 0 0 0 5 Z" className={NODE_STYLE.jira} strokeWidth={1.5} />
              <path d="M0 -5 A 5 5 0 0 1 0 5 Z" className={NODE_STYLE["azure-devops"]} strokeWidth={1.5} />
              <circle r="7" className="fill-none stroke-amber-500" strokeWidth={1.2} />
            </svg>
            Merged: same work in both tools
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <svg aria-hidden width="14" height="14" viewBox="0 0 14 14">
            <circle cx="7" cy="7" r="5.5" className="fill-none stroke-destructive [stroke-dasharray:2_2]" strokeWidth={1.5} />
          </svg>
          Blocked
        </li>
        {edges.map((item) => (
          <li key={item.label} className="flex items-center gap-1.5">
            <svg aria-hidden width="28" height="10" viewBox="0 0 28 10">
              {item.crossTool ? (
                <line x1="3" y1="5" x2="25" y2="5" stroke={CROSS_TOOL_HALO} strokeOpacity={0.35} strokeWidth={7} strokeLinecap="round" />
              ) : (
                <line
                  x1="1"
                  y1="5"
                  x2={arrow[item.type!] ? 22 : 27}
                  y2="5"
                  className={EDGE_STYLE[item.type!]}
                  strokeWidth={EDGE_WIDTH[item.type!] ?? 1.5}
                  markerEnd={arrow[item.type!] ? `url(#${markerId}-${arrow[item.type!]})` : undefined}
                />
              )}
            </svg>
            {item.label}
          </li>
        ))}
      </ul>
      <p>
        Drag to pan, Ctrl or ⌘ + scroll to zoom, drag a node to pin it, click a node to see its links. The percentage on a
        dashed amber link is how closely the two items match.
      </p>
    </div>
  );
}

function edgeTitle(edge: GraphEdge): string {
  const from = edge.from.split(":")[1];
  const to = edge.to.split(":")[1];
  if (edge.type === "possible-duplicate") {
    return `${from} may be the same work as ${to} (${Math.round((edge.candidate?.score ?? 0) * 100)}% match)`;
  }
  const meta = EDGE_META[edge.type];
  const verb = edge.type === "parent" ? "is parent of" : meta.outgoing.toLowerCase();
  const where = edge.crossTool ? " (cross-tool, stored in your app)" : "";
  return `${from} ${verb} ${to}${where}`;
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Try again.";
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
