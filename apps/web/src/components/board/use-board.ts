/**
 * The board's data, a page at a time (PLAN.md milestone 11). The first look comes through
 * TanStack Query, so a sync or a change refreshes it like every view. Cells and lanes beyond it
 * load as the board scrolls, batched into one request per frame. When the first look is read
 * again, every page loaded since is read again too, from where each one started: a page's start
 * is a place in the cards' order, so it still holds after cards moved. With stacks, each page names
 * its cards' parents with the cell's count under each; a cell keeps the latest of each.
 */
import {
  BOARD_PAGE,
  BOARD_PAGES_PER_REQUEST,
  LANE_PAGE,
  type Board,
  type BoardCell,
  type BoardLanePage,
  type BoardPageRequest,
  type BoardParent,
  type BoardRequest,
} from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { usePageQueue } from "@/lib/page-queue";
import { queryKeys } from "@/lib/queries";

export const cellKey = (lane: string, column: string) => `${lane}\u0000${column}`;

/** Pages loaded after the first look, for one view. */
interface Extra {
  view: string;
  /** Each cell's pages after what the first look had, in order. */
  cells: Map<string, BoardCell[]>;
  /** Pages of lanes after the first. */
  lanes: BoardLanePage[];
  /** How many times the whole board was read again: optimistic moves end then. */
  generation: number;
}

/** A cell as loaded: every page put together. */
export interface LoadedCell {
  lane: string;
  column: string;
  ghosts: BoardCell["ghosts"];
  cards: BoardCell["cards"];
  total: number;
  next: string | null;
  capped: boolean;
  /** The parents its pages named, by id, for its stacks. */
  parents: ReadonlyMap<string, BoardParent>;
}

const NO_PARENTS: ReadonlyMap<string, BoardParent> = new Map();

const withParents = (known: ReadonlyMap<string, BoardParent>, cell: BoardCell): ReadonlyMap<string, BoardParent> =>
  cell.parents.length === 0 ? known : new Map([...known, ...cell.parents.map((parent) => [parent.item.id, parent] as const)]);

const emptyExtra = (view: string, generation = 0): Extra => ({ view, cells: new Map(), lanes: [], generation });

function splitPages(pages: BoardPageRequest[]): BoardPageRequest[][] {
  const batches: BoardPageRequest[][] = [];
  for (let i = 0; i < pages.length; i += BOARD_PAGES_PER_REQUEST) batches.push(pages.slice(i, i + BOARD_PAGES_PER_REQUEST));
  return batches;
}

export function useBoard(request: BoardRequest) {
  const view = JSON.stringify(request);
  const first = useQuery({
    queryKey: [...queryKeys.views, "board", request],
    queryFn: () => api.board(request),
    placeholderData: keepPreviousData,
  });
  const board: Board | undefined = first.data;
  const [extra, setExtra] = useState<Extra>(() => emptyExtra(view));
  const latest = useRef({ view, board, extra });
  latest.current = { view, board, extra };

  // A different view starts over.
  if (extra.view !== view) setExtra(emptyExtra(view, extra.generation + 1));

  const send = useCallback(async (pages: BoardPageRequest[], forView: string, forBoard: Board) => {
    const results = await Promise.all(splitPages(pages).map((batch) => api.boardPages({ ...request, boards: forBoard.boards.map((b) => b.id), pages: batch })));
    return { cells: results.flatMap((result) => result.cells), lanes: results.flatMap((result) => result.lanes), forView };
    // The request is the view: `forView` is checked against the latest before anything is kept.
  }, [view]);

  /** Asks for pages; they go out together at the next frame, and a cell scrolled past twice loads once. */
  const load = usePageQueue<BoardPageRequest>(
    useCallback(
      (pages, done) => {
        const { board: current, view: currentView } = latest.current;
        if (!current) return;
        void send(pages, currentView, current).then(
            ({ cells, lanes, forView }) => {
              done();
              setExtra((state) => {
                if (state.view !== forView) return state;
                const next = new Map(state.cells);
                for (const cell of cells) {
                  const key = cellKey(cell.lane, cell.column);
                  const pagesOfCell = next.get(key) ?? [];
                  // A page joins only where it continues what's loaded: a late answer after a reload is dropped.
                  const firstLook = latest.current.board?.cells.find((c) => c.lane === cell.lane && c.column === cell.column);
                  const loaded = [...(firstLook ? [firstLook] : []), ...pagesOfCell];
                  const continues = cell.start === null ? loaded.length === 0 : loaded.at(-1)?.next === cell.start;
                  if (continues) next.set(key, [...pagesOfCell, cell]);
                }
                const lanePages = [...state.lanes];
                for (const page of lanes) if (!lanePages.some((p) => p.offset === page.offset)) lanePages.push(page);
                lanePages.sort((a, b) => a.offset - b.offset);
                return { ...state, cells: next, lanes: lanePages };
              });
            },
            done,
          );
      },
      [send],
    ),
  );

  // After a refresh of the first look, read every page loaded since again, from where each started.
  const seenBoard = useRef<Board | undefined>(undefined);
  useEffect(() => {
    if (!board || board === seenBoard.current) return;
    const before = seenBoard.current;
    seenBoard.current = board;
    const state = latest.current.extra;
    if (!before || state.view !== view) return;
    // A page longer than usual (going to the selected item read up to it) is read as long again.
    const pages: BoardPageRequest[] = [
      ...[...state.cells.values()].flatMap((cellPages) =>
        cellPages.map((page): BoardPageRequest => ({
          kind: "cell",
          lane: page.lane,
          column: page.column,
          ...(page.start ? { after: page.start } : {}),
          ...(page.cards.length > BOARD_PAGE ? { size: page.cards.length } : {}),
        })),
      ),
      // Lane pages start after the page before them: the first look's, then each loaded one.
      ...state.lanes.flatMap((page, index): BoardPageRequest[] => {
        const after = index === 0 ? board.lanes.next : state.lanes[index - 1]?.next;
        return after ? [{ kind: "lanes", after, ...(page.lanes.length > LANE_PAGE ? { size: page.lanes.length } : {}) }] : [];
      }),
    ];
    if (pages.length === 0) {
      setExtra((current) => ({ ...current, generation: current.generation + 1 }));
      return;
    }
    void send(pages, view, board).then(
      ({ cells, lanes, forView }) =>
        setExtra((current) => {
          if (current.view !== forView) return current;
          const next = new Map<string, BoardCell[]>();
          for (const cell of cells) {
            const key = cellKey(cell.lane, cell.column);
            next.set(key, [...(next.get(key) ?? []), cell]);
          }
          return { view: forView, cells: next, lanes, generation: current.generation + 1 };
        }),
      () => setExtra((current) => ({ ...emptyExtra(current.view, current.generation + 1) })),
    );
  }, [board, view, send]);

  const lanes = useMemo(() => (board ? [...board.lanes.lanes, ...extra.lanes.flatMap((page) => page.lanes)] : []), [board, extra.lanes]);
  const laneNext = extra.lanes.at(-1)?.next ?? (extra.lanes.length === 0 ? (board?.lanes.next ?? null) : null);
  const laneTotal = board?.lanes.total ?? 0;

  const cells = useMemo(() => {
    const map = new Map<string, LoadedCell>();
    if (!board) return map;
    const add = (cell: BoardCell) => {
      const key = cellKey(cell.lane, cell.column);
      const loaded = map.get(key);
      if (!loaded) {
        map.set(key, { lane: cell.lane, column: cell.column, ghosts: cell.ghosts, cards: cell.cards, total: cell.total, next: cell.next, capped: cell.capped, parents: withParents(NO_PARENTS, cell) });
        return;
      }
      map.set(key, {
        ...loaded,
        ghosts: cell.offset === 0 ? cell.ghosts : loaded.ghosts,
        cards: [...loaded.cards, ...cell.cards],
        next: cell.next,
        capped: cell.capped,
        total: cell.total,
        parents: withParents(loaded.parents, cell),
      });
    };
    for (const cell of board.cells) add(cell);
    for (const pages of extra.cells.values()) for (const page of pages) add(page);
    return map;
  }, [board, extra.cells]);

  return {
    board,
    error: first.error,
    isPlaceholder: first.isPlaceholderData,
    lanes,
    laneNext,
    laneTotal,
    cells,
    generation: extra.generation,
    load,
    refetch: first.refetch,
  };
}
