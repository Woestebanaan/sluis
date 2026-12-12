/**
 * The list's data, a page at a time (PLAN.md milestone 12): the first look through TanStack
 * Query, then more rows and groups as the list scrolls, batched into one request per frame.
 * When the first look is read again (a sync, a change), every page loaded since is read again
 * from where it started and as long as it was, as the board does (board/use-board.ts).
 */
import { LIST_PAGE, LIST_PAGES_PER_REQUEST, type List, type ListGroup, type ListGroupPage, type ListPageRequest, type ListRequest, type ListRowsPage, type ViewItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { usePageQueue } from "@/lib/page-queue";
import { queryKeys } from "@/lib/queries";

/** The rows of the list (group null) or of one group, as loaded. */
export interface LoadedRows {
  rows: ViewItem[];
  total: number;
  next: string | null;
  capped: boolean;
}

interface Extra {
  view: string;
  /** Pages after what the first look had, per group ("" without grouping). */
  rows: Map<string, ListRowsPage[]>;
  /** Pages of groups after the first. */
  groups: ListGroupPage[];
}

const groupId = (group: string | null) => group ?? "";
const emptyExtra = (view: string): Extra => ({ view, rows: new Map(), groups: [] });

export function useList(request: ListRequest) {
  const view = JSON.stringify(request);
  const first = useQuery({ queryKey: [...queryKeys.views, "list", request], queryFn: () => api.list(request), placeholderData: keepPreviousData });
  const list: List | undefined = first.data;
  const [extra, setExtra] = useState<Extra>(() => emptyExtra(view));
  if (extra.view !== view) setExtra(emptyExtra(view));
  const latest = useRef({ view, list, extra });
  latest.current = { view, list, extra };

  const send = useCallback(
    async (pages: ListPageRequest[]) => {
      const batches: ListPageRequest[][] = [];
      for (let i = 0; i < pages.length; i += LIST_PAGES_PER_REQUEST) batches.push(pages.slice(i, i + LIST_PAGES_PER_REQUEST));
      const results = await Promise.all(batches.map((batch) => api.listPages({ ...request, pages: batch })));
      return { rows: results.flatMap((result) => result.pages), groups: results.flatMap((result) => result.groups) };
    },
    // The request is the view: answers are checked against the latest view before they're kept.
    [view],
  );

  /** Asks for pages; they go out together at the next frame. */
  const load = usePageQueue<ListPageRequest>(
    useCallback(
      (pages, done) => {
        const forView = latest.current.view;
        if (!latest.current.list) return;
        void send(pages).then(({ rows, groups }) => {
          done();
          setExtra((state) => {
            if (state.view !== forView) return state;
            const next = new Map(state.rows);
            for (const page of rows) {
              const key = groupId(page.group);
              const loaded = [...(latest.current.list?.pages.filter((p) => groupId(p.group) === key) ?? []), ...(next.get(key) ?? [])];
              // A page joins only where it continues what's loaded: a late answer after a reload is dropped.
              if (page.start === null ? loaded.length === 0 : loaded.at(-1)?.next === page.start) next.set(key, [...(next.get(key) ?? []), page]);
            }
            const groupPages = [...state.groups];
            for (const page of groups) if (!groupPages.some((p) => p.offset === page.offset)) groupPages.push(page);
            groupPages.sort((a, b) => a.offset - b.offset);
            return { ...state, rows: next, groups: groupPages };
          });
        }, done);
      },
      [send],
    ),
  );

  // After a refresh of the first look, read every page loaded since again.
  const seen = useRef<List | undefined>(undefined);
  useEffect(() => {
    if (!list || list === seen.current) return;
    const before = seen.current;
    seen.current = list;
    const state = latest.current.extra;
    if (!before || state.view !== view) return;
    // A page longer than usual (going to the selected item read up to it) is read as long again.
    const pages: ListPageRequest[] = [
      ...[...state.rows.values()].flatMap((rowPages) =>
        rowPages.map((page): ListPageRequest => ({ kind: "rows", group: page.group, ...(page.start ? { after: page.start } : {}), ...(page.rows.length > LIST_PAGE ? { size: page.rows.length } : {}) })),
      ),
      ...state.groups.flatMap((_, index): ListPageRequest[] => {
        const after = index === 0 ? list.groups?.next : state.groups[index - 1]?.next;
        return after ? [{ kind: "groups", after }] : [];
      }),
    ];
    if (pages.length === 0) return;
    void send(pages).then(
      ({ rows, groups }) =>
        setExtra((current) => {
          if (current.view !== view) return current;
          const next = new Map<string, ListRowsPage[]>();
          for (const page of rows) next.set(groupId(page.group), [...(next.get(groupId(page.group)) ?? []), page]);
          return { view, rows: next, groups };
        }),
      () => setExtra(emptyExtra(view)),
    );
  }, [list, view, send]);

  const groups: ListGroup[] = useMemo(() => (list?.groups ? [...list.groups.groups, ...extra.groups.flatMap((page) => page.groups)] : []), [list, extra.groups]);
  const groupsNext = extra.groups.at(-1)?.next ?? (extra.groups.length === 0 ? (list?.groups?.next ?? null) : null);

  const rows = useMemo(() => {
    const map = new Map<string, LoadedRows>();
    if (!list) return map;
    const add = (page: ListRowsPage) => {
      const key = groupId(page.group);
      const loaded = map.get(key);
      map.set(key, loaded ? { rows: [...loaded.rows, ...page.rows], total: page.total, next: page.next, capped: page.capped } : { rows: page.rows, total: page.total, next: page.next, capped: page.capped });
    };
    for (const page of list.pages) add(page);
    for (const pages of extra.rows.values()) for (const page of pages) add(page);
    return map;
  }, [list, extra.rows]);

  // Stable while the rows are, so what's built from it (the list's entries) isn't rebuilt on every render.
  const rowsOf = useCallback((group: string | null) => rows.get(groupId(group)), [rows]);

  return { list, error: first.error, refetch: first.refetch, groups, groupsNext, rows, rowsOf, load };
}
