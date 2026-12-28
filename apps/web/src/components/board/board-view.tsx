/**
 * The board (PLAN.md section 15, milestone 11). Column and lane mapping is in packages/core: one
 * board keeps its own columns, several share three. The api pages it a cell at a time
 * (use-board.ts), and only the lanes and cards on screen are in the page: each cell is a list
 * virtualized against the board's one scroll area. Without lanes a column loads more as its end
 * comes near; with lanes, a cell ends in "Show more".
 *
 * Stacks (stacks.ts, stack-card.tsx), unless "Stack under parents" is off: items on no board come
 * onto the board in the column of their status, and each column is a tree, a card under its
 * highest ancestor that passes the filters with the levels between. A
 * stack opens and closes with a click; those holding the selected item start open, and those a
 * card is dropped into open. An open stack ends in "Show 3 that don't match" when the filters hide
 * some of its children in that column: as on the graph, that makes them exceptions (PLAN.md M21).
 * A card on no board that's dragged to another column changes its state to that column's status.
 *
 * Dragging a card is my explicit action: a drop in another column moves it, a drop higher or
 * lower in its column reorders it among cards from the same tool (in a stack, among that stack's).
 * Either one is applied right away through POST /api/edits. The card moves at once and goes back
 * if the change fails; a toast says how it went, with the tool's reason. While dragging up or
 * down, the cell shows where the card will land; over another cell, that cell is ringed.
 *
 * The toolbar, on the filter bar's line where every view's own tools are (components/view-tools.tsx):
 * the one board's name, a link to it in its tool, with what its connection is called where its
 * tool has more than one (PLAN.md M40), or how many boards; Go to the selected item,
 * Lanes, To do · In progress · Done (for one board, in place of its own columns), and under
 * "Options" Stack under parents. Go
 * to asks the api where the item's card is
 * (POST /api/board/reveal) unless it's loaded already, loads its lane and its cell up to it in one
 * page each, opens the stacks above it, and scrolls it into the middle of the board.
 */
import type { Droppable } from "@dnd-kit/abstract";
import { DragDropProvider, DragOverlay, useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import {
  BOARD_CELL_LIMIT,
  BOARD_PAGE,
  compareItems,
  displayId,
  displayIdOf,
  GROUP_BY_LABELS,
  NO_BOARD,
  connectionTitleOf,
  LANE_CELL_PAGE,
  LANE_PAGE,
  LANE_PAGE_LIMIT,
  planMove,
  SOURCE_LABELS,
  unifiedConfigFor,
  type BoardCard,
  type BoardCardData,
  type BoardLaneData,
  type BoardPageRequest,
  type BoardParent,
  type GroupBy,
  type Meta,
  type NativeBoard,
  type UnifiedBoardConfig,
  type UnifiedColumn,
} from "@planner/core";
import { Link } from "@tanstack/react-router";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { ExternalLink } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { draftOf } from "@/components/draft-mark";
import { useExceptions } from "@/components/work-item-graph/use-exceptions";
import { RequestProblem } from "@/components/problem-notice";
import { GoToSelected, OptionSwitch, ViewOptions, ViewTools } from "@/components/view-tools";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { canWrite, NOT_WRITABLE, statesOf } from "@/lib/editing";
import { errorMessage, safeUrl } from "@/lib/format";
import { GOAL_PAGES, pageToReach } from "@/lib/go-to";
import { useMeta } from "@/lib/queries";
import { showsDrafts, type BoardSpec } from "@/lib/view-spec";
import { cn } from "@/lib/utils";
import { boardPlugins, boardSensors, cardCollision, cardData, CELL_PRIORITY, cellOf, SORTABLE_PLUGINS, type CardData, type CellData } from "./drag";
import type { StackControls } from "./card-parts";
import { StackCard } from "./stack-card";
import { aboveOf, isStack, rankNeighbors, shownOrder, stackCount, stackKey, stackOf, treeOf, type StackNode } from "./stacks";
import { cellKey, useBoard, type LoadedCell } from "./use-board";
import { ignoreClicksForAMoment, WorkCard } from "./work-card";

/** A card's height before it's measured, gap included. */
const CARD_ESTIMATE = 104;
/** Load the next page when the last card this close to the end is on screen. */
const LOAD_AHEAD = 6;

/** A faded card where a draft would put an item, or a draft item. It can't be dragged: it isn't in the tool yet. */
interface GhostCard {
  key: string;
  card: BoardCard;
  draftId: string;
}

/** A cell as drawn: the loaded cards, with drops waiting for the api and a drag's order on top. */
interface CellView {
  id: string;
  lane: string;
  column: string;
  ghosts: GhostCard[];
  cards: BoardCard[];
  total: number;
  next: string | null;
  capped: boolean;
  loaded: boolean;
  /** The parents its cards stack under, with how many cards each holds here. Empty without stacks. */
  parents: ReadonlyMap<string, BoardParent>;
}

/** Where "Go to the selected item" is taking the board: the card's cell, and how many lanes and cards come before it. */
interface Goal {
  itemId: string;
  lane: string;
  column: string;
  laneIndex: number;
  index: number;
}

/** The card to scroll to, once it's loaded: its cell, and a new `at` each time. */
interface ScrollGoal {
  itemId: string;
  lane: string;
  column: string;
  at: number;
}

/** The item a cell's row is the card of. */
const rowItemId = (row: CellRow): string | undefined => (row.kind === "card" ? row.card.item.id : row.kind === "stack" ? row.node.card?.item.id : row.kind === "ghost" ? row.ghost.card.item.id : undefined);

/** Where a drop has already put cards, until the api's fresh data replaces the guess. */
interface Pending {
  /** Cards moved to another cell. */
  moves: Map<string, { from: string; to: string; card: BoardCard }>;
  /** Cells reordered, to their new order of ids. */
  orders: Map<string, string[]>;
  /** The data it was made on: newer data ends it. */
  generation: number;
}

/** The drag in progress, as the board shows it: the card, where it came from, the cell it's over, and that cell's order while dragging within it. */
interface Drag {
  id: string;
  from: string;
  over?: string | undefined;
  order?: string[] | undefined;
}

const NO_GHOSTS: GhostCard[] = [];
const NO_PARENTS: ReadonlyMap<string, BoardParent> = new Map();

/** A drop moved a card out of a cell or into one: the counts of everything above it follow until fresh data comes. */
function recount(parents: ReadonlyMap<string, BoardParent>, card: BoardCard, by: 1 | -1, known: ReadonlyMap<string, BoardParent>): ReadonlyMap<string, BoardParent> {
  let next: Map<string, BoardParent> | undefined;
  const seen = new Set<string>();
  for (let id = card.item.parentId; id !== undefined && !seen.has(id); ) {
    seen.add(id);
    const found = parents.get(id) ?? (by > 0 ? known.get(id) : undefined);
    if (!found) break;
    next ??= new Map(parents);
    next.set(id, { ...found, count: Math.max(0, (parents.get(id)?.count ?? 0) + by), hidden: parents.get(id)?.hidden ?? 0 });
    id = found.item.parentId;
  }
  return next ?? parents;
}

/** Where an element sits in the scroll area's content, for a virtualizer that scrolls with the whole board. */
function useOffsetIn(element: RefObject<HTMLElement | null>, viewport: HTMLElement | null): number {
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const el = element.current;
    if (!el || !viewport) return;
    const measure = () => {
      const next = el.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
      setOffset((previous) => (Math.abs(previous - next) > 0.5 ? next : previous));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.firstElementChild ?? viewport);
    return () => observer.disconnect();
  });
  return offset;
}

export function BoardView({ spec, onChange }: { spec: BoardSpec; onChange: (spec: BoardSpec, options?: { replace?: boolean }) => void }) {
  const groupBy: GroupBy = spec.groupBy ?? "none";
  const statusColumns = spec.statusColumns === true;
  const stacks = spec.unstacked !== true;
  const request = useMemo(() => ({ query: { ...spec.query, includeDrafts: showsDrafts(spec.query) }, groupBy, statusColumns, stacks }), [spec.query, groupBy, statusColumns, stacks]);
  const data = useBoard(request);
  const { board } = data;
  const config = useMemo(() => unifiedConfigFor(board?.boards ?? [], { statusColumns }), [board?.boards, statusColumns]);
  // How many boards are in view, the last that's known, for the switch between one board's own columns and To do, In progress and Done.
  const boardCount = board?.boards.length;
  const [boardsInView, setBoardsInView] = useState<number>();
  useEffect(() => {
    if (boardCount !== undefined) setBoardsInView(boardCount);
  }, [boardCount]);
  const boardById = useMemo(() => new Map(config.boards.map((b) => [b.id, b])), [config]);
  const showLanes = groupBy !== "none";
  const { data: meta } = useMeta();
  const { submit, notice } = useChanges();

  const [pending, setPending] = useState<Pending>({ moves: new Map(), orders: new Map(), generation: data.generation });
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  // Fresh data from the api is the truth again: the guesses made on drop can go.
  const live = pending.generation === data.generation ? pending : undefined;

  const cardsOf = useCardCache(boardById);
  /** Everything a cell named above its cards, for a card dropped into a cell that hasn't named its parents yet. */
  const parentItems = useMemo(() => {
    const map = new Map<string, BoardParent>();
    for (const loaded of data.cells.values()) for (const parent of loaded.parents.values()) map.set(parent.item.id, parent);
    return map;
  }, [data.cells]);
  const cellView = useCallback(
    (lane: string, column: string): CellView => {
      const id = cellKey(lane, column);
      const loaded = data.cells.get(id);
      let cards = loaded ? cardsOf(loaded) : [];
      let total = loaded?.total ?? 0;
      let parents = loaded?.parents ?? NO_PARENTS;
      if (live) {
        for (const [itemId, move] of live.moves) {
          if (move.from === id && cards.some((card) => card.item.id === itemId)) {
            cards = cards.filter((card) => card.item.id !== itemId);
            total -= 1;
            parents = recount(parents, move.card, -1, parentItems);
          }
          if (move.to === id && !cards.some((card) => card.item.id === itemId)) {
            // In the tool's order, if that place is among the loaded cards.
            const at = cards.findIndex((card) => compareItems(move.card.item, card.item) < 0);
            if (at >= 0 || !loaded?.next) cards = at >= 0 ? [...cards.slice(0, at), move.card, ...cards.slice(at)] : [...cards, move.card];
            total += 1;
            if (stacks) parents = recount(parents, move.card, 1, parentItems);
          }
        }
      }
      const order = drag?.from === id && drag.order ? drag.order : live?.orders.get(id);
      if (order) {
        const at = (itemId: string) => {
          const index = order.indexOf(itemId);
          return index < 0 ? order.length : index;
        };
        cards = [...cards].sort((a, b) => at(a.item.id) - at(b.item.id));
      }
      // Each stack's cards together, so a drag's order is the order on screen.
      if (parents.size > 0) cards = shownOrder(treeOf(cards, parents).roots);
      const ghosts = loaded ? ghostsOf(loaded, boardById) : NO_GHOSTS;
      return { id, lane, column, ghosts, cards, total, next: loaded?.next ?? null, capped: loaded?.capped ?? false, loaded: loaded !== undefined, parents };
    },
    [data.cells, cardsOf, live, drag, boardById, parentItems, stacks],
  );

  // Stacks opened or closed by hand; otherwise one starts open when it holds the selected item.
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  const toggleStack = useCallback((key: string, open: boolean) => setOpened((current) => new Map(current).set(key, !open)), []);
  // "Show 3 that don't match": the parent's other cards, as exceptions. The board reads them again with the filters.
  const exceptions = useExceptions(spec, onChange);
  const showHidden = useCallback((parentId: string) => void exceptions.add({ kind: "children", id: parentId }), [exceptions]);

  /** Every loaded card by id, with its cell. */
  const cards = useMemo(() => {
    const map = new Map<string, BoardCard>();
    for (const loaded of data.cells.values()) for (const card of cardsOf(loaded)) map.set(card.item.id, card);
    return map;
  }, [data.cells, cardsOf]);

  // Go to the selected item: where its card is (loaded, or the api says), then load up to it, open the stacks above it and scroll there.
  const selected = spec.focus;
  const [goal, setGoal] = useState<Goal | null>(null);
  const [scrollGoal, setScrollGoal] = useState<ScrollGoal | null>(null);
  const asked = useRef(new Set<string>());
  useEffect(() => setGoal(null), [request]);
  const goToSelected = useCallback(async () => {
    if (!selected || !board) return;
    asked.current = new Set();
    for (const loaded of data.cells.values()) {
      if (loaded.cards.some((card) => card.item.id === selected) || loaded.ghosts.some((ghost) => ghost.item.id === selected)) {
        setGoal({ itemId: selected, lane: loaded.lane, column: loaded.column, laneIndex: 0, index: 0 });
        return;
      }
    }
    try {
      const found = await api.boardReveal({ ...request, boards: board.boards.map((b) => b.id), itemId: selected });
      if (found.found) setGoal({ itemId: selected, lane: found.lane, column: found.column, laneIndex: found.laneIndex, index: found.index });
      else notice(`${displayIdOf(selected)} isn't on this board. ${found.reason}`, "info");
    } catch (error) {
      notice(`Couldn't find where ${displayIdOf(selected)} is on the board: ${errorMessage(error)}`, "warning");
    }
  }, [selected, board, data.cells, request, notice]);
  useEffect(() => {
    if (!goal) return;
    const name = displayIdOf(goal.itemId);
    const stop = (message: string) => {
      notice(message, "info");
      setGoal(null);
    };
    // Each page once: an answer that changes nothing doesn't ask again, and too many means it's too far.
    const ask = (page: BoardPageRequest) => {
      const key = JSON.stringify(page);
      if (asked.current.has(key)) return;
      if (asked.current.size >= GOAL_PAGES) return stop(`Couldn't load the board as far as ${name}. Filter to bring it closer.`);
      asked.current.add(key);
      data.load([page]);
    };
    // Its lane first: lanes come a page at a time.
    if (!data.lanes.some((lane) => lane.key === goal.lane)) {
      if (!data.laneNext) return stop(`${name} isn't on the board any more: its lane is gone. Try again.`);
      return ask({ kind: "lanes", after: data.laneNext, size: pageToReach(goal.laneIndex, data.lanes.length, LANE_PAGE, LANE_PAGE_LIMIT) });
    }
    // Then its cell, as far as its card in one page.
    const loaded = data.cells.get(cellKey(goal.lane, goal.column));
    const here = loaded && (loaded.cards.some((card) => card.item.id === goal.itemId) || loaded.ghosts.some((ghost) => ghost.item.id === goal.itemId));
    if (!here) {
      const size = pageToReach(goal.index, loaded?.cards.length ?? 0, BOARD_PAGE, BOARD_CELL_LIMIT);
      if (!loaded) return ask({ kind: "cell", lane: goal.lane, column: goal.column, size });
      if (!loaded.next) return stop(`${name} isn't in its column any more. Try again.`);
      return ask({ kind: "cell", lane: goal.lane, column: goal.column, after: loaded.next, size });
    }
    // Loaded: the stacks above it open, even one closed by hand, and the board scrolls there.
    const cell = cellView(goal.lane, goal.column);
    const above = cell.parents.size > 0 ? aboveOf(treeOf(cell.cards, cell.parents), goal.itemId) : [];
    if (above.length > 0) {
      setOpened((current) => {
        const next = new Map(current);
        for (const id of above) next.set(stackKey(cell.id, id), true);
        return next;
      });
    }
    setScrollGoal({ itemId: goal.itemId, lane: goal.lane, column: goal.column, at: Date.now() });
    setGoal(null);
  }, [goal, data, cellView, notice]);
  const arrived = useCallback(() => setScrollGoal(null), []);

  const onDragStart = useCallback((event: { operation: { source: { id: string | number; data: unknown } | null } }) => {
    const source = event.operation.source;
    const info = source ? (source.data as CardData | undefined) : undefined;
    if (!source || info?.kind !== "card") return;
    setDrag({ id: String(source.id), from: info.cell });
  }, []);

  const onDragOver = useCallback(
    (event: { operation: { source: { id: string | number } | null; target: Droppable | null; activatorEvent: Event | null } }) => {
      const current = dragRef.current;
      if (!current) return;
      const { target } = event.operation;
      // The keyboard always moves onto a target; a moment without one (while the board scrolls to it) isn't a move away.
      if (!target && event.operation.activatorEvent instanceof KeyboardEvent) return;
      const over = cellOf(target);
      if (!over || over !== current.from || !target || cardData(target)?.kind !== "card") {
        if (current.over !== over || current.order) setDrag({ ...current, over, order: over === current.from ? current.order : undefined });
        return;
      }
      // Within its own cell: show where it lands.
      const targetId = String(target.id);
      if (targetId === current.id) {
        if (current.over !== over) setDrag({ ...current, over });
        return;
      }
      const view = cellView(data.cells.get(current.from)?.lane ?? "", data.cells.get(current.from)?.column ?? "");
      // A card moves up and down only among the cards of its own stack, or among the cards on their own.
      const dragged = cards.get(current.id);
      const overCard = cards.get(targetId);
      if (dragged && overCard && stackOf(dragged, view.parents) !== stackOf(overCard, view.parents)) return;
      const ids = current.order ?? view.cards.map((card) => card.item.id);
      const from = ids.indexOf(current.id);
      const to = ids.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return;
      const order = [...ids];
      order.splice(from, 1);
      order.splice(to, 0, current.id);
      setDrag({ ...current, over, order });
    },
    [cellView, data.cells, cards],
  );

  const onDragEnd = useCallback(
    async (event: { canceled: boolean; operation: { target: Droppable | null } }) => {
      const remembered = dragRef.current;
      setDrag(null);
      ignoreClicksForAMoment();
      // Where the drop landed, as dnd-kit has it, before what the last drag-over said.
      const landed = cellOf(event.operation.target);
      const state = remembered && landed ? { ...remembered, over: landed, order: landed === remembered.from ? remembered.order : undefined } : remembered;
      if (event.canceled || !state?.over) return;
      const card = cards.get(state.id);
      const target = data.cells.get(state.over) ?? parseCell(state.over);
      if (!card || !target) return;
      const tool = SOURCE_LABELS[card.item.source.system];
      const name = displayId(card.item);

      if (target.column !== card.columnId) {
        const to = cellKey(target.lane, target.column);
        const land = (moved: BoardCard) => {
          setPending((current) => {
            const base = current.generation === data.generation ? current : { moves: new Map(), orders: new Map(), generation: data.generation };
            return { ...base, moves: new Map(base.moves).set(card.item.id, { from: state.from, to, card: moved }) };
          });
          // The stacks it lands in open, so the card shows where it went.
          const above: string[] = [];
          for (let id = card.item.parentId; id !== undefined && parentItems.has(id) && !above.includes(id); id = parentItems.get(id)!.item.parentId) above.push(id);
          if (stacks && above.length > 0) setOpened((current) => new Map([...current, ...above.map((id) => [stackKey(to, id), true] as const)]));
        };

        // On no board, a column is a status: the card's state changes to that column's first.
        if (card.placement.boardId === NO_BOARD) {
          const column = config.columns.find((c) => c.id === target.column);
          if (!column || column.category === card.placement.column) return;
          const { project, type } = card.item.source;
          const next = statesOf(meta, card.item.source, type).find((s) => s.category === column.category);
          if (!next) return notice(`${name} is a ${type}, which has no state for ${column.title} in ${project}.`);
          if (!canWrite(meta, card.item)) return notice(NOT_WRITABLE(meta, card.item));
          land({ ...card, placement: { ...card.placement, column: column.category }, columnId: target.column, laneKey: target.lane });
          const outcome = await submit({ kind: "update", itemId: card.item.id, fields: { state: next.name } }, { baseRevision: card.item.source.revision });
          if (outcome.status !== "applied") forget(card.item.id);
          return;
        }

        const move = planMove(card, target.column, config);
        if (move.kind === "noop") return;
        if (move.kind === "blocked") return notice(move.reason);
        if (!canWrite(meta, card.item)) return notice(NOT_WRITABLE(meta, card.item));
        const { plan } = move;
        land({ ...card, placement: { ...card.placement, column: plan.toColumn }, columnId: target.column, laneKey: target.lane });
        // The toast says how it went; a card that didn't move goes back.
        const outcome = await submit({ kind: "move", itemId: card.item.id, boardId: plan.boardId, column: plan.toColumn }, { baseRevision: card.item.source.revision });
        if (outcome.status !== "applied") forget(card.item.id);
        return;
      }

      if (target.lane !== card.laneKey) {
        return notice("Lanes here group cards for viewing. Drag a card to another column to move it, or up and down to reorder it.", "info");
      }

      // Reordering within a column, against the nearest cards from the same tool and board, and in the same stack.
      const next = state.order;
      if (!next) return;
      const orderedOn = card.placement.boardId === NO_BOARD ? ORDERED_ON_A_BOARD[card.item.source.system] : null;
      if (orderedOn) return notice(`${name} is on no board, and ${orderedOn}. Drag it to another column to change its state.`);
      const { parents } = cellView(target.lane, target.column);
      const stack = stackOf(card, parents);
      const alike = (id: string) => {
        const other = cards.get(id);
        return other !== undefined && other.item.source.system === card.item.source.system && other.board.id === card.board.id && stackOf(other, parents) === stack;
      };
      const { afterId, beforeId } = rankNeighbors(next, card.item.id, alike);
      if (!afterId && !beforeId) {
        return notice(
          stack
            ? `Cards in a stack can only be ordered among that stack's cards from the same tool. ${name} has no other ${tool} card in this stack.`
            : `Cards can only be ordered among cards from the same tool. ${name} has no other ${tool} card in this column.`,
        );
      }
      if (!canWrite(meta, card.item)) return notice(NOT_WRITABLE(meta, card.item));
      setPending((current) => {
        const base = current.generation === data.generation ? current : { moves: new Map(), orders: new Map(), generation: data.generation };
        return { ...base, orders: new Map(base.orders).set(state.from, next) };
      });
      const outcome = await submit(
        { kind: "rank", itemId: card.item.id, ...(beforeId ? { beforeId } : {}), ...(afterId ? { afterId } : {}) },
        { baseRevision: card.item.source.revision },
      );
      if (outcome.status !== "applied") forget(card.item.id, state.from);
    },
    [cards, data.cells, data.generation, config, meta, notice, submit, stacks, parentItems, cellView],
  );

  const forget = (itemId: string, cell?: string) =>
    setPending((current) => {
      const moves = new Map(current.moves);
      moves.delete(itemId);
      const orders = new Map(current.orders);
      if (cell) orders.delete(cell);
      return { ...current, moves, orders };
    });

  const rootRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setViewport(rootRef.current?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]") ?? null), [board === undefined]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <ViewTools>
        {board && board.boards.length > 0 && (
          <p className="px-1 text-sm text-muted-foreground" title={board.boards.length === 1 ? undefined : "The columns are by status. Filter down to one board's items to see its own columns."}>
            {board.boards.length === 1 ? <BoardName board={board.boards[0]!} whose={boardConnectionTitle(meta, board.boards[0]!)} /> : `${board.boards.length} boards, by status`}
          </p>
        )}
        {/* Its name is inside it, as a filter chip's is: it takes less of the line. */}
        <Select
          value={groupBy}
          onValueChange={(value: string) => {
            const { groupBy: _groupBy, ...rest } = spec;
            onChange(value === "none" ? rest : { ...rest, groupBy: value as GroupBy });
          }}
        >
          <SelectTrigger size="sm" aria-label="Lanes" className="gap-1.5 px-2.5">
            <span className="text-muted-foreground">Lanes</span>
            <SelectValue>{groupBy === "none" ? "None" : GROUP_BY_LABELS[groupBy]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(GROUP_BY_LABELS) as GroupBy[]).map((key) => (
              <SelectItem key={key} value={key}>
                {GROUP_BY_LABELS[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Beside Lanes, where I asked for it on 2026-11-26. Only one board has columns of its own to swap for these three. */}
        {boardsInView === 1 && (
          <div className="flex items-center gap-2" title="Shows To do, In progress and Done instead of this board's own columns, by each column's states.">
            <Switch
              id="status-columns"
              size="sm"
              checked={statusColumns}
              onCheckedChange={(on) => {
                const { statusColumns: _statusColumns, ...rest } = spec;
                onChange(on ? { ...rest, statusColumns: true } : rest);
              }}
            />
            <Label htmlFor="status-columns" className="text-sm font-normal text-muted-foreground">
              To do · In progress · Done
            </Label>
          </div>
        )}
        <ViewOptions title="How the board shows its cards">
          <OptionSwitch
            id="board-stacks"
            label="Stack under parents"
            says="Each item sits under what it belongs to in its column, and items on no board come in by their status."
            checked={stacks}
            onChange={(on) => {
              const { unstacked: _unstacked, ...rest } = spec;
              onChange(on ? rest : { ...rest, unstacked: true });
            }}
          />
          {board && board.boards.length > 1 && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {board.boards.length} boards are in view, so the columns are To do, In progress and Done. Filter down to one board's items to see its own columns.
            </p>
          )}
        </ViewOptions>
        {/* At the line's end, as in every view. */}
        <GoToSelected selected={selected ? displayIdOf(selected) : null} disabled={!board || goal !== null} onClick={() => void goToSelected()} />
      </ViewTools>

      {board && board.unplaced > 0 && board.boards.length > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          {board.unplaced === 1 ? "1 item isn't" : `${board.unplaced.toLocaleString()} items aren't`} on any of these boards, so {board.unplaced === 1 ? "it doesn't" : "they don't"} show here. The list view shows everything.
        </p>
      )}
      {board && board.unmapped.count > 0 && (
        <p role="status" className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {board.unmapped.count === 1 ? "1 card is" : `${board.unmapped.count.toLocaleString()} cards are`} hidden because their column is no longer on the board:{" "}
          {board.unmapped.examples.map((example) => `${example.label} (${example.column})`).join(", ")}
          {board.unmapped.count > board.unmapped.examples.length ? ", …" : ""}. The next sync should sort this out.
        </p>
      )}

      {data.error && !board ? (
        <RequestProblem error={data.error} onRetry={() => void data.refetch()} />
      ) : !board ? (
        <Skeleton className="min-h-40 flex-1" aria-label="Loading" />
      ) : board.boards.length === 0 && Object.values(board.totals).every((n) => n === 0) && board.cells.every((cell) => cell.ghosts.length === 0) ? (
        <NoBoards unplaced={board.unplaced} />
      ) : (
        <DragDropProvider sensors={boardSensors} plugins={boardPlugins} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={(event) => void onDragEnd(event)}>
          <ScrollArea ref={rootRef} className="min-h-48 flex-1">
            <div className="pb-3" style={{ minWidth: `${config.columns.length * 16.75}rem` }}>
              <div className="grid gap-x-3 pb-2" style={{ gridTemplateColumns: `repeat(${config.columns.length}, minmax(16rem, 1fr))` }}>
                {config.columns.map((column) => (
                  <ColumnHeader key={column.id} column={column} total={board.totals[column.id] ?? 0} />
                ))}
              </div>
              {viewport && (
                <BoardLanes
                  viewport={viewport}
                  lanes={data.lanes}
                  laneNext={data.laneNext}
                  config={config}
                  showLanes={showLanes}
                  cellView={cellView}
                  drag={drag}
                  load={data.load}
                  opened={opened}
                  focus={spec.focus}
                  onToggle={toggleStack}
                  onShowHidden={showHidden}
                  scrollGoal={scrollGoal}
                  onArrived={arrived}
                />
              )}
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
          <DragOverlay dropAnimation={null}>{(source) => {
            const card = cards.get(String(source.id));
            return card ? <WorkCard card={card} overlay /> : null;
          }}</DragOverlay>
        </DragDropProvider>
      )}
    </div>
  );
}

/** What a board's connection is called, while its tool has more than one (PLAN.md M40): two sites can each have a board of one name. */
const boardConnectionTitle = (meta: Meta | undefined, board: Pick<NativeBoard, "id" | "system">): string | undefined =>
  connectionTitleOf(meta?.connections ?? [], { id: board.id, source: { system: board.system } });

/** The one board in view, by name, and by its connection's where its tool has several: a link to it in its tool once the sync knows where that is. */
function BoardName({ board, whose }: { board: NativeBoard; whose: string | undefined }) {
  const href = board.url ? safeUrl(board.url) : null;
  const of = whose === undefined ? null : <span className="ml-1.5">· {whose}</span>;
  if (!href)
    return (
      <>
        {board.name}
        {of}
      </>
    );
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline" title={`Open ${board.name} in ${SOURCE_LABELS[board.system]}`}>
        {board.name}
        <ExternalLink aria-hidden className="size-3" />
      </a>
      {of}
    </>
  );
}

/** "cell::lane::column" back to its parts, for a drop on a cell nothing has loaded yet. */
function parseCell(id: string): { lane: string; column: string } | undefined {
  const match = /^cell::(.*)::([^:]*)$/s.exec(id);
  return match ? { lane: match[1]!, column: match[2]! } : undefined;
}

/** Where a card on no board is, as a board: its columns are the status categories. */
const NO_BOARDS = {
  jira: { id: NO_BOARD, system: "jira", name: "no board", columns: [] },
  "azure-devops": { id: NO_BOARD, system: "azure-devops", name: "no board", columns: [] },
  github: { id: NO_BOARD, system: "github", name: "no board", columns: [] },
} as const satisfies Record<NativeBoard["system"], NativeBoard>;
const noBoard = (system: NativeBoard["system"]): NativeBoard => NO_BOARDS[system];

/** Why a card on no board can't be put in order there, for a tool that keeps the order with a board. Null: it orders items without one. */
const ORDERED_ON_A_BOARD: Record<NativeBoard["system"], string | null> = {
  jira: null,
  "azure-devops": "Azure DevOps orders work items on a team's board",
  github: null,
};

/** The api's cards as the board's, the same objects for the same cards, so memoized cards skip rendering. */
function useCardCache(boardById: Map<string, NativeBoard>) {
  const cache = useRef(new WeakMap<BoardCardData, BoardCard>());
  const lists = useRef(new WeakMap<LoadedCell, BoardCard[]>());
  useEffect(() => {
    cache.current = new WeakMap();
    lists.current = new WeakMap();
  }, [boardById]);
  return useCallback(
    (loaded: LoadedCell): BoardCard[] => {
      const known = lists.current.get(loaded);
      if (known) return known;
      const list = loaded.cards.flatMap((data) => {
        let card = cache.current.get(data);
        if (!card) {
          const board = data.placement.boardId === NO_BOARD ? noBoard(data.item.source.system) : boardById.get(data.placement.boardId);
          if (!board) return [];
          card = { item: data.item, placement: data.placement, board, columnId: loaded.column, laneKey: loaded.lane };
          cache.current.set(data, card);
        }
        return [card];
      });
      lists.current.set(loaded, list);
      return list;
    },
    [boardById],
  );
}

const ghostCache = new WeakMap<LoadedCell, GhostCard[]>();
function ghostsOf(loaded: LoadedCell, boardById: Map<string, NativeBoard>): GhostCard[] {
  if (loaded.ghosts.length === 0) return NO_GHOSTS;
  const known = ghostCache.get(loaded);
  if (known) return known;
  const ghosts = loaded.ghosts.flatMap((ghost, index) => {
    const board = ghost.placement.boardId === NO_BOARD ? noBoard(ghost.item.source.system) : boardById.get(ghost.placement.boardId);
    // A synthetic key keeps a ghost apart from the item's real card.
    return board ? [{ key: `ghost:${index}:${ghost.item.id}`, draftId: ghost.draftId, card: { item: ghost.item, placement: ghost.placement, board, columnId: loaded.column, laneKey: loaded.lane } }] : [];
  });
  ghostCache.set(loaded, ghosts);
  return ghosts;
}

interface LanesProps {
  viewport: HTMLElement;
  lanes: BoardLaneData[];
  laneNext: string | null;
  config: UnifiedBoardConfig;
  showLanes: boolean;
  cellView: (lane: string, column: string) => CellView;
  drag: Drag | null;
  load: ReturnType<typeof useBoard>["load"];
  opened: ReadonlyMap<string, boolean>;
  focus: string | undefined;
  onToggle: (key: string, open: boolean) => void;
  onShowHidden: (parentId: string) => void;
  /** The card Go to the selected item scrolls to, its lane and cell loaded. */
  scrollGoal: ScrollGoal | null;
  onArrived: () => void;
}

/** The lanes, virtualized: only those on screen are in the page. Without lanes, one lane holds every card. */
function BoardLanes({ viewport, lanes, laneNext, config, showLanes, cellView, drag, load, opened, focus, onToggle, onShowHidden, scrollGoal, onArrived }: LanesProps) {
  const titles = useMemo(() => new Map(config.columns.map((column) => [column.id, column.title])), [config.columns]);
  const listRef = useRef<HTMLDivElement>(null);
  const margin = useOffsetIn(listRef, viewport);
  const count = lanes.length + (laneNext ? 1 : 0);
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => viewport,
    estimateSize: (index) => {
      const lane = lanes[index];
      if (!lane) return 40;
      const tallest = Math.max(1, ...Object.values(lane.counts).map((n) => Math.min(n, showLanes ? LANE_CELL_PAGE : n)));
      return (showLanes ? 40 : 0) + Math.min(tallest, 40) * CARD_ESTIMATE + 24;
    },
    getItemKey: (index) => lanes[index]?.key ?? "more",
    scrollMargin: margin,
    // A virtualizer writes this to the scroll area when it attaches: where the board already is, not the top.
    initialOffset: () => viewport.scrollTop,
    overscan: 2,
  });
  const items = virtualizer.getVirtualItems();

  // Going to a card: its lane comes into the page, and then its cell takes it from there.
  const goalLane = scrollGoal ? lanes.findIndex((lane) => lane.key === scrollGoal.lane) : -1;
  const goalLaneShown = items.some((item) => item.index === goalLane);
  useEffect(() => {
    if (!scrollGoal) return;
    if (goalLane < 0) onArrived();
    else if (!goalLaneShown) virtualizer.scrollToIndex(goalLane, { align: "start" });
  }, [scrollGoal, goalLane, goalLaneShown, virtualizer, onArrived]);

  // Lanes come on screen: load their cells, and the next lanes when the last is near.
  useEffect(() => {
    const pages = items.flatMap((item): BoardPageRequest[] => {
      const lane = lanes[item.index];
      if (!lane) return laneNext ? [{ kind: "lanes", after: laneNext }] : [];
      return config.columns.filter((column) => !cellView(lane.key, column.id).loaded).map((column) => ({ kind: "cell", lane: lane.key, column: column.id }));
    });
    if (pages.length > 0) load(pages);
  }, [items, lanes, laneNext, config.columns, cellView, load]);

  const before = (items[0]?.start ?? margin) - margin;
  const after = virtualizer.getTotalSize() - ((items.at(-1)?.end ?? margin) - margin);
  return (
    <div ref={listRef} style={{ paddingTop: before, paddingBottom: Math.max(0, after) }}>
      {items.map((item) => {
        const lane = lanes[item.index];
        return (
          <div key={item.key} ref={virtualizer.measureElement} data-index={item.index}>
            {lane ? (
              <Fragment>
                {showLanes && <LaneHeader lane={lane} />}
                <div className="grid gap-x-3" style={{ gridTemplateColumns: `repeat(${config.columns.length}, minmax(16rem, 1fr))` }}>
                  {config.columns.map((column) => {
                    const cell = cellView(lane.key, column.id);
                    return (
                      <BoardCellView
                        key={column.id}
                        cell={cell}
                        label={`${column.title}, ${lane.label}`}
                        viewport={viewport}
                        infinite={!showLanes}
                        ringed={drag !== null && drag.over === cell.id && drag.from !== cell.id}
                        dragging={drag?.from === cell.id ? drag.id : undefined}
                        load={load}
                        opened={opened}
                        focus={focus}
                        onToggle={onToggle}
                        onShowHidden={onShowHidden}
                        titles={titles}
                        goal={scrollGoal && scrollGoal.lane === lane.key && scrollGoal.column === column.id ? scrollGoal : undefined}
                        onArrived={onArrived}
                      />
                    );
                  })}
                </div>
              </Fragment>
            ) : (
              <p className="px-1 py-3 text-sm text-muted-foreground">Loading more lanes…</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface CellProps {
  cell: CellView;
  label: string;
  viewport: HTMLElement;
  /** Load more as the end comes near (without lanes), or show "Show more" (with lanes). */
  infinite: boolean;
  ringed: boolean;
  /** The card being dragged from this cell, kept in the page while it's dragged. */
  dragging: string | undefined;
  load: ReturnType<typeof useBoard>["load"];
  /** Stacks opened or closed by hand, by stackKey. */
  opened: ReadonlyMap<string, boolean>;
  /** The selected item: a stack that holds it starts open. */
  focus: string | undefined;
  onToggle: (key: string, open: boolean) => void;
  /** Shows a parent's cards the filters hide, as exceptions. */
  onShowHidden: (parentId: string) => void;
  /** Each column's title, for where an item's own card is. */
  titles: ReadonlyMap<string, string>;
  /** Go to the selected item, when its card is in this cell. */
  goal: ScrollGoal | undefined;
  onArrived: () => void;
}

/** Where a row sits in its cell's tree: how deep, whether the lines of the levels above it go on below it, and whether it's the last under its own. */
interface Indent {
  depth: number;
  /** For each level above it (1 to depth - 1): the line at that level goes on past it. */
  through: boolean[];
  last: boolean;
}

/** One row of a cell, as the virtualizer lays them out. */
type CellRow = (
  | { kind: "ghost"; key: string; ghost: GhostCard }
  /** A stack's top: `index` when it's a card in the cell, which drags like any. */
  | { kind: "stack"; key: string; node: StackNode; stack: Omit<StackControls, "onToggle">; index: number | undefined }
  /** `index`: its place among the cell's cards, for the keyboard. */
  | { kind: "card"; key: string; card: BoardCard; index: number }
  /** An open stack whose cards aren't all loaded yet. */
  | { kind: "loading"; key: string; missing: number }
  /** An open stack's children in this cell that the filters hide. */
  | { kind: "hidden"; key: string; parentId: string; count: number }
) &
  Indent;

const draftedBelow = (node: StackNode): number => node.children.reduce((sum, child) => sum + (child.card && draftOf(child.card.item) ? 1 : 0) + draftedBelow(child), 0);

function rowsOf(cell: CellView, opened: ReadonlyMap<string, boolean>, focus: string | undefined): CellRow[] {
  const flat = { depth: 0, through: [], last: false };
  const rows: CellRow[] = cell.ghosts.map((ghost) => ({ kind: "ghost", key: ghost.key, ghost, ...flat }));
  const tree = treeOf(cell.cards, cell.parents);
  // The stacks above the selected item start open.
  const aboveFocus = new Set(focus ? aboveOf(tree, focus) : []);
  let index = 0;
  const visit = (node: StackNode, depth: number) => {
    const at = { depth, through: [], last: false };
    if (!isStack(node)) {
      if (node.card) rows.push({ kind: "card", key: node.id, card: node.card, index: index++, ...at });
      return;
    }
    const open = opened.get(stackKey(cell.id, node.id)) ?? aboveFocus.has(node.id);
    const count = stackCount(node);
    const hidden = node.parent?.hidden ?? 0;
    rows.push({ kind: "stack", key: node.card ? node.id : `stack:${node.id}`, node, stack: { count, hidden, drafted: draftedBelow(node), open }, index: node.card ? index++ : undefined, ...at });
    if (!open) {
      index += node.loaded;
      return;
    }
    for (const child of node.children) visit(child, depth + 1);
    const missing = count - node.loaded;
    if (missing > 0) rows.push({ kind: "loading", key: `loading:${node.id}`, missing, depth: depth + 1, through: [], last: false });
    if (hidden > 0) rows.push({ kind: "hidden", key: `hidden:${node.id}`, parentId: node.id, count: hidden, depth: depth + 1, through: [], last: false });
  };
  for (const root of tree.roots) visit(root, 0);

  // The tree's lines, from the bottom up: a level's line goes on while a row at that level is still to come.
  const later: boolean[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.depth > 0) {
      row.last = !later[row.depth];
      row.through = Array.from({ length: row.depth }, (_, level) => level > 0 && Boolean(later[level]));
    }
    later[row.depth] = true;
    later.length = row.depth + 1;
  }
  return rows;
}

/** Where an item that's only a pointer in this cell has its own card. */
const whereOf = (parent: BoardParent, cell: CellView, titles: ReadonlyMap<string, string>): string =>
  !parent.matches ? "not in your filters" : parent.column === undefined ? "" : parent.column === cell.column ? "card in another lane" : `card in ${titles.get(parent.column) ?? parent.column}`;

/** Each level of a cell's tree is this much further in, with its line 6 pixels into the step. */
const STEP = 16;

/** The tree's lines in front of a row: the levels above that go on past it, and its own corner. */
function Guides({ indent }: { indent: Indent }) {
  if (indent.depth === 0) return null;
  const line = "pointer-events-none absolute w-px bg-foreground/25";
  const own = (indent.depth - 1) * STEP + 6;
  return (
    <>
      {indent.through.map((on, level) => (on ? <span key={level} aria-hidden className={cn(line, "-top-2 bottom-0")} style={{ left: (level - 1) * STEP + 6 }} /> : null))}
      <span aria-hidden className={cn(line, "-top-2", indent.last ? "h-[calc(50%+0.5rem)]" : "bottom-0")} style={{ left: own }} />
      <span aria-hidden className="pointer-events-none absolute top-1/2 h-px w-2.5 bg-foreground/25" style={{ left: own }} />
    </>
  );
}

const indentStyle = (indent: Indent) => (indent.depth > 0 ? { paddingLeft: indent.depth * STEP } : undefined);

/** A cell: its ghosts, then its cards and stacks, virtualized against the board's scroll area. */
const BoardCellView = memo(function BoardCellView({ cell, label, viewport, infinite, ringed, dragging, load, opened, focus, onToggle, onShowHidden, titles, goal, onArrived }: CellProps) {
  const { ref: dropRef } = useDroppable({ id: cell.id, type: "cell", accept: "card", collisionPriority: CELL_PRIORITY, data: { kind: "cell", name: label } satisfies CellData });
  const listRef = useRef<HTMLDivElement>(null);
  const margin = useOffsetIn(listRef, viewport);
  const rows = useMemo(() => rowsOf(cell, opened, focus), [cell, opened, focus]);
  const count = rows.length;
  const draggingIndex = dragging ? rows.findIndex((row) => (row.kind === "card" ? row.card.item.id : row.kind === "stack" ? row.node.card?.item.id : undefined) === dragging) : -1;
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => viewport,
    estimateSize: (index) => (rows[index]?.kind === "loading" || rows[index]?.kind === "hidden" ? 32 : CARD_ESTIMATE - 8),
    gap: 8,
    scrollMargin: margin,
    // Each cell attaches to the board's one scroll area as its lane comes on screen; the default (0) would send the board back to the top.
    initialOffset: () => viewport.scrollTop,
    overscan: 6,
    getItemKey: (index) => rows[index]!.key,
    // The dragged card stays in the page, even scrolled away: its drag needs it.
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      return draggingIndex >= 0 && !indexes.includes(draggingIndex) ? [...indexes, draggingIndex].sort((a, b) => a - b) : indexes;
    },
  });
  const items = virtualizer.getVirtualItems();
  const lastShown = items.at(-1)?.index ?? -1;

  // Going to a card here: its row comes into the page, then the card into the middle of the board, a frame at a time while sizes settle.
  useEffect(() => {
    if (!goal) return;
    const index = rows.findIndex((row) => rowItemId(row) === goal.itemId);
    if (index < 0) return onArrived();
    const selector = `[data-card="${CSS.escape(goal.itemId)}"], [data-ghost="${CSS.escape(goal.itemId)}"]`;
    let frame = 0;
    let tries = 0;
    const step = () => {
      const card = viewport.querySelector<HTMLElement>(selector);
      if (card) {
        card.scrollIntoView({ block: "center", inline: "nearest" });
        onArrived();
      } else if (tries++ > 30) {
        onArrived();
      } else {
        virtualizer.scrollToIndex(index, { align: "center" });
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // Once per goal: the rows it found are the ones on screen then.
  }, [goal]);
  const next = cell.next;
  // An open stack whose cards aren't all here loads the cell's next pages until they are.
  const waiting = rows.some((row) => row.kind === "loading");
  useEffect(() => {
    if (next && ((infinite && lastShown >= count - LOAD_AHEAD) || waiting)) load([{ kind: "cell", lane: cell.lane, column: cell.column, after: next }]);
  }, [infinite, next, lastShown, count, waiting, load, cell.lane, cell.column]);

  const before = items.length > 0 ? items[0]!.start - margin : 0;
  const after = items.length > 0 ? virtualizer.getTotalSize() - (items.at(-1)!.end - margin) : 0;
  return (
    <div
      ref={dropRef}
      role="list"
      aria-label={label}
      data-cell={cell.id}
      className={cn("mb-2 flex min-h-24 flex-col rounded-lg bg-muted/50 p-2 transition-colors", ringed && "bg-muted ring-2 ring-ring/40")}
    >
      <div ref={listRef} className="flex flex-col gap-2" style={{ paddingTop: before, paddingBottom: Math.max(0, after) }}>
        {items.map((item) => {
          const row = rows[item.index]!;
          switch (row.kind) {
            case "ghost":
              return (
                <div key={item.key} ref={virtualizer.measureElement} data-index={item.index}>
                  <WorkCard card={row.ghost.card} ghost={row.ghost.draftId} />
                </div>
              );
            case "stack": {
              const stack: StackControls = { ...row.stack, onToggle: () => onToggle(stackKey(cell.id, row.node.id), row.stack.open) };
              // A card in the cell heads its own stack and drags like any card; anything else above the cell's cards is only a heading here.
              if (row.node.card && row.index !== undefined) {
                return <SortableCard key={item.key} card={row.node.card} index={row.index} cell={cell.id} measure={virtualizer.measureElement} dataIndex={item.index} indent={row} stack={stack} />;
              }
              return row.node.parent ? (
                <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} className="relative" style={indentStyle(row)}>
                  <Guides indent={row} />
                  <StackCard parent={row.node.parent} stack={stack} where={whereOf(row.node.parent, cell, titles)} />
                </div>
              ) : null;
            }
            case "loading":
              return (
                <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} className="relative py-1 text-xs text-muted-foreground" style={indentStyle(row)}>
                  <Guides indent={row} />
                  {next ? `Loading ${row.missing.toLocaleString()} more…` : `${row.missing.toLocaleString()} more aren't loaded. Filter to see them.`}
                </div>
              );
            case "hidden":
              return (
                <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} className="relative" style={indentStyle(row)}>
                  <Guides indent={row} />
                  <Button variant="outline" size="sm" className="w-full border-dashed text-muted-foreground" onClick={() => onShowHidden(row.parentId)}>
                    Show {row.count.toLocaleString()} that {row.count === 1 ? "doesn't" : "don't"} match
                  </Button>
                </div>
              );
            case "card":
              return <SortableCard key={item.key} card={row.card} index={row.index} cell={cell.id} measure={virtualizer.measureElement} dataIndex={item.index} indent={row} />;
          }
        })}
      </div>
      {!cell.loaded && count === 0 && <Skeleton className="h-16 w-full" aria-hidden />}
      {!infinite && next && (
        <Button variant="ghost" size="sm" className="mt-2 w-full text-muted-foreground" onClick={() => load([{ kind: "cell", lane: cell.lane, column: cell.column, after: next }])}>
          Show more
          <span className="tabular-nums">({(cell.total - cell.cards.length).toLocaleString()})</span>
        </Button>
      )}
      {cell.capped && <p className="mt-2 px-1 text-xs text-muted-foreground">Showing the first {cell.cards.length.toLocaleString()} cards. Filter to see the rest.</p>}
    </div>
  );
});

const SortableCard = memo(function SortableCard({
  card,
  index,
  cell,
  measure,
  dataIndex,
  indent,
  stack,
}: {
  card: BoardCard;
  index: number;
  cell: string;
  measure: (element: Element | null) => void;
  dataIndex: number;
  indent: Indent;
  /** It heads a stack of the cards below it in the cell. */
  stack?: StackControls | undefined;
}) {
  const { ref, handleRef, isDragSource } = useSortable({
    id: card.item.id,
    index,
    group: cell,
    type: "card",
    accept: "card",
    plugins: SORTABLE_PLUGINS,
    collisionDetector: cardCollision,
    transition: null,
    data: { kind: "card", cell, name: displayId(card.item) } satisfies CardData,
  });
  const setRef = useCallback(
    (element: Element | null) => {
      ref(element);
      measure(element);
    },
    [ref, measure],
  );
  return (
    <div ref={setRef} data-index={dataIndex} className={cn("relative touch-manipulation", isDragSource && "opacity-40")} style={indentStyle(indent)}>
      <Guides indent={indent} />
      <WorkCard card={card} handleRef={handleRef} stack={stack} />
    </div>
  );
});

function NoBoards({ unplaced }: { unplaced: number }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-2 p-8 text-sm text-muted-foreground">
      {unplaced === 0 ? (
        <p>No work items match these filters. Clear them, or run a sync if this is a new setup.</p>
      ) : (
        <>
          <p>
            {unplaced === 1 ? "This item isn't" : `These ${unplaced.toLocaleString()} items aren't`} on a board. The list view shows {unplaced === 1 ? "it" : "them"}.
          </p>
          <p>
            A board is read once it's switched on.{" "}
            <Link to="/settings" search={{ section: "mapping" }} className="underline underline-offset-2">
              Settings, under Mapping
            </Link>{" "}
            lists the boards there are in Jira and Azure DevOps. A GitHub Project's board is read with the Project.
          </p>
        </>
      )}
    </div>
  );
}

function ColumnHeader({ column, total }: { column: UnifiedColumn; total: number }) {
  return (
    <div className="flex items-center gap-2 px-1">
      <h3 className="text-sm font-medium">{column.title}</h3>
      <Badge variant="secondary" className="tabular-nums">
        {total.toLocaleString()}
      </Badge>
    </div>
  );
}

function LaneHeader({ lane }: { lane: BoardLaneData }) {
  return (
    <div className="pt-3 pb-2">
      <div className="sticky left-0 flex w-fit flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
        <span className="font-medium">{lane.label}</span>
        <span className="text-muted-foreground tabular-nums">{lane.count.toLocaleString()}</span>
      </div>
    </div>
  );
}
