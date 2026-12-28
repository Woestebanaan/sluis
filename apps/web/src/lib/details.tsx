/**
 * The selected work item, whose details show in the sidebar beside every page, next to the
 * agent's. It lives in the URL as `?focus=<id>` on whichever page is open, so a link to an
 * item opens it where I am, and back and forward work. A draft item is selected the same
 * way, by its tempId.
 *
 * A page can add to the details with useDetailsSource. The graph does: parent and children
 * come from its tree, so a move shows there at once and "Change" offers the parents a drag
 * would accept, and an item opens on its canvas.
 */
import { idNow, type DraftRow, type ItemDetail, type WorkItem } from "@planner/core";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useLayoutEffect, type AnchorHTMLAttributes, type ReactNode } from "react";
import { z } from "zod";

/** Where the item sits. The graph fills this in from its tree; elsewhere it's the item's own parent and children. */
export interface HierarchyView {
  /** Ancestors, top first. A group of items without a parent has no item, so it isn't a link. */
  path: { id: string; label: string; linked: boolean }[];
  /** The parent the item has now. On the graph, a move shows here before the tool has it. */
  parentId?: string;
  parent?: WorkItem;
  /** Its children, as the drafts that wait would leave them. */
  children: WorkItem[];
  /** Children a waiting draft takes out from under it. They show struck through until it's applied. */
  leaving?: WorkItem[];
  /** For each child a waiting draft moves here or takes out, that draft. */
  childDrafts?: ReadonlyMap<string, DraftRow>;
  rollup: { done: number; total: number } | null;
  /** Under the parent: "Change" and "Remove" on the graph. */
  parentControls?: ReactNode;
}

/** What a page adds to the details. */
export interface DetailsSource {
  /** Items the page has. A draft item isn't in the api until its draft is applied, so its title comes from here. */
  items?: ReadonlyMap<string, WorkItem>;
  /** Where the item sits, when the page knows better than the item itself. */
  hierarchyOf?: (detail: ItemDetail) => HierarchyView;
  /** Selects an item the page's own way. Without it, the item is selected through the URL. */
  open?: (id: string) => void;
}

export interface DetailsControls {
  setSource: (source: DetailsSource | null) => void;
  /** Shows the sidebar, also after I hid it. */
  show: () => void;
}

export const DetailsControlsContext = createContext<DetailsControls>({ setSource: () => {}, show: () => {} });
export const DetailsSourceContext = createContext<DetailsSource | null>(null);

export const useDetailsControls = () => useContext(DetailsControlsContext);

/** Adds the page's knowledge to the details while the page is open. Keep `source` memoized. */
export function useDetailsSource(source: DetailsSource): void {
  const { setSource } = useDetailsControls();
  // Before paint, so the sidebar never shows the item without what the page adds.
  useLayoutEffect(() => {
    setSource(source);
    return () => setSource(null);
  }, [setSource, source]);
}

/**
 * `focus` in a page's search params, for its route's schema: the item whose details are open
 * beside the page. Anything that can't be an id counts as none. The views have theirs in the
 * view's own schema (core's viewSpecSchema).
 */
export const focusSearch = { focus: z.string().min(1).optional().catch(undefined) };

/** The selected item's id, from the URL. */
export function useFocusId(): string | null {
  const focus = useSearch({ strict: false, select: (search) => (search as { focus?: unknown }).focus });
  // An address kept from before ids said their connection opens the item it meant then.
  return typeof focus === "string" && focus !== "" ? idNow(focus) : null;
}

/** The page's search params with `id` selected, or with nothing selected. */
function withFocus(search: Record<string, unknown>, id: string | null): Record<string, unknown> {
  const { focus: _focus, ...rest } = search;
  return id ? { ...rest, focus: id } : rest;
}

/**
 * Selects an item on the page that's open, or clears the selection with null. `replace`
 * takes the place of the current entry in the history, such as a draft item that became
 * a real one, so back doesn't lead to the draft.
 */
export function useSelectItem(): (id: string | null, options?: { replace?: boolean }) => void {
  const navigate = useNavigate();
  const { show } = useDetailsControls();
  return useCallback(
    (id: string | null, { replace = false } = {}) => {
      void navigate({ to: ".", search: (prev: Record<string, unknown>) => withFocus(prev, id), replace });
      if (id) show();
    },
    [navigate, show],
  );
}

const plainClick = (event: React.MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/**
 * A link that opens an item's details beside the page that's open. It's a real link, so it
 * can open in a new tab too. On the graph, a click selects the item there.
 */
export function FocusLink({ id, onClick, ...props }: { id: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const source = useContext(DetailsSourceContext);
  const { show } = useDetailsControls();
  return (
    <Link
      {...props}
      to="."
      search={(prev: Record<string, unknown>) => withFocus(prev, id)}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || !plainClick(event)) return;
        show();
        if (source?.open) {
          event.preventDefault();
          source.open(id);
        }
      }}
    />
  );
}
