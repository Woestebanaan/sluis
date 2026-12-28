/**
 * The two sidebars on the right of every page, the details (details-sidebar.tsx) and the agent
 * (agent-sidebar.tsx), are built the same way from these parts. Each is shadcn's Sidebar,
 * stays in the layout at every window size, collapses in place to a narrow strip (from a
 * button in its header; the strip expands it again), and can be dragged wider or narrower
 * from its left edge, which is remembered in this browser. When the window is too narrow for
 * both at their widths, they give way down to a floor. A sidebar with nothing to show can be
 * hidden instead (`hidden`): it takes no room at all, not even its strip, as the details do
 * while nothing is selected.
 *
 * shadcn's Sidebar is made for one per page (docs/notes/shadcn-sidebar.md), so each sidebar
 * has its own SidebarProvider, and only the one with `shortcut` has keys (Settings, Keyboard
 * shortcuts: Ctrl/⌘+B to start with). shadcn's provider listens for Ctrl/⌘+B itself, whatever
 * the settings say, and reaches the open state only through `onOpenChange`, so it gets none that
 * does anything: nothing else here goes through it. Both use `collapsible="none"`, which never turns into a sheet
 * over the page on a small window; the collapsing is done here instead.
 *
 * Escape collapses them one press at a time, the one next to the page first
 * (CollapseOnEscape).
 */
import { shortcutWords } from "@planner/core";
import { cn } from "cn";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sidebar, SidebarProvider } from "@/components/ui/sidebar";
import { isMac } from "@/lib/keys";
import { remember, remembered } from "@/lib/remembered";
import { useShortcut, useShortcuts } from "@/lib/shortcuts";

/** How wide a sidebar can be, in pixels, since it can be dragged. Defined once per sidebar, outside its component. */
export interface SidebarWidths {
  /** Where the width is remembered in this browser. */
  key: string;
  /** The width it starts at, and goes back to on a double click. */
  usual: number;
  min: number;
  max: number;
}

/** Never more than most of the window, so the page keeps some room. */
const clampWidth = (width: number, widths: SidebarWidths) => {
  const max = Math.max(widths.min, Math.min(widths.max, Math.round(window.innerWidth * 0.7)));
  return Math.round(Math.min(max, Math.max(widths.min, width)));
};

interface ResizableSidebarState {
  /** What its buttons call it: "Collapse the details", "Resize the agent". */
  name: string;
  /** Expanded. False while it's collapsed to its strip, and while it's hidden. */
  open: boolean;
  /** Nothing to show: no room in the layout, and no strip. */
  hidden: boolean;
  setOpen: (open: boolean) => void;
  /** Whether the details' shortcut collapses and expands it. */
  shortcut: boolean;
  widths: SidebarWidths;
  width: number;
  onResize: (width: number) => void;
  /** True while a drag is under way, so the width follows the pointer without easing. */
  resizing: boolean;
  onResizing: (resizing: boolean) => void;
}

const ResizableSidebarContext = createContext<ResizableSidebarState | null>(null);

export function useResizableSidebar(): ResizableSidebarState {
  const state = useContext(ResizableSidebarContext);
  if (!state) throw new Error("useResizableSidebar needs a ResizableSidebarProvider around it.");
  return state;
}

const ignore = () => {};
const NO_SHORTCUT = [] as const;

interface Collapsible {
  open: boolean;
  collapse: () => void;
}

/** Adds a sidebar, by name, to what Escape collapses; the function it gives back takes it out. */
type AddToEscape = (name: string, sidebar: Collapsible) => () => void;

const EscapeContext = createContext<AddToEscape | null>(null);

/**
 * Escape collapses the sidebars inside, by name, one press at a time in `order` (keep it a
 * constant): the first that's open. Once they're all collapsed it does nothing. A press
 * something else used is left alone: a dialog, menu or tooltip closing, a drag put back, a
 * list cell's edit (they mark it handled), or a toast that has focus, which closes.
 */
export function CollapseOnEscape({ order, children }: { order: readonly string[]; children: ReactNode }) {
  const sidebars = useRef(new Map<string, Collapsible>());
  const add = useCallback<AddToEscape>((name, sidebar) => {
    sidebars.current.set(name, sidebar);
    return () => {
      sidebars.current.delete(name);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest('[data-slot="toast-viewport"]')) return;
      const next = order.map((name) => sidebars.current.get(name)).find((sidebar) => sidebar?.open);
      if (!next) return;
      event.preventDefault();
      next.collapse();
    };
    // On the window, after everything else has had the key: Radix's layers listen on the document.
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [order]);

  return <EscapeContext.Provider value={add}>{children}</EscapeContext.Provider>;
}

/**
 * Whether the sidebar is open, and how wide it is. `open` is the caller's, so it can be
 * remembered. `hidden` is for while there's nothing to show: it counts as not open, so Escape
 * passes it by and its shortcut changes nothing that shows. Wrap only what needs to reach it.
 */
export function ResizableSidebarProvider({
  name,
  open: expanded,
  hidden = false,
  onOpenChange,
  shortcut = false,
  widths,
  className,
  children,
}: {
  name: string;
  open: boolean;
  hidden?: boolean;
  onOpenChange: (open: boolean) => void;
  shortcut?: boolean;
  widths: SidebarWidths;
  className?: string;
  children: ReactNode;
}) {
  const open = expanded && !hidden;
  const [width, setWidth] = useState(() => remembered(widths.key, (text) => (Number(text) ? clampWidth(Number(text), widths) : undefined), widths.usual));
  const [resizing, setResizing] = useState(false);
  const addToEscape = useContext(EscapeContext);
  useEffect(() => addToEscape?.(name, { open, collapse: () => onOpenChange(false) }), [addToEscape, name, open, onOpenChange]);
  const state = useMemo<ResizableSidebarState>(
    () => ({
      name,
      open,
      hidden,
      setOpen: onOpenChange,
      shortcut,
      widths,
      width,
      onResize: (next) => {
        const clamped = clampWidth(next, widths);
        setWidth(clamped);
        remember(widths.key, String(clamped));
      },
      resizing,
      onResizing: setResizing,
    }),
    [name, open, hidden, onOpenChange, shortcut, widths, width, resizing],
  );

  useShortcut(shortcut ? "details" : NO_SHORTCUT, () => {
    if (hidden) return false;
    onOpenChange(!open);
    return true;
  });

  return (
    <SidebarProvider open={open} onOpenChange={ignore} style={{ "--sidebar-width": `${width}px` } as CSSProperties} className={className}>
      <ResizableSidebarContext.Provider value={state}>{children}</ResizableSidebarContext.Provider>
    </SidebarProvider>
  );
}

/**
 * The sidebar itself, inside its provider, as an item in the layout's row. `rail` is what the
 * collapsed strip shows (a CollapsedRail). The content stays mounted while it's collapsed, so
 * an answer keeps coming in and an edit isn't lost. Hidden, it stays in the row at no width,
 * so it slides in and out like a collapse does, and it's out of sight for a screen reader and
 * the Tab key too.
 */
export function ResizableSidebar({ label, rail, children }: { label: string; rail: ReactNode; children: ReactNode }) {
  const { open, hidden, resizing } = useResizableSidebar();
  return (
    <Sidebar
      collapsible="none"
      role="complementary"
      aria-label={label}
      data-side="right"
      data-state={hidden ? "hidden" : open ? "expanded" : "collapsed"}
      className={cn(
        // Visibility is in the list so a sidebar that hides stays in sight until it has closed.
        "relative border-l transition-[width,min-width,border-width,visibility] duration-200 ease-linear motion-reduce:transition-none",
        // Expanded, it gives way on a narrow window, down to a floor; the page keeps one too (routes/__root.tsx).
        hidden ? "invisible w-0 min-w-0 shrink-0 border-l-0" : open ? "min-w-[min(12rem,28%)]" : "w-(--sidebar-width-icon) min-w-0 shrink-0",
        resizing && "transition-none",
      )}
    >
      {hidden ? null : open ? <ResizeHandle /> : rail}
      {/* Clipped, so a narrow sidebar never spills over its neighbour. */}
      <div className={open ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" : "hidden"}>{children}</div>
    </Sidebar>
  );
}

/** The sidebar's left edge: drag it, or use the arrow keys. A double click goes back to the usual width. */
function ResizeHandle() {
  const { name, widths, width, onResize, onResizing } = useResizableSidebar();
  const start = useRef<{ x: number; width: number } | null>(null);
  const end = () => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize the ${name}`}
      aria-valuenow={width}
      aria-valuemin={widths.min}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual width."
      className={cn(
        "absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none outline-none",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-ring focus-visible:after:bg-ring",
      )}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
        onResizing(true);
      }}
      // The sidebar is on the right, so moving left makes it wider.
      onPointerMove={(event) => start.current && onResize(start.current.width + start.current.x - event.clientX)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onResize(widths.usual)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          onResize(width + (event.key === "ArrowLeft" ? 32 : -32));
        }
      }}
    />
  );
}

/** A button's tooltip, with the shortcut that does the same. */
function useWithShortcut(text: string): string {
  const { shortcut } = useResizableSidebar();
  const { details } = useShortcuts();
  return shortcut && details.length > 0 ? `${text} (${shortcutWords(details, isMac())})` : text;
}

/** The button at the left of a sidebar's header that collapses it to its strip. */
export function CollapseButton() {
  const { name, setOpen } = useResizableSidebar();
  const title = useWithShortcut(`Collapse the ${name}`);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="-ml-1 size-7 shrink-0"
      aria-label={`Collapse the ${name}`}
      title={title}
      onClick={() => setOpen(false)}
    >
      <PanelRightClose />
    </Button>
  );
}

/**
 * The collapsed sidebar: one button down its edge, saying what's in it. `icon` goes under the
 * arrow (the item's type, the agent's), `more` goes on after the label in lighter letters (the
 * item's title), which makes the label darker, and is cut off where the strip ends, and `note`
 * adds to its tooltip.
 */
export function CollapsedRail({ label, more, icon, note }: { label: string; more?: string; icon?: ReactNode; note?: string }) {
  const { name, setOpen } = useResizableSidebar();
  const expand = `Expand the ${name}`;
  const title = useWithShortcut(expand);
  return (
    <button
      type="button"
      aria-label={expand}
      title={[title, note].filter(Boolean).join(". ")}
      className="flex h-full w-full flex-col items-center gap-3 py-2.5 text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      onClick={() => setOpen(true)}
    >
      <PanelRightOpen className="size-4 shrink-0" />
      {icon}
      {/* As long as the strip has room for: min-h-0 lets it end, with an ellipsis, where the strip does. */}
      <span className="min-h-0 truncate text-xs font-medium [writing-mode:vertical-rl]">
        {/* With more after it, the label is darker, as an item's id is in its header. */}
        <span className={more ? "text-foreground" : undefined}>{label}</span>
        {more && <span className="font-normal"> {more}</span>}
      </span>
    </button>
  );
}
