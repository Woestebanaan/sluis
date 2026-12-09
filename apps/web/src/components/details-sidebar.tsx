/**
 * The selected work item's details, in a sidebar beside every page, next to the agent's:
 * its fields, parent and children, description, links, possible duplicates and activity
 * (ItemDetails). A draft item shows the same way, with Apply and Discard; once applied,
 * the item it became takes its place. What's selected is in the URL (lib/details.tsx), so
 * any page can open an item here, and the graph adds what its tree knows.
 *
 * Built like the agent's sidebar (resizable-sidebar.tsx): shadcn's Sidebar, in the layout at
 * every window size, collapsing in place to a strip and resized from its left edge. Its
 * provider wraps the whole layout, so pages and toasts can open it, and it's the sidebar
 * that answers Ctrl/⌘+B. Collapsed, its strip shows the item's type icon, id and title.
 * While nothing is selected it's hidden, strip and all, and the page has its room.
 */
import { isTempId, type ItemDetail } from "@planner/core";
import { CircleDashed, X } from "lucide-react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ItemDetails, type DetailsTab, type PanelControls } from "@/components/item-details";
import { hierarchyOfDetail } from "@/components/item-hierarchy";
import { ProblemNotice, RequestProblem } from "@/components/problem-notice";
import { CollapseButton, CollapsedRail, ResizableSidebar, ResizableSidebarProvider, useResizableSidebar, type SidebarWidths } from "@/components/resizable-sidebar";
import { ItemTypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { SidebarContent, SidebarHeader } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { DetailsControlsContext, DetailsSourceContext, useFocusId, useSelectItem, type DetailsControls, type DetailsSource } from "@/lib/details";
import { useItem } from "@/lib/queries";
import { shortId } from "@/lib/format";

/** Wide enough for the item's fields in two columns and its activity. */
const WIDTHS: SidebarWidths = { key: "planner.detailsWidth", usual: 448, min: 320, max: 960 };

/** Wraps the layout: the sidebar's state, and what pages use to select items and add to the details. */
export function DetailsProvider({ className, children }: { className?: string; children: ReactNode }) {
  // Hidden while nothing is selected, since there's nothing to show: Ctrl/⌘+B can't bring it out then.
  const hasFocus = useFocusId() !== null;
  const [open, setOpen] = useState(true);
  const [source, setSource] = useState<DetailsSource | null>(null);

  return (
    <ResizableSidebarProvider name="details" open={open} hidden={!hasFocus} onOpenChange={setOpen} shortcut widths={WIDTHS} className={className}>
      <Controls setSource={setSource}>
        <DetailsSourceContext.Provider value={source}>{children}</DetailsSourceContext.Provider>
      </Controls>
    </ResizableSidebarProvider>
  );
}

/** `show`, and showing the sidebar whenever another item is selected, also after I collapsed it. */
function Controls({ setSource, children }: { setSource: DetailsControls["setSource"]; children: ReactNode }) {
  const { setOpen } = useResizableSidebar();
  const show = useCallback(() => setOpen(true), [setOpen]);
  const controls = useMemo(() => ({ setSource, show }), [setSource, show]);

  const focusId = useFocusId();
  const shownFocus = useRef<string | null>(null);
  useEffect(() => {
    if (focusId === shownFocus.current) return;
    shownFocus.current = focusId;
    if (focusId) show();
  }, [focusId, show]);

  return <DetailsControlsContext.Provider value={controls}>{children}</DetailsControlsContext.Provider>;
}

/** The sidebar itself. It goes in the layout's row beside the page, inside DetailsProvider. */
export function DetailsSidebar() {
  const focusId = useFocusId();
  const select = useSelectItem();
  const source = useContext(DetailsSourceContext);
  const query = useItem(focusId ?? "", { enabled: focusId !== null });
  // A refetch that fails keeps the last answer, so a draft item that was discarded would still show without this.
  const gone = query.isError && query.error instanceof ApiError && query.error.status === 404;
  // The api answers a draft item's tempId with the item it became once its draft is applied: select that instead.
  const became = focusId !== null && query.data && !gone && query.data.item.id !== focusId ? query.data.item.id : null;
  useEffect(() => {
    if (became) select(became, { replace: true });
  }, [became, select]);
  // The open category stays as other items are selected.
  const [tab, setTab] = useState<DetailsTab>("fields");
  const panel = useMemo<PanelControls>(() => ({ tab, onTabChange: setTab, onClose: () => select(null) }), [tab, select]);
  const draft = focusId !== null && isTempId(focusId);
  // For the strip: the item as the header shows it, with the type and title its drafts give it. Nothing until it has loaded.
  const shown = !gone && !became && query.data ? (query.data.drafted ?? query.data.item) : undefined;

  return (
    <ResizableSidebar
      label="Work item details"
      rail={
        focusId !== null && (
          <CollapsedRail
            label={draft ? "Draft item" : shortId(focusId)}
            more={shown?.title}
            icon={shown ? <ItemTypeIcon item={shown} /> : draft && <CircleDashed className="size-4 shrink-0" />}
            // The whole title, as the strip may cut it off.
            note={shown?.title}
          />
        )
      }
    >
      {focusId === null ? null : !gone && query.data ? (
        <SelectedItem detail={query.data} source={source} panel={panel} />
      ) : (
        <>
          <SidebarHeader className="flex-row items-center gap-1.5 border-b px-3 py-2">
            <CollapseButton className="-ml-1" />
            <span className="text-sm font-medium">Details</span>
            {/* Where the item's own header has it, so an item that's slow or won't load can be let go of too. */}
            <Button type="button" variant="ghost" size="icon" className="ml-auto size-7" aria-label="Clear selection" title="Clear selection" onClick={() => select(null)}>
              <X />
            </Button>
          </SidebarHeader>
          <SidebarContent className="p-4">
            {gone ? (
              <ProblemNotice title={draft ? "This draft item isn't waiting any more." : `There's no item ${focusId} here.`}>
                <p>{query.error.message}</p>
                <Button variant="outline" size="sm" onClick={() => select(null)}>
                  Clear the selection
                </Button>
              </ProblemNotice>
            ) : query.isError ? (
              <RequestProblem error={query.error} onRetry={() => void query.refetch()} />
            ) : (
              <div className="flex flex-col gap-3" aria-label="Loading">
                <Skeleton className="h-6 w-2/3" />
                <Skeleton className="h-20" />
                <Skeleton className="h-40" />
              </div>
            )}
          </SidebarContent>
        </>
      )}
    </ResizableSidebar>
  );
}

function SelectedItem({ detail, source, panel }: { detail: ItemDetail; source: DetailsSource | null; panel: PanelControls }) {
  const hierarchyOf = source?.hierarchyOf;
  const hierarchy = useMemo(() => hierarchyOf?.(detail) ?? hierarchyOfDetail(detail), [hierarchyOf, detail]);
  return <ItemDetails key={detail.item.id} detail={detail} hierarchy={hierarchy} panel={panel} />;
}
