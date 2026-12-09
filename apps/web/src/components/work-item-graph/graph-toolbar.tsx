/**
 * The graph's toolbar, top left on the canvas: collapse and expand a level, go to the selected
 * item, show or hide the dashed lines for the links between cards, and how many cards show
 * (PLAN.md, "Graph"). Hiding done items is the filter bar's Status.
 */
import { cn } from "cn";
import { FoldHorizontal, LocateFixed, UnfoldHorizontal } from "lucide-react";
import { LinksIcon } from "@/components/item-links";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";

interface GraphToolbarProps {
  onExpandLevel: () => void;
  onCollapseLevel: () => void;
  /** False when there's nothing left to open. */
  canExpand: boolean;
  /** False when only the top level shows. */
  canCollapse: boolean;
  /** Brings the item in the details into view, opening the graph down to it. */
  onGoToSelected: () => void;
  /** The selected item's name ("SHOP-14"), or null when nothing is selected. */
  selected: string | null;
  /** Item cards on the canvas. */
  shownCount: number;
  /** Whether the links between cards show as dashed lines. */
  linksShown: boolean;
  onLinksShownChange: (shown: boolean) => void;
  /** The lines on the canvas, once they're in; null while they load, or when they're off. */
  linkCount: number | null;
  /** The links couldn't be loaded. */
  linksFailed: boolean;
}

function linksTitle({ linksShown, linkCount, linksFailed }: GraphToolbarProps): string {
  if (!linksShown) return "Show the links between cards (blocks, relates to, …) as dashed lines";
  if (linksFailed) return "Couldn't load the links between cards. Turn them off and on to try again.";
  if (linkCount === null) return "Loading the links between cards…";
  const lines = linkCount === 0 ? "No links between the cards on the canvas" : `${linkCount.toLocaleString()} ${linkCount === 1 ? "link" : "links"} between the cards on the canvas`;
  return `${lines}. Click to hide them.`;
}

export function GraphToolbar(props: GraphToolbarProps) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg border bg-card p-1 text-card-foreground shadow-sm">
      {/* Collapse on the left and expand on the right, the way the tree grows to the right. */}
      <Button type="button" size="icon" variant="ghost" className="size-7" onClick={props.onCollapseLevel} disabled={!props.canCollapse} aria-label="Collapse one level" title="Collapse one level">
        <FoldHorizontal />
      </Button>
      <Button type="button" size="icon" variant="ghost" className="size-7" onClick={props.onExpandLevel} disabled={!props.canExpand} aria-label="Expand one level" title="Expand one level">
        <UnfoldHorizontal />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-7"
        onClick={props.onGoToSelected}
        disabled={props.selected === null}
        aria-label="Go to the selected item"
        title={props.selected === null ? "Go to the selected item: select one first" : `Go to ${props.selected} (or press the middle mouse button twice)`}
      >
        <LocateFixed />
      </Button>
      <Toggle
        size="sm"
        className={cn("size-7 min-w-7 p-0", props.linksShown && props.linksFailed && "text-destructive data-[state=on]:text-destructive")}
        pressed={props.linksShown}
        onPressedChange={props.onLinksShownChange}
        aria-label="Links between cards"
        title={linksTitle(props)}
      >
        <LinksIcon />
      </Toggle>
      <span className="px-1.5 text-xs text-muted-foreground tabular-nums">{props.shownCount.toLocaleString()} shown</span>
    </div>
  );
}
