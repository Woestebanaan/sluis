/**
 * Planning (PLAN.md M20): the filtered items as bars on a time axis, a Gantt chart. Built for a
 * mouse and a wide window.
 *
 * Rows are the graph's tree as an outline, read through the same routes a level at a time
 * (work-item-graph/use-tree-pages.ts, with `spans`): each tool's top level, each row opening its
 * children, filters keeping matches under their real parents. Only the rows on screen are in the
 * page (TanStack Virtual), and the header, the sprint bands and the arrows are drawn for the
 * stretch of time on screen.
 *
 * A row's bar comes from its item's own dates, else from its sprint's (hatched); a parent without
 * either gets a bracket over what's planned below it. Blocking links between rows on the chart are
 * arrows, red when the blocked item starts before its blocker ends. The critical path, a switch,
 * is read from the api over every planned item the filters match (POST /api/plan/critical-path).
 *
 * Dragging a bar drafts new dates, and nothing reaches the tool until I apply it: the whole bar
 * moves both, an end moves one, a day at a time. The bar goes there at once, outlined as a draft
 * with its old place faint behind it, and goes back if the draft isn't saved. A bar with a draft
 * waiting, one drawn from a sprint and a parent's bracket don't drag.
 *
 * Exceptions, as on the graph (PLAN.md M21): an item the filters or "Only planned items" leave
 * out becomes one when it's opened here and gets a row, without a bar when it has no dates; under
 * an open row, one more row stands for its children that are left out ("Show 2 that aren't
 * planned"), and shows them.
 *
 * What it shows lives in the URL: the filters, the selected item, the zoom and the switches,
 * which are in the chart's toolbar (plan-switches.tsx). The toolbar is on the filter bar's line,
 * where every view's own tools are (components/view-tools.tsx). What's expanded and where it's
 * scrolled to are local to the page.
 */
import { dayNumber, itemRef, planSpan, roomBetween, type EditableFields, TREE_LINKS_MAX, TREE_PAGE, type CriticalPathResult, type DayCount, type PlanSpan, type TreeCard, type ViewItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "cn";
import { CalendarDays, ChevronDown, ChevronRight, Eye, FoldVertical, LocateFixed, UnfoldVertical } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DraftBadge, draftOf, shownId } from "@/components/draft-mark";
import { RequestProblem } from "@/components/problem-notice";
import { ViewCount, ViewTools } from "@/components/view-tools";
import { ItemTypeIcon, itemTypeStyle, StateBadge, TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { buildLoadedGraph, collapseOneLevel, expandOneLevel, expandTop, TOP, visibleIds, type Gap, type Levels } from "@/components/work-item-graph/loaded-tree";
import { useExceptions } from "@/components/work-item-graph/use-exceptions";
import { filtersKey, useTreePages, type TreeView } from "@/components/work-item-graph/use-tree-pages";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useDetailsControls } from "@/lib/details";
import { canWrite } from "@/lib/editing";
import type { Exception } from "@/lib/exceptions";
import { dayKey } from "@/lib/format";
import { DAY_COUNT_LABELS, usePlanDays } from "@/lib/plan-settings";
import { queryKeys, useMeta } from "@/lib/queries";
import { cleanQuery, showsDrafts, type PlanSpec } from "@/lib/view-spec";
import { PlanSwitches } from "./plan-switches";
import { arrowPath, BAR_HEIGHT, barOf, bracketOf, draggedDates, ROW_HEIGHT, sprintStrips, type Bar, type DragMode } from "./plan-layout";
import { dayWords, headerTicks, timeScale, xOfDay, type Tick, type TimeScale } from "./time-scale";

/** The outline's column, left of the chart. */
const LEFT_WIDTH = 420;
/** One row of the header: the axis has two, and each strip of sprints one. */
const HEADER_ROW = 22;
/** As the graph: opening levels stops here. */
const MAX_LOADED_ROWS = 2_000;

export interface PlanViewProps {
  spec: PlanSpec;
  /** `replace`: without a step in the history, for an exception the chart adds on its own. */
  onChange: (spec: PlanSpec, options?: { replace?: boolean }) => void;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const daysWord = (count: number, days: DayCount) => `${count} ${days === "working" ? "working " : ""}${count === 1 ? "day" : "days"}`;

/** A bar's tooltip: the item, when it's planned and where that comes from, and its room on the critical path. */
function barTitle(item: ViewItem, span: PlanSpan, late: boolean, room: number | undefined, days: DayCount, thisYear: number): string {
  const lines = [`${shownId(item)} ${item.title}`];
  if (span.start !== undefined && span.end !== undefined) {
    const length = dayNumber(span.end) - dayNumber(span.start) + 1;
    lines.push(`${dayWords(span.start, thisYear)} to ${dayWords(span.end, thisYear)} (${length} ${length === 1 ? "day" : "days"})`);
  } else if (span.end !== undefined) lines.push(`Ends ${dayWords(span.end, thisYear)}, no start date`);
  else if (span.start !== undefined) lines.push(`Starts ${dayWords(span.start, thisYear)}, no end date`);
  if (span.from === "sprint") lines.push(`From its sprint, ${item.sprint?.name ?? ""}: it has no dates of its own`);
  if (late) lines.push("Past its end and not done");
  if (room !== undefined) lines.push(room > 0 ? `${daysWord(room, days)} of room before it moves the end` : room === 0 ? "No room: any delay moves the end" : `${daysWord(-room, days)} too late for what it blocks`);
  return lines.join("\n");
}

/** What the critical path found, in a line. */
function pathWords(result: CriticalPathResult): string {
  const days = DAY_COUNT_LABELS[result.days].toLowerCase();
  if (result.linked === 0) return "No blocking links between the planned items in view, so there's no path to show.";
  const end = result.endTitle ?? result.end ?? "the end";
  if (result.path.length === 0) return `Nothing holds up “${end}”: everything that blocks it has room, counted in ${days}.`;
  return `${result.path.length} items decide when “${end}” ends, counted in ${days}.`;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

interface RowCritical {
  /** A path is showing: rows off it step back. */
  active: boolean;
  onPath: boolean;
  room: number | undefined;
  days: DayCount;
}

interface ItemRowProps {
  card: Extract<TreeCard, { kind: "item" }>;
  depth: number;
  top: number;
  expanded: boolean;
  selected: boolean;
  filtered: boolean;
  scale: TimeScale;
  today: number;
  critical: RowCritical;
  /** This row's bar is being dragged: by how many days, and which part of it. */
  drag: { mode: DragMode; days: number } | null;
  /** Its bar can be dragged: its own dates, no draft waiting. */
  draggable: boolean;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onDragStart: (id: string, mode: DragMode, clientX: number) => void;
}

const indent = (depth: number): CSSProperties => ({ paddingLeft: 8 + depth * 16 });
const rowStyle = (top: number): CSSProperties => ({ top, height: ROW_HEIGHT, width: "100%" });
const LEFT_CELL = "sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-b bg-card pr-2 text-sm";

function barStyle(bar: Bar, color: string): CSSProperties {
  const base: CSSProperties = { left: LEFT_WIDTH + bar.x, width: bar.width, height: BAR_HEIGHT, top: (ROW_HEIGHT - BAR_HEIGHT) / 2 };
  if (bar.kind === "sprint") return { ...base, backgroundImage: `repeating-linear-gradient(135deg, ${color}66 0 6px, ${color}26 6px 12px)`, border: `1px solid ${color}` };
  if (bar.kind === "open") return { ...base, backgroundImage: `linear-gradient(to right, ${color}, ${color}00)` };
  return { ...base, backgroundColor: color };
}

const ItemRow = memo(function ItemRow({ card, depth, top, expanded, selected, filtered, scale, today, critical, drag, draggable, onToggle, onOpen, onDragStart }: ItemRowProps) {
  const { item } = card;
  const stored = planSpan(item);
  // While it's dragged, the bar shows the dates it would get.
  const dragged = stored && drag ? draggedDates(stored, drag.mode, drag.days) : undefined;
  const span: PlanSpan | undefined = stored && dragged ? { ...(dragged.startDate ? { start: dragged.startDate } : {}), ...(dragged.endDate ? { end: dragged.endDate } : {}), from: "own" } : stored;
  const bar = span ? barOf(scale, span) : undefined;
  // Where a draft moved it from: the tool's own dates, faint behind the bar.
  const wasSpan = card.was ? planSpan(card.was) : undefined;
  const ghost = wasSpan ? barOf(scale, wasSpan) : undefined;
  const thisYear = Number(dayKey(Date.now()).slice(0, 4));
  const bracket = !bar && card.below ? bracketOf(scale, card.below) : undefined;
  const done = item.status === "done";
  const late = span?.end !== undefined && !done && dayNumber(span.end) < today;
  const color = itemTypeStyle(item).color;
  const hasChildren = card.childCount > 0;
  // With filters, none of its children match ("0/40"): opening it shows them anyway, as exceptions.
  const noneMatch = filtered && card.childCount === 0 && card.childTotal > 0;
  const draft = draftOf(item);
  const stepBack = critical.active && !critical.onPath;
  return (
    <div role="row" aria-selected={selected} data-row={item.id} className={cn("absolute left-0 flex", selected && "bg-accent/40")} style={rowStyle(top)}>
      <div role="gridcell" className={cn(LEFT_CELL, selected && "bg-accent", !card.matches && "text-muted-foreground")} style={{ ...indent(depth), width: LEFT_WIDTH }}>
        {hasChildren || noneMatch ? (
          <button
            type="button"
            className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-expanded={expanded && !noneMatch}
            aria-label={noneMatch ? `Show what's under ${shownId(item)}, which doesn't match the filters` : `${expanded ? "Close" : "Open"} what's under ${shownId(item)}`}
            title={noneMatch ? `None of the ${card.childTotal.toLocaleString()} under it match the filters. Open to show them anyway.` : undefined}
            onClick={() => onToggle(item.id)}
          >
            {expanded && !noneMatch ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        ) : (
          <span className="size-5 shrink-0" />
        )}
        <ItemTypeIcon item={item} />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shownId(item)}</span>
        <button type="button" className={cn("min-w-0 flex-1 truncate text-left hover:underline", !card.matches && "opacity-70")} title={item.title} onClick={() => onOpen(item.id)}>
          {item.title}
        </button>
        <DraftBadge mark={draft} className="px-1 py-0 text-[10px]" />
        {card.also && (
          <span className="flex shrink-0 text-muted-foreground" title="Doesn't match the filters. Showing it anyway: it's under “Also showing” in the filter bar.">
            <Eye aria-label="Also showing" className="size-3.5" />
          </span>
        )}
        {(hasChildren || noneMatch) && filtered && card.childCount !== card.childTotal && (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums" title={`${card.childCount} of ${card.childTotal} under it match the filters`}>
            {card.childCount}/{card.childTotal}
          </span>
        )}
        <StateBadge item={item} className="max-w-24 shrink-0" />
      </div>
      {ghost && (
        <div
          aria-hidden
          data-was={item.id}
          className={cn("pointer-events-none absolute rounded-sm border border-dashed border-muted-foreground/60", ghost.kind === "milestone" && "rotate-45 rounded-[2px]")}
          style={{ left: LEFT_WIDTH + ghost.x, width: ghost.width, height: BAR_HEIGHT, top: (ROW_HEIGHT - BAR_HEIGHT) / 2 }}
        />
      )}
      {bar && span && drag && (
        <div role="status" className="pointer-events-none absolute z-20 rounded-sm border bg-popover px-1.5 text-[11px] leading-4 whitespace-nowrap text-popover-foreground shadow-sm" style={{ left: LEFT_WIDTH + bar.x, top: -9 }}>
          {[span.start, span.end].filter((day) => day !== undefined).map((day) => dayWords(day, thisYear)).join(" to ")}
        </div>
      )}
      {bar && span && (
        <button
          type="button"
          data-bar={item.id}
          data-kind={bar.kind}
          data-late={late ? "" : undefined}
          data-critical={critical.onPath ? "" : undefined}
          data-draft={draft ? "" : undefined}
          aria-label={`${shownId(item)} ${item.title}`}
          data-draggable={draggable ? "" : undefined}
          title={drag ? undefined : `${barTitle(item, span, late, critical.room, critical.days, thisYear)}${draggable ? "\nDrag to move it, or an end to change one date: saved as a draft" : ""}`}
          onPointerDown={
            draggable
              ? (event) => {
                  if (event.button !== 0) return;
                  const handle = (event.target as HTMLElement).dataset.handle;
                  onDragStart(item.id, handle === "start" ? "start" : handle === "end" ? "end" : "move", event.clientX);
                }
              : undefined
          }
          className={cn(
            "absolute z-10 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
            drag ? "cursor-grabbing" : draggable ? "cursor-grab" : "cursor-pointer",
            // A drag is the mouse's; touch scrolls the chart.
            draggable && "touch-pan-x touch-pan-y select-none",
            bar.kind === "milestone" && "rotate-45 rounded-[2px]",
            bar.kind === "open" && "rounded-r-none",
            done && "opacity-45",
            stepBack && "opacity-25",
            selected && "ring-2 ring-ring ring-offset-1 ring-offset-background",
            critical.onPath && "ring-2 ring-primary ring-offset-1 ring-offset-background",
            draft && "outline-2 outline-offset-2 outline-amber-500/80 outline-dashed",
          )}
          style={{ ...barStyle(bar, color), ...(late ? { boxShadow: "inset -4px 0 0 var(--destructive)" } : {}) }}
          onClick={() => onOpen(item.id)}
        >
          {draggable && bar.kind === "bar" && (
            <>
              <span data-handle="start" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" />
              <span data-handle="end" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" />
            </>
          )}
        </button>
      )}
      {bracket && (
        <div
          data-bracket={item.id}
          title={`${shownId(item)} ${item.title}\nWhat's planned under it: ${dayWords(card.below!.start)} to ${dayWords(card.below!.end)}`}
          className={cn("absolute z-10 rounded-t-[3px] border-x-2 border-t-2 border-muted-foreground/70", stepBack && "opacity-25")}
          style={{ left: LEFT_WIDTH + bracket.x, width: bracket.width, height: 7, top: ROW_HEIGHT / 2 - 4 }}
        />
      )}
    </div>
  );
});

function GroupRow({ card, top, expanded, onToggle }: { card: Extract<TreeCard, { kind: "group" }>; top: number; expanded: boolean; onToggle: (id: string) => void }) {
  return (
    <div role="row" data-row={card.group.id} className="absolute left-0 flex" style={rowStyle(top)}>
      <div role="gridcell" className={LEFT_CELL} style={{ ...indent(0), width: LEFT_WIDTH }}>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
          onClick={() => onToggle(card.group.id)}
        >
          {expanded ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
          <TypeIcon system={card.group.system} type={card.group.type} kind={card.group.kind} />
          <span className="truncate">{card.group.title}</span>
          <span className="shrink-0 text-[11px] tabular-nums">{card.childCount.toLocaleString()}</span>
        </button>
      </div>
    </div>
  );
}

/** `onlyPlanned`: nothing but "Only planned items" leaves rows out, so that's what the hidden ones lack. */
function GapRow({ gap, depth, top, loading, onlyPlanned, onLoad }: { gap: Gap; depth: number; top: number; loading: boolean; onlyPlanned: boolean; onLoad: (id: string) => void }) {
  return (
    <div role="row" data-row={gap.id} className="absolute left-0 flex" style={rowStyle(top)}>
      <div role="gridcell" className={LEFT_CELL} style={{ ...indent(depth), width: LEFT_WIDTH }}>
        <span className="size-5 shrink-0" />
        {gap.rest ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            title="The filters leave these out. Showing them adds them under “Also showing” in the filter bar."
            onClick={() => onLoad(gap.id)}
          >
            Show {gap.count.toLocaleString()} that {onlyPlanned ? (gap.count === 1 ? "isn't planned" : "aren't planned") : gap.count === 1 ? "doesn't match" : "don't match"}
          </Button>
        ) : gap.unread || loading ? (
          <span className="text-xs text-muted-foreground">Loading…</span>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onLoad(gap.id)}>
            Show {Math.min(TREE_PAGE, gap.count).toLocaleString()} more{gap.count > TREE_PAGE ? ` of ${gap.count.toLocaleString()}` : ""}
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

/** `edge`: the chart's left edge on screen, so a long stretch keeps its name in sight while it scrolls by. */
function TickRow({ ticks, top, edge }: { ticks: Tick[]; top: number; edge?: number }) {
  const strong = edge !== undefined;
  return (
    <>
      {ticks.map((tick) => (
        <div
          key={tick.key}
          title={tick.title}
          className={cn("absolute overflow-hidden border-b border-l px-1.5 text-[11px] leading-[21px] whitespace-nowrap text-muted-foreground", strong && "font-medium text-foreground")}
          style={{
            left: LEFT_WIDTH + tick.x,
            width: tick.width,
            top,
            height: HEADER_ROW,
            ...(strong ? { paddingLeft: 6 + Math.min(Math.max(edge - tick.x, 0), Math.max(tick.width - 120, 0)) } : {}),
          }}
        >
          {tick.label}
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

/** Counts the times the views were told to read again: a number that's new each time, whatever the clock says. */
let reads = 0;

/** Today as a day number, in this browser's time zone. */
const todayNumber = () => dayNumber(dayKey(Date.now()));

export function PlanView({ spec, onChange }: PlanViewProps) {
  const { data: meta } = useMeta();
  const { notice, saveDraft } = useChanges();
  const { show: showDetails } = useDetailsControls();
  const [days] = usePlanDays();
  const focusId = spec.focus ?? null;
  const zoom = spec.zoom ?? "month";
  const today = useMemo(todayNumber, []);
  const scale = useMemo(() => timeScale(zoom, today), [zoom, today]);

  const view = useMemo<TreeView>(() => {
    const { limit: _limit, planned: _planned, ...query } = spec.query;
    return { query: { ...query, includeDrafts: showsDrafts(spec.query), ...(spec.allItems ? {} : { planned: true }) }, spans: true };
  }, [spec.query, spec.allItems]);
  // What's open stays open under other exceptions (PLAN.md M21): only another filter starts from the top again.
  const viewKey = useMemo(() => filtersKey(view), [view]);
  const pages = useTreePages(view);
  const exceptions = useExceptions(spec, onChange);
  // Whether "Only planned items" is all that leaves rows out: no filter of the filter bar is on.
  const onlyPlanned = useMemo(() => {
    const { limit: _limit, planned: _planned, includeDrafts: _drafts, also: _also, ...filters } = spec.query;
    return !spec.allItems && Object.keys(cleanQuery(filters)).length === 0;
  }, [spec.query, spec.allItems]);

  // What's open, per view: another filter starts from the top again, as on the graph.
  const [expandState, setExpandState] = useState<{ viewKey: string; expanded: ReadonlySet<string>; opened: boolean }>({ viewKey, expanded: new Set(), opened: false });
  const current = expandState.viewKey === viewKey ? expandState : { viewKey, expanded: new Set<string>(), opened: false };
  if (current !== expandState) setExpandState(current);
  const { expanded } = current;
  const setExpanded = useCallback(
    (update: (prev: ReadonlySet<string>) => ReadonlySet<string>) => setExpandState((state) => (state.viewKey === viewKey ? { ...state, expanded: update(state.expanded) } : state)),
    [viewKey],
  );

  const graph = useMemo(() => buildLoadedGraph(pages.levels, expanded), [pages.levels, expanded]);
  const { tree } = graph;

  // The first look: the top level's first page, then its rows opened.
  const topLoaded = pages.levels.has(TOP);
  useEffect(() => {
    if (!topLoaded && !pages.loading.has(TOP)) void pages.load([{ parent: null }], [TOP]);
  }, [topLoaded, pages]);
  useEffect(() => {
    if (!topLoaded || current.opened) return;
    setExpandState((state) => (state.viewKey === viewKey ? { ...state, expanded: new Set([...state.expanded, ...expandTop(graph)]), opened: true } : state));
  }, [topLoaded, current.opened, graph, viewKey]);

  const visible = useMemo(() => visibleIds(graph, expanded), [graph, expanded]);
  const rowOf = useMemo(() => new Map(visible.map((id, index) => [id, index])), [visible]);

  // Opened rows whose children haven't been read: one request for all of them.
  const unread = useMemo(() => visible.filter((id) => graph.gaps.get(id)?.unread), [visible, graph]);
  useEffect(() => {
    const waiting = unread.filter((id) => !pages.loading.has(id));
    if (waiting.length > 0) void pages.load(waiting.map((id) => ({ parent: graph.gaps.get(id)!.parent })), waiting);
  }, [unread, graph, pages]);

  const toggle = useCallback(
    (id: string) => {
      const card = graph.cards.get(id);
      // None of what's under it matches the filters: opening it shows them anyway, as exceptions.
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
  const loadMore = useCallback(
    (gapId: string) => {
      const gap = graph.gaps.get(gapId);
      if (!gap || pages.loading.has(gapId)) return;
      // "Show 37 that don't match": the row's other children, as exceptions. They come with its level, read again.
      if (gap.rest) {
        if (gap.parent !== null) exceptions.add({ kind: "children", id: gap.parent });
        return;
      }
      void pages.load([{ parent: gap.parent, ...(gap.after ? { after: gap.after } : {}) }], [gapId]);
    },
    [graph, pages, exceptions],
  );

  // A sync or a change elsewhere: read the levels on the chart again, in one request.
  const epoch = useQuery({ queryKey: [...queryKeys.views, "plan"], queryFn: () => ++reads, staleTime: Infinity });
  const seenEpoch = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (epoch.data === undefined) return;
    const before = seenEpoch.current;
    seenEpoch.current = epoch.data;
    if (before === undefined || before === epoch.data) return;
    void pages.reload([TOP, ...visible.filter((id) => expanded.has(id) && pages.levels.has(id))], { dropOthers: true });
  }, [epoch.data, visible, expanded, pages]);

  // --- Scrolling: one box scrolls both ways; the header and the outline stick to its edges. ---
  const scroller = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const frame = useRef(0);
  const measure = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const element = scroller.current;
      if (!element) return;
      setBox((prev) =>
        prev.left === element.scrollLeft && prev.top === element.scrollTop && prev.width === element.clientWidth && prev.height === element.clientHeight
          ? prev
          : { left: element.scrollLeft, top: element.scrollTop, width: element.clientWidth, height: element.clientHeight },
      );
    });
  }, []);
  const ready = topLoaded && (pages.levels.get(TOP)?.total ?? 0) > 0;
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [measure, ready]);

  const chartWidth = Math.max(box.width - LEFT_WIDTH, 0);
  /** Puts a day a quarter of the way into the chart. */
  const scrollToDay = useCallback(
    (day: number, behavior: ScrollBehavior = "auto") => {
      const element = scroller.current;
      if (!element) return;
      element.scrollTo({ left: Math.max(xOfDay(scale, day) - Math.max(element.clientWidth - LEFT_WIDTH, 0) / 4, 0), behavior });
    },
    [scale],
  );

  // It opens with today a quarter of the way in. A new zoom keeps the day at that quarter where it was, so today stays in sight.
  const anchorOf = useCallback((element: HTMLElement, at: TimeScale) => at.first + Math.floor((element.scrollLeft + Math.max(element.clientWidth - LEFT_WIDTH, 0) / 4) / at.dayWidth), []);
  const placed = useRef<{ zoom: string; anchor: number } | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !ready) return;
    if (placed.current === null) scrollToDay(today);
    else if (placed.current.zoom !== scale.zoom) scrollToDay(placed.current.anchor);
    placed.current = { zoom: scale.zoom, anchor: anchorOf(element, scale) };
    measure();
  }, [ready, scale, today, scrollToDay, measure, anchorOf]);
  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (element && placed.current && placed.current.zoom === scale.zoom) placed.current.anchor = anchorOf(element, scale);
    measure();
  }, [scale, measure, anchorOf]);

  // --- Sprints ---
  const projectsInView = useMemo(() => {
    const keys = new Set<string>();
    for (const item of tree.items.values()) keys.add(item.source.system === "jira" ? "jira" : `azure-devops:${item.source.project}`);
    return keys;
  }, [tree]);
  const strips = useMemo(() => (spec.hideSprints || !meta ? [] : sprintStrips(meta.sprints, projectsInView, today)), [spec.hideSprints, meta, projectsInView, today]);
  const headerHeight = HEADER_ROW * (2 + strips.length);

  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    scrollPaddingStart: headerHeight,
  });
  const virtualRows = virtualizer.getVirtualItems();

  // --- The selected item ---
  const select = useCallback(
    (id: string | null) => {
      const { focus: _focus, ...rest } = spec;
      onChange(id ? { ...rest, focus: id } : rest);
    },
    [spec, onChange],
  );
  const revealedFocus = useRef<string | null>(null);
  /** A row or bar was clicked: it's on screen already, so nothing scrolls. */
  const open = useCallback(
    (id: string) => {
      // The click that ends a drag isn't a click on the bar.
      if (justDragged.current === id) return;
      revealedFocus.current = id;
      select(id);
      showDetails();
    },
    [select, showDetails],
  );

  // --- Dragging a bar: new dates as a draft ---
  const [drag, setDrag] = useState<{ id: string; mode: DragMode; days: number } | null>(null);
  const justDragged = useRef<string | null>(null);
  const live = useRef({ tree, scale, meta, pages });
  live.current = { tree, scale, meta, pages };
  /** Saves the dates a drag ended on as a draft. The bar is there already; it goes back if the draft isn't saved. */
  const dropBar = useCallback(
    async (id: string, mode: DragMode, days: number) => {
      const { tree: loaded, meta: known, pages: loadedPages } = live.current;
      const item = loaded.items.get(id);
      const span = item && planSpan(item);
      if (!item || !span || span.from !== "own") return;
      const next = draggedDates(span, mode, days);
      const fields: EditableFields = {
        ...(next.startDate !== undefined && next.startDate !== item.startDate ? { startDate: next.startDate } : {}),
        ...(next.endDate !== undefined && next.endDate !== item.endDate ? { endDate: next.endDate } : {}),
      };
      if (Object.keys(fields).length === 0) return;
      loadedPages.update((levels) => withDates(levels, id, next));
      const outcome = await saveDraft({ kind: "update", itemId: id, fields }, { baseRevision: item.source.revision, offerApply: canWrite(known, item.source.system) });
      // Not saved: read the rows again, which puts the bar back.
      if (outcome.status === "error") void live.current.pages.reload([...live.current.pages.levels.keys()]);
    },
    [saveDraft],
  );
  const startDrag = useCallback(
    (id: string, mode: DragMode, clientX: number) => {
      let days = 0;
      const move = (event: PointerEvent) => {
        const moved = Math.round((event.clientX - clientX) / live.current.scale.dayWidth);
        if (moved === days) return;
        days = moved;
        setDrag({ id, mode, days });
      };
      const end = (event: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        setDrag(null);
        if (days === 0 || event.type === "pointercancel") return;
        justDragged.current = id;
        setTimeout(() => (justDragged.current = null), 0);
        void dropBar(id, mode, days);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    },
    [dropBar],
  );

  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  /**
   * Loads the levels down to `id` and opens them; the chart then scrolls to its row and bar. An item
   * the filters or "Only planned items" leave out becomes an exception and shows anyway (PLAN.md
   * M21), without a bar when it has no dates: the chart comes back here once the view has it (below).
   */
  const awaited = useRef<string | null>(null);
  const reveal = useCallback(
    async (id: string) => {
      let found;
      try {
        found = await pages.reveal(id);
      } catch {
        return notice(`Couldn't load where ${itemRef(id)} sits. Try again.`);
      }
      if (!found) return notice(`There's no ${itemRef(id)} here. It may be gone from its tool.`);
      if (found.hidden) {
        const exception: Exception = { kind: "item", id };
        if (found.hidden !== "filters" || exceptions.has(exception)) return notice(`${itemRef(id)} doesn't match these filters, and nothing under it does. Clear the filters to see it.`, "info");
        if (!exceptions.add(exception)) return;
        awaited.current = id;
        return notice(spec.allItems ? `${itemRef(id)} doesn't match the filters. Showing it anyway.` : `${itemRef(id)} isn't planned, or doesn't match the filters. Showing it anyway.`, "info", {
          label: "Undo",
          onClick: () => exceptions.remove(exception),
        });
      }
      setExpanded((prev) => (found.path.every((step) => prev.has(step)) ? prev : new Set([...prev, ...found.path])));
      setScrollTarget(id);
    },
    [pages, notice, setExpanded, spec.allItems, exceptions],
  );
  // Once the view has the exception, open the outline down to the item it was made for.
  useEffect(() => {
    const id = awaited.current;
    if (!id || !exceptions.has({ kind: "item", id })) return;
    awaited.current = null;
    void reveal(id);
  }, [spec.query, reveal, exceptions]);
  // A selection from outside the chart (a link, back and forward, the details): open the outline down to it.
  useEffect(() => {
    if (!focusId) revealedFocus.current = null;
    if (!focusId || revealedFocus.current === focusId || !topLoaded) return;
    revealedFocus.current = focusId;
    if (rowOf.has(focusId)) setScrollTarget(focusId);
    else void reveal(focusId);
  }, [focusId, topLoaded, rowOf, reveal]);
  useEffect(() => {
    if (scrollTarget === null) return;
    const index = rowOf.get(scrollTarget);
    if (index === undefined) return;
    setScrollTarget(null);
    virtualizer.scrollToIndex(index, { align: "center" });
    const card = graph.cards.get(scrollTarget);
    const span = card?.kind === "item" ? (planSpan(card.item) ?? (card.below ? { ...card.below, from: "own" as const } : undefined)) : undefined;
    const day = span?.start ?? span?.end;
    if (day !== undefined) scrollToDay(dayNumber(day));
  }, [scrollTarget, rowOf, virtualizer, graph, scrollToDay]);
  const goToSelected = useCallback(() => {
    if (!focusId) return;
    if (rowOf.has(focusId)) setScrollTarget(focusId);
    else void reveal(focusId);
  }, [focusId, rowOf, reveal]);

  // --- Blocking links between the rows, as arrows ---
  const linkIds = useMemo(() => {
    const loaded = [...tree.items.keys()].sort();
    return loaded.length <= TREE_LINKS_MAX ? loaded : visible.filter((id) => tree.items.has(id)).slice(0, TREE_LINKS_MAX);
  }, [tree, visible]);
  const linkIdsKey = useMemo(() => linkIds.join(" "), [linkIds]);
  const includeDrafts = view.query.includeDrafts === true;
  const links = useQuery({
    queryKey: [...queryKeys.views, "plan-links", includeDrafts, linkIdsKey],
    queryFn: () => api.treeLinks({ ids: linkIds, includeDrafts }),
    enabled: linkIds.length > 1,
    placeholderData: keepPreviousData,
  });

  // --- The critical path ---
  const pathQuery = useMemo(() => {
    const { limit: _limit, planned: _planned, includeDrafts: _includeDrafts, ...query } = spec.query;
    return query;
  }, [spec.query]);
  const path = useQuery({
    // With drafts shown, drafted dates count: a bar dragged here shows what it would do to the path before it's applied.
    queryKey: [...queryKeys.views, "plan-critical-path", pathQuery, includeDrafts, focusId, days],
    queryFn: () => api.criticalPath({ query: includeDrafts ? { ...pathQuery, includeDrafts: true } : pathQuery, ...(focusId ? { end: focusId } : {}), days }),
    enabled: spec.criticalPath === true,
    placeholderData: keepPreviousData,
  });
  const critical = spec.criticalPath ? path.data : undefined;
  const onPath = useMemo(() => new Set(critical?.path.map((step) => step.id)), [critical]);
  const criticalLinks = useMemo(() => new Set(critical?.links.map((link) => `${link.from}\u0000${link.to}`)), [critical]);
  const pathActive = onPath.size > 0;

  const [showingPath, setShowingPath] = useState(false);
  /** Opens the outline down to every item on the path, one request each, and goes to the first. */
  const showPath = useCallback(async () => {
    if (!critical || critical.path.length === 0) return;
    setShowingPath(true);
    try {
      const opened = new Set<string>();
      for (const step of critical.path) {
        if (rowOf.has(step.id)) continue;
        const found = await pages.reveal(step.id);
        if (found && !found.hidden) for (const id of found.path) opened.add(id);
      }
      if (opened.size > 0) setExpanded((prev) => new Set([...prev, ...opened]));
      setScrollTarget(critical.path[0]!.id);
    } catch {
      notice("Couldn't load every item on the path. Try again.");
    } finally {
      setShowingPath(false);
    }
  }, [critical, rowOf, pages, setExpanded, notice]);
  const hiddenOnPath = critical ? critical.path.filter((step) => !rowOf.has(step.id)).length : 0;

  // --- Arrows, for the links with a bar at both ends ---
  const firstRow = virtualRows[0]?.index ?? 0;
  const lastRow = virtualRows.at(-1)?.index ?? -1;
  const arrows = useMemo(() => {
    const drawn: { key: string; d: string; tone: "plain" | "late" | "draft" | "critical" }[] = [];
    for (const link of links.data ?? []) {
      if (link.type !== "blocks") continue;
      const fromRow = rowOf.get(link.from);
      const toRow = rowOf.get(link.to);
      if (fromRow === undefined || toRow === undefined) continue;
      if (Math.max(fromRow, toRow) < firstRow || Math.min(fromRow, toRow) > lastRow) continue;
      const from = tree.items.get(link.from);
      const to = tree.items.get(link.to);
      const fromSpan = from && planSpan(from);
      const toSpan = to && planSpan(to);
      if (!fromSpan || !toSpan) continue;
      const isCritical = criticalLinks.has(`${link.from}\u0000${link.to}`);
      const late = roomBetween(fromSpan.end ?? fromSpan.start!, toSpan.start ?? toSpan.end!, "calendar") < 0;
      drawn.push({
        key: `${link.from} ${link.to}`,
        d: arrowPath({ x: barOf(scale, fromSpan).right, row: fromRow }, { x: barOf(scale, toSpan).left, row: toRow }),
        tone: isCritical ? "critical" : link.draftId ? "draft" : late ? "late" : "plain",
      });
    }
    return drawn;
  }, [links.data, rowOf, firstRow, lastRow, tree, scale, criticalLinks]);

  // --- Levels ---
  const expandedOneMore = expandOneLevel(graph, expanded);
  const collapsedOneLess = collapseOneLevel(graph, expanded);
  const onExpandLevel = () => {
    const toOpen = [...expandedOneMore].filter((id) => !expanded.has(id));
    let room = MAX_LOADED_ROWS - graph.loadedCount;
    const opening: string[] = [];
    for (const id of toOpen) {
      const cost = pages.levels.has(id) ? 0 : Math.min(TREE_PAGE, graph.cards.get(id)?.childCount ?? 0);
      if (cost > room) break;
      room -= cost;
      opening.push(id);
    }
    if (opening.length < toOpen.length) {
      notice(
        `The chart shows up to ${MAX_LOADED_ROWS.toLocaleString()} rows at once, so it opened ${opening.length.toLocaleString()} of the ${toOpen.length.toLocaleString()} rows on this level. Open the others one at a time, or filter.`,
        "info",
      );
    }
    if (opening.length > 0) setExpanded((prev) => new Set([...prev, ...opening]));
  };

  const top = pages.levels.get(TOP);
  const selectedName = focusId === null ? null : tree.items.has(focusId) ? shownId(tree.items.get(focusId)!) : focusId;
  // The chart's toolbar, on the filter bar's line (components/view-tools.tsx). It's there while the chart loads and
  // with nothing to chart too, first in the same element each time, so it's the same toolbar throughout: the bar
  // doesn't jump with each filter, Options stays open while a switch's change loads, and "Only planned items" is
  // what lets the rest in.
  const tools = (
    <ViewTools>
      <ViewCount>{top && `${visible.filter((id) => tree.items.has(id)).length.toLocaleString()} shown`}</ViewCount>
      <Button type="button" size="sm" variant="ghost" className="px-2" disabled={!top || top.total === 0} onClick={() => scrollToDay(today, "smooth")} title="Scroll the chart to today">
        <CalendarDays />
        Today
      </Button>
      <PlanSwitches spec={spec} onChange={onChange} />
      {/* At the line's end, as in every view: go to the selected item, with collapse and expand before it. */}
      <div className="flex items-center">
        <Button type="button" size="icon" variant="ghost" className="size-8" onClick={() => setExpanded(() => collapsedOneLess)} disabled={collapsedOneLess === expanded} aria-label="Collapse one level" title="Collapse one level">
          <FoldVertical />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" onClick={onExpandLevel} disabled={expandedOneMore === expanded} aria-label="Expand one level" title="Expand one level">
          <UnfoldVertical />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={goToSelected}
          disabled={focusId === null || !top || top.total === 0}
          aria-label="Go to the selected item"
          title={selectedName === null ? "Go to the selected item: select one first" : `Go to ${selectedName}`}
        >
          <LocateFixed />
        </Button>
      </div>
    </ViewTools>
  );
  if (!top) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {tools}
        {pages.error ? (
          <div className="m-auto max-w-md p-6">
            <RequestProblem error={pages.error} onRetry={() => void pages.load([{ parent: null }], [TOP])} />
          </div>
        ) : (
          <Skeleton className="flex-1" aria-label="Loading" />
        )}
      </div>
    );
  }
  if (top.total === 0) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {tools}
        <p className="m-auto max-w-md px-6 text-center text-sm text-muted-foreground">
          {spec.allItems
            ? "No work items match these filters. Clear them, or run a sync if this is a new setup."
            : "No planned items match these filters: nothing has a start or end date, or a sprint with dates. Turn off “Only planned items”, under Options, to see every item."}
        </p>
      </div>
    );
  }

  const ticks = headerTicks(scale, box.left - 200, box.left + chartWidth + 200);
  const rowsHeight = virtualizer.getTotalSize();
  const inSight = (start: number, end: number) => xOfDay(scale, end + 1) >= box.left - 200 && xOfDay(scale, start) <= box.left + chartWidth + 200;
  const todayX = xOfDay(scale, today) + scale.dayWidth / 2;
  // Weekends at "week", week lines at "month": the axis starts on a Monday, so the pattern repeats from x = 0.
  const grid: CSSProperties =
    scale.zoom === "week"
      ? { backgroundImage: `linear-gradient(to right, transparent ${5 * scale.dayWidth}px, color-mix(in oklab, var(--muted) 70%, transparent) ${5 * scale.dayWidth}px)`, backgroundSize: `${7 * scale.dayWidth}px 100%` }
      : scale.zoom === "month"
        ? { backgroundImage: "linear-gradient(to right, var(--border) 1px, transparent 1px)", backgroundSize: `${7 * scale.dayWidth}px 100%` }
        : {};

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {tools}
      {/* Under the bar's line, over the chart: what the critical path is, while its switch is on. */}
      {spec.criticalPath && (
        <div role="status" data-testid="critical-path" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {path.isError ? (
            <span className="text-destructive">Couldn't work out the critical path. Turn it off and on to try again.</span>
          ) : !critical ? (
            <span>Working out the critical path…</span>
          ) : (
            <>
              <span>{pathWords(critical)}</span>
              {hiddenOnPath > 0 && (
                <Button type="button" variant="outline" size="sm" className="h-7" disabled={showingPath} onClick={() => void showPath()}>
                  Show the path
                </Button>
              )}
              {critical.circles.length > 0 && (
                <span title={critical.circles.map((circle) => circle.join(", ")).join("\n")}>
                  Left out {critical.circles.length === 1 ? "a circle of blocking links" : `${critical.circles.length} circles of blocking links`}: {critical.circles[0]!.join(", ")}
                  {critical.circles.length > 1 ? "…" : ""}.
                </span>
              )}
              {critical.limited && <span>More items are linked than the path can take in: filter to see it whole.</span>}
            </>
          )}
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} role="grid" aria-label="Planning" aria-rowcount={visible.length} className="relative min-h-48 min-w-0 flex-1 overflow-auto rounded-xl border bg-card" data-zoom={scale.zoom}>
        <div className="relative" style={{ width: LEFT_WIDTH + scale.width, height: headerHeight + rowsHeight }}>
          {/* The arrows: one drawing the size of the chart on screen, moved along with the scroll. */}
          <div className="pointer-events-none sticky top-0 left-0 z-[15] h-0 w-0">
            <svg
              aria-hidden
              data-testid="plan-arrows"
              className="absolute overflow-visible"
              style={{ left: LEFT_WIDTH, top: headerHeight, width: chartWidth, height: Math.max(box.height - headerHeight, 0) }}
              viewBox={`${box.left} ${box.top} ${Math.max(chartWidth, 1)} ${Math.max(box.height - headerHeight, 1)}`}
              preserveAspectRatio="none"
            >
              <defs>
                {(["plain", "late", "draft", "critical"] as const).map((tone) => (
                  <marker key={tone} id={`plan-arrow-${tone}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                    <path d="M 0 0 L 8 4 L 0 8 z" className={ARROW_FILL[tone]} />
                  </marker>
                ))}
              </defs>
              {arrows.map((arrow) => (
                <path
                  key={arrow.key}
                  d={arrow.d}
                  data-arrow={arrow.key}
                  data-tone={arrow.tone}
                  fill="none"
                  strokeWidth={arrow.tone === "critical" ? 2 : 1.25}
                  className={cn(ARROW_STROKE[arrow.tone], pathActive && arrow.tone !== "critical" && "opacity-30")}
                  markerEnd={`url(#plan-arrow-${arrow.tone})`}
                />
              ))}
            </svg>
          </div>

          {/* The header: the axis, and a strip of sprints per project. */}
          <div className="sticky top-0 z-30 border-b bg-card" style={{ height: headerHeight }}>
            <div className="sticky left-0 z-40 flex h-full items-end border-r bg-card px-2 pb-1 text-xs text-muted-foreground" style={{ width: LEFT_WIDTH }}>
              <span className="flex-1">Work item</span>
              {strips.map((strip, index) => (
                <span key={strip.label} className="absolute right-2 truncate text-[11px]" style={{ top: HEADER_ROW * (2 + index) + 3, maxWidth: LEFT_WIDTH / 2 }}>
                  Sprints{strips.length > 1 || strip.label !== "Jira" ? ` · ${strip.label}` : ""}
                </span>
              ))}
            </div>
            <TickRow ticks={ticks.top} top={0} edge={box.left} />
            <TickRow ticks={ticks.bottom} top={HEADER_ROW} />
            {strips.map((strip, index) =>
              strip.bands
                .filter((band) => inSight(band.start, band.end))
                .map((band) => (
                  <div
                    key={band.id}
                    data-sprint={band.id}
                    title={`${band.name}: ${dayWords(dayOfBand(band.start))} to ${dayWords(dayOfBand(band.end))}${band.running ? " (running)" : ""}`}
                    className={cn("absolute overflow-hidden border-l px-1.5 text-[11px] leading-[21px] whitespace-nowrap", band.running ? "bg-primary/10 font-medium text-foreground" : "bg-muted/60 text-muted-foreground")}
                    style={{ left: LEFT_WIDTH + xOfDay(scale, band.start), width: xOfDay(scale, band.end + 1) - xOfDay(scale, band.start), top: HEADER_ROW * (2 + index), height: HEADER_ROW }}
                  >
                    {band.name}
                  </div>
                )),
            )}
          </div>

          {/* Behind the rows: the grid, the sprints' bands and today. */}
          <div aria-hidden className="pointer-events-none absolute" style={{ left: LEFT_WIDTH, top: headerHeight, width: scale.width, height: rowsHeight, ...grid }} />
          {strips.flatMap((strip) =>
            strip.bands
              .filter((band) => inSight(band.start, band.end))
              .map((band) => (
                <div
                  key={`band ${band.id}`}
                  aria-hidden
                  data-sprint-band={band.id}
                  className={cn("pointer-events-none absolute border-x border-dashed border-border", band.running && "bg-primary/[0.035]")}
                  style={{ left: LEFT_WIDTH + xOfDay(scale, band.start), width: xOfDay(scale, band.end + 1) - xOfDay(scale, band.start), top: headerHeight, height: rowsHeight }}
                />
              )),
          )}
          <div aria-hidden data-testid="plan-today" className="pointer-events-none absolute z-[12] w-px bg-primary/70" style={{ left: LEFT_WIDTH + todayX, top: headerHeight, height: rowsHeight }} />

          {virtualRows.map((row) => {
            const id = visible[row.index]!;
            const top = headerHeight + row.start;
            const card = graph.cards.get(id);
            const depth = tree.depth.get(id) ?? 0;
            if (!card) {
              const gap = graph.gaps.get(id);
              return gap ? <GapRow key={id} gap={gap} depth={depth} top={top} loading={pages.loading.has(id)} onlyPlanned={onlyPlanned} onLoad={loadMore} /> : null;
            }
            if (card.kind === "group") return <GroupRow key={id} card={card} top={top} expanded={expanded.has(id)} onToggle={toggle} />;
            return (
              <ItemRow
                key={id}
                card={card}
                depth={depth}
                top={top}
                expanded={expanded.has(id)}
                selected={id === focusId}
                filtered={pages.levels.get(TOP)?.filtered === true}
                scale={scale}
                today={today}
                critical={criticalOf(id, pathActive, onPath, critical)}
                drag={drag?.id === id ? drag : null}
                draggable={!draftOf(card.item) && planSpan(card.item)?.from === "own"}
                onToggle={toggle}
                onOpen={open}
                onDragStart={startDrag}
              />
            );
          })}
        </div>
      </div>
      {pages.error !== null && <p className="text-sm text-destructive">Some rows didn't load. Open them again to retry.</p>}
    </div>
  );
}

/** The loaded rows with one item's dates changed at once, before the api has the draft. */
function withDates(levels: Levels, id: string, dates: { startDate?: string; endDate?: string }): Levels {
  return new Map(
    [...levels].map(([key, level]) => [
      key,
      { ...level, segments: level.segments.map((segment) => ({ ...segment, cards: segment.cards.map((card) => (card.kind === "item" && card.item.id === id ? { ...card, item: { ...card.item, ...dates } } : card)) })) },
    ]),
  );
}

const ARROW_STROKE = { plain: "stroke-muted-foreground/70", late: "stroke-destructive", draft: "stroke-amber-500", critical: "stroke-primary" } as const;
const ARROW_FILL = { plain: "fill-muted-foreground/70", late: "fill-destructive", draft: "fill-amber-500", critical: "fill-primary" } as const;

const dayOfBand = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** One object per kind of row, so a row that isn't on the path doesn't render again when the path changes. */
const OFF_PATH: Record<DayCount, { active: RowCritical; idle: RowCritical }> = {
  calendar: { active: { active: true, onPath: false, room: undefined, days: "calendar" }, idle: { active: false, onPath: false, room: undefined, days: "calendar" } },
  working: { active: { active: true, onPath: false, room: undefined, days: "working" }, idle: { active: false, onPath: false, room: undefined, days: "working" } },
};
const roomCache = new WeakMap<CriticalPathResult, Map<string, RowCritical>>();

function criticalOf(id: string, active: boolean, onPath: ReadonlySet<string>, result: CriticalPathResult | undefined): RowCritical {
  if (!result) return OFF_PATH.calendar.idle;
  const room = result.rooms[id];
  if (room === undefined) return active ? OFF_PATH[result.days].active : OFF_PATH[result.days].idle;
  let cache = roomCache.get(result);
  if (!cache) roomCache.set(result, (cache = new Map()));
  let row = cache.get(id);
  if (!row) cache.set(id, (row = { active, onPath: onPath.has(id), room, days: result.days }));
  return row;
}
