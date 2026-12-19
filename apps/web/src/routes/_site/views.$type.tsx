/**
 * The graph, the board, the list and the planning chart, at /views/graph, /views/board,
 * /views/list and /views/plan: one page with the filter bar over the view. The view is its address (lib/view-spec.ts), and the filters are
 * remembered in this browser for the next time a view opens without any. So are each view's own tools, such as the
 * board's Lanes, for the next time that view opens. The view's own tools go at the end of the
 * filter bar's line: the page holds that place for the two (components/view-tools.tsx).
 */
import type { ViewSpec } from "@planner/core";
import { createFileRoute, Link, notFound, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BoardView } from "@/components/board/board-view";
import { FilterBar } from "@/components/filter-bar";
import { ListView } from "@/components/list/list-view";
import { PlanView } from "@/components/plan/plan-view";
import { ViewToolsContext } from "@/components/view-tools";
import { WorkItemGraph } from "@/components/work-item-graph/work-item-graph";
import { ProblemNotice } from "@/components/problem-notice";
import { Button } from "@/components/ui/button";
import { parseViewSearch, rememberedFilters, rememberedTools, rememberTools, rememberView, toolsIn, toSearch, viewTypeSchema, type ViewSearch, type ViewType } from "@/lib/view-spec";

/** Whether a view was opened yet since the page loaded. */
let opened = false;

export const Route = createFileRoute("/_site/views/$type")({
  // The first time, an address without filters (a bookmark, a link to an item) gets the ones I used
  // last, and one without the view's tools gets those too. After that, no filters is everything: I cleared them.
  beforeLoad: ({ params, search, preload }) => {
    const type = viewTypeSchema.safeParse(params.type);
    if (!type.success) throw notFound();
    if (preload) return;
    const parsed = parseViewSearch(type.data, search);
    // An address that sets a tool counts as my choice. One that sets none says nothing about them: setting the last one back is remembered where I do it (`update`).
    const tools = parsed.ok ? toolsIn(toSearch(parsed.spec)) : {};
    if (Object.keys(tools).length > 0) rememberTools(type.data, tools);
    if (opened) return;
    opened = true;
    if (search.query !== undefined || !parsed.ok) return;
    const query = rememberedFilters();
    const kept = Object.keys(toolsIn(search)).length > 0 ? {} : rememberedTools(type.data);
    if (Object.keys(query).length === 0 && Object.keys(kept).length === 0) return;
    throw redirect({ to: "/views/$type", params, search: { ...search, ...kept, ...(Object.keys(query).length > 0 ? { query } : {}) }, replace: true });
  },
  validateSearch: (search: Record<string, unknown>): ViewSearch => search,
  component: ViewPage,
});

function ViewPage() {
  const type = viewTypeSchema.parse(Route.useParams().type);
  const search = Route.useSearch();
  const parsed = useMemo(() => parseViewSearch(type, search), [type, search]);

  if (!parsed.ok) {
    return (
      <ProblemNotice title="This link doesn't describe a view I can open.">
        <p>{parsed.problem}</p>
        <Button asChild variant="outline" size="sm">
          <Link to="/views/$type" params={{ type }}>
            Open the {type} without these settings
          </Link>
        </Button>
      </ProblemNotice>
    );
  }
  return <ViewContent type={type} spec={parsed.spec} />;
}

function ViewContent({ type, spec }: { type: ViewType; spec: ViewSpec }) {
  const navigate = useNavigate();
  const search = useMemo(() => toSearch(spec), [spec]);
  // The place on the filter bar's line where the view under it puts its own tools.
  const [tools, setTools] = useState<HTMLElement | null>(null);

  useEffect(() => rememberView(type, search), [type, search]);

  // `replace`: for what a view changes on its own, such as an exception for an item it was asked to show, so Back skips it.
  const update = useCallback(
    (next: ViewSpec, options: { replace?: boolean } = {}) => {
      const changed = toSearch(next);
      // A tool I set back leaves no trace in the address, so it's remembered here.
      if (JSON.stringify(toolsIn(changed)) !== JSON.stringify(toolsIn(search))) rememberTools(next.view, changed);
      void navigate({ to: "/views/$type", params: { type: next.view }, search: changed, replace: options.replace === true });
    },
    [navigate, search],
  );

  // Each view reads its own data a page at a time: the graph a level, the board a cell, the list a page of rows.
  // A view fits the page and scrolls inside itself. When the window is too small for the filters
  // and a view's least height (min-h-48), the page scrolls here, never the window (index.css).
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <ViewToolsContext.Provider value={tools}>
        <FilterBar query={spec.query} onChange={(query) => update({ ...spec, query })} toolsRef={setTools} />
        {spec.view === "graph" ? (
          <WorkItemGraph spec={spec} onChange={update} />
        ) : spec.view === "board" ? (
          <BoardView spec={spec} onChange={update} />
        ) : spec.view === "plan" ? (
          <PlanView spec={spec} onChange={update} />
        ) : (
          <ListView spec={spec} onChange={update} />
        )}
      </ViewToolsContext.Provider>
    </div>
  );
}
