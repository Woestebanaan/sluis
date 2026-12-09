/**
 * What a board card and the top of a stack share (PLAN.md section 15, "Views"): the color under
 * the mouse, the tool's link that shows on hover, and a stack's parts: the cards' edges behind it
 * while it's closed, and the line at its bottom that opens it and says how many items it holds.
 * work-card.tsx and stack-card.tsx use them.
 */
import { displayId, SOURCE_LABELS, type WorkItem } from "@planner/core";
import { ChevronRight, ExternalLink } from "lucide-react";
import { safeUrl } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Shows only on hover or focus where the device can hover; always on touch screens. */
export const revealOnHover = "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100";

export function OpenInTool({ item }: { item: WorkItem }) {
  const href = safeUrl(item.source.url);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={`Open ${displayId(item)} in ${SOURCE_LABELS[item.source.system]}`}
      title={`Open in ${SOURCE_LABELS[item.source.system]}`}
      className={cn("relative z-10 shrink-0 rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", revealOnHover)}
    >
      <ExternalLink className="size-3.5" />
    </a>
  );
}

/**
 * A card's color under the mouse. Solid, mixed into the card's own color: a see-through one let a
 * closed stack's edges, which sit behind the card's lower part, show through it.
 */
export const cardHover = "hover:bg-[color-mix(in_oklab,var(--color-accent)_40%,var(--color-card))]";

/** How a stack opens and what it says it holds. */
export interface StackControls {
  /** Cards below it in this column, loaded or not. */
  count: number;
  /** Its children in this column that the filters hide. */
  hidden: number;
  /** Its loaded cards a draft changes, since their own marks don't show while it's closed. */
  drafted: number;
  open: boolean;
  onToggle: () => void;
}

/** The cards' edges behind a closed stack, 5 pixels apart: one edge for one card, two for more. */
export function StackEdges({ count }: { count: number }) {
  const edge = "absolute h-8 rounded-md border border-foreground/15 bg-card shadow-sm";
  return (
    <>
      {count > 1 && <div aria-hidden className={cn(edge, "inset-x-3.5 bottom-0")} />}
      <div aria-hidden className={cn(edge, "inset-x-1.5", count > 1 ? "bottom-[5px]" : "bottom-0")} />
    </>
  );
}

/** Room under a closed stack for its edges. */
export const edgesRoom = (stack: StackControls | undefined) => (stack && !stack.open ? (stack.count > 1 ? "pb-2.5" : "pb-[5px]") : undefined);

/** What's below a stack's top, in the interface's words: work items, which only look like cards here. */
const itemsText = (count: number) => `${count.toLocaleString()} ${count === 1 ? "item" : "items"}`;

/**
 * "› 3 items · 1 doesn't match" along a stack's top's bottom edge: the one place that opens and
 * closes the stack. The rest of the card shows the item in the details, as any card does.
 * `children` sit at its end, outside the button.
 */
export function StackSummary({ item, stack, children }: { item: WorkItem; stack: StackControls; children?: React.ReactNode }) {
  const { count, hidden, drafted, open, onToggle } = stack;
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${item.title}, ${itemsText(count)}`}
        title={open ? "Close the stack" : "Open the stack"}
        onClick={onToggle}
        className="relative z-10 -mx-1.5 -my-0.5 flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
        <span className="font-medium tabular-nums">{itemsText(count)}</span>
        {!open && hidden > 0 && <span className="truncate">· {hidden.toLocaleString()} {hidden === 1 ? "doesn't" : "don't"} match</span>}
        {!open && drafted > 0 && <span className="truncate text-amber-700 dark:text-amber-400">· {drafted === 1 ? "1 with a draft" : `${drafted.toLocaleString()} with drafts`}</span>}
      </button>
      {children && <span className="ml-1.5 flex shrink-0 items-center gap-1">{children}</span>}
    </div>
  );
}
