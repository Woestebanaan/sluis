/**
 * An item's tags as chips (PLAN.md M17), everywhere they show: the details, the list, board cards,
 * graph nodes. A tag gets the color its Azure DevOps boards give it, made light: a
 * pale fill in that hue with darker text of the same hue, and a deep fill with light text on a dark
 * page (`tagChipColors`); others are neutral. On one line (`max`), the rest is "+N", so a card or a
 * node keeps its height, and where the line is too short the chips cut their text short instead of
 * lying over each other. With `onPick`, a chip filters the view by its tag.
 */
import { tagChipColors, type Source, type TagColor } from "@planner/core";
import { memo, type CSSProperties } from "react";
import { useTagColors } from "@/lib/tags";
import { cn } from "@/lib/utils";

const CHIP = "inline-flex h-[18px] max-w-[10rem] shrink-0 items-center rounded-full border px-1.5 text-[11px] leading-none font-medium";

// A chip's colors for both modes, as CSS variables: the page's mode picks, with no render when it changes.
const COLORED = "border-[var(--tag-edge)] bg-[var(--tag-fill)] text-[var(--tag-text)] dark:border-[var(--tag-edge-dark)] dark:bg-[var(--tag-fill-dark)] dark:text-[var(--tag-text-dark)]";
const looks = new Map<string, { className: string; style?: CSSProperties }>();
const NEUTRAL = { className: "border-border bg-muted text-muted-foreground" };

function chipStyle(color: TagColor | undefined): { className: string; style?: CSSProperties } {
  if (!color) return NEUTRAL;
  let look = looks.get(color.background);
  if (!look) {
    // A pale fill in the board color's hue with darker text of the same hue, and the other way round on a dark page.
    const chip = tagChipColors(color.background);
    look = chip
      ? {
          className: COLORED,
          style: {
            "--tag-fill": chip.light.background,
            "--tag-text": chip.light.text,
            "--tag-edge": chip.light.border,
            "--tag-fill-dark": chip.dark.background,
            "--tag-text-dark": chip.dark.text,
            "--tag-edge-dark": chip.dark.border,
          } as CSSProperties,
        }
      : NEUTRAL;
    looks.set(color.background, look);
  }
  return look;
}

/** One tag. A button when it filters, so the keyboard reaches it. */
export function TagChip({ tag, color, onPick, className }: { tag: string; color?: TagColor; onPick?: (tag: string) => void; className?: string }) {
  const look = chipStyle(color);
  const text = <span className="truncate">{tag}</span>;
  if (!onPick) {
    return (
      <span data-tag={tag} title={tag} className={cn(CHIP, look.className, className)} style={look.style}>
        {text}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-tag={tag}
      title={`Show only items tagged ${tag}`}
      aria-label={`Show only items tagged ${tag}`}
      onClick={(event) => {
        // Inside a card or a row whose own click opens the item.
        event.stopPropagation();
        onPick(tag);
      }}
      className={cn(CHIP, look.className, "relative z-10 cursor-pointer outline-none hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}
      style={look.style}
    >
      {text}
    </button>
  );
}

export const TagChips = memo(function TagChips({
  labels,
  source,
  project,
  max,
  wrap = false,
  onPick,
  className,
}: {
  labels: readonly string[];
  source: Source;
  project: string;
  /** At most this many chips, then "+N". */
  max?: number;
  /** Onto more lines, in the details; otherwise one line that cuts off. */
  wrap?: boolean;
  onPick?: (tag: string) => void;
  className?: string;
}) {
  const colorOf = useTagColors();
  if (labels.length === 0) return null;
  const shown = max === undefined ? labels : labels.slice(0, max);
  const rest = labels.slice(shown.length);
  // Plain inline words to a screen reader, not a list: they sit inside cards and rows that are list items themselves.
  return (
    <span data-tags="" className={cn("flex min-w-0 items-center gap-1", wrap ? "flex-wrap" : "overflow-hidden", className)}>
      {shown.map((tag) => (
        <span key={tag} className="flex min-w-0">
          {/* On one line a chip gives way with its slot, cutting its own text short; kept whole it would lie over the next chip. */}
          <TagChip tag={tag} color={colorOf(source, project, tag)} {...(onPick ? { onPick } : {})} {...(wrap ? {} : { className: "min-w-0 shrink" })} />
        </span>
      ))}
      {rest.length > 0 && (
        <span title={rest.join(", ")} className={cn(CHIP, "border-border bg-background text-muted-foreground")}>
          +{rest.length}
          <span className="sr-only"> more: {rest.join(", ")}</span>
        </span>
      )}
    </span>
  );
});
