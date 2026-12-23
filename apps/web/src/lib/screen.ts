/**
 * What I have on screen, for the agent (PLAN.md section 15, "Agent sidebar"): the page, the
 * view's filters and the item selected in the details. The agent's sidebar sends it with each
 * question when sharing is on.
 */
import { cleanQuery, type ScreenContext, type ScreenPage } from "@planner/core";
import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { useFocusId } from "./details";
import { useItem } from "./queries";
import { parseViewSearch, VIEW_TYPES, VIEWS, viewTypeSchema } from "./view-spec";
import { shortId } from "./format";

const PAGE_LABELS = { ...Object.fromEntries(VIEW_TYPES.map((view) => [view, VIEWS[view].label])), activity: "Activity" } as Record<ScreenPage, string>;

function pageOf(pathname: string): ScreenPage | null {
  const view = /^\/views\/([^/]+)\/?$/.exec(pathname)?.[1];
  if (view !== undefined) {
    const type = viewTypeSchema.safeParse(view);
    return type.success ? type.data : null;
  }
  if (/^\/activity\/?$/.test(pathname)) return "activity";
  return null;
}

/** Null on a page the agent has no words for, such as "There's nothing at this address". */
export function useScreenContext(): ScreenContext | null {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search = useRouterState({ select: (state) => state.location.search });
  const focusId = useFocusId();
  // The details sidebar reads the same item, so this is the cached copy.
  const { data: detail } = useItem(focusId ?? "", { enabled: focusId !== null });
  const title = detail?.item.id === focusId ? detail?.item.title : undefined;

  return useMemo(() => {
    const page = pageOf(pathname);
    if (!page) return null;
    let query: ScreenContext["query"];
    if (page !== "activity") {
      const parsed = parseViewSearch(page, search as Record<string, unknown>);
      if (parsed.ok) query = cleanQuery(parsed.spec.query);
    }
    return {
      page,
      ...(query ? { query } : {}),
      ...(focusId ? { focus: { id: focusId, ...(title ? { title } : {}) } } : {}),
    };
  }, [pathname, search, focusId, title]);
}

/** "Board, filtered · SHOP-14 Show the delivery date", for the agent's sidebar. */
export function screenLabel(screen: ScreenContext): string {
  const filtered = screen.query && Object.keys(screen.query).length > 0 ? ", filtered" : "";
  const page = `${PAGE_LABELS[screen.page]}${filtered}`;
  if (!screen.focus) return page;
  return `${page} · ${shortId(screen.focus.id)}${screen.focus.title ? ` ${screen.focus.title}` : ""}`;
}
