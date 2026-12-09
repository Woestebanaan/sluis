/**
 * What the current address shows: which view, if any, and its filters. The top bar's search
 * and the menu on the left read them, so a search stays on the view that's open and filters
 * carry from one view to the next.
 */
import { useLocation, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { rememberedFilters, viewTypeSchema, type ViewType } from "@/lib/view-spec";

/** The view the current address shows, if any. */
export function useCurrentView(): ViewType | undefined {
  const { pathname } = useLocation();
  const match = /^\/views\/([^/]+)$/.exec(pathname);
  const parsed = viewTypeSchema.safeParse(match?.[1]);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The current view's filters. On a page that isn't a view (the activity), the filters the
 * views had last, so going back to a view from there opens it as I left it.
 */
export function useCurrentQuery(): Record<string, unknown> {
  const search = useSearch({ strict: false }) as { query?: unknown };
  const onView = useCurrentView() !== undefined;
  const remembered = useMemo(() => (onView ? {} : (rememberedFilters() as Record<string, unknown>)), [onView]);
  if (!onView) return remembered;
  return typeof search.query === "object" && search.query !== null ? (search.query as Record<string, unknown>) : {};
}
