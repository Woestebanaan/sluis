/**
 * The graph's toolbar, on the filter bar's line with every view's own tools (components/view-tools.tsx):
 * show or hide the dashed lines for the links between cards, then collapse and expand a level and
 * go to the selected item, at the line's end (PLAN.md, "Graph"). How many cards show is said to a
 * screen reader only. Hiding done items is the filter bar's Status.
 */
import { cn } from "cn";
import { FoldHorizontal, LocateFixed, UnfoldHorizontal } from "lucide-react";
import { LinksIcon } from "@/components/item-links";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { ViewCount } from "@/components/view-tools";

interface GraphToolbarProps {
  onExpandLevel: () => void;
  onCollapseLevel: () => void;
  /** False when there's nothing left to open. */
  canExpand: boolean;
  /** False when only the top level shows. */
  canCollapse: boolean;
  /** Brings the item in the details into view, opening the graph down to it. */
  onGoToSelected: () => void;
  /** False while the graph loads, and with nothing on it. */
  canGo: boolean;
  /** The selected item's name ("SHOP-14"), or null when nothing is selected. */
  selected: string | null;
  /** Item cards on the canvas; null while the graph loads. */
  shownCount: number | null;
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
    <>
      <ViewCount unseen>{props.shownCount !== null && `${props.shownCount.toLocaleString()} shown`}</ViewCount>
      <Toggle
        size="sm"
        className={cn("size-8 min-w-8 p-0", props.linksShown && props.linksFailed && "text-destructive data-[state=on]:text-destructive")}
        pressed={props.linksShown}
        onPressedChange={props.onLinksShownChange}
        aria-label="Links between cards"
        title={linksTitle(props)}
      >
        <LinksIcon />
      </Toggle>
      {/* At the line's end, as in every view: go to the selected item, with collapse and expand before it. */}
      <div className="flex items-center">
        {/* Collapse on the left and expand on the right, the way the tree grows to the right. */}
        <Button type="button" size="icon" variant="ghost" className="size-8" onClick={props.onCollapseLevel} disabled={!props.canCollapse} aria-label="Collapse one level" title="Collapse one level">
          <FoldHorizontal />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" onClick={props.onExpandLevel} disabled={!props.canExpand} aria-label="Expand one level" title="Expand one level">
          <UnfoldHorizontal />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={props.onGoToSelected}
          disabled={props.selected === null || !props.canGo}
          aria-label="Go to the selected item"
          title={props.selected === null ? "Go to the selected item: select one first" : `Go to ${props.selected} (or press the middle mouse button twice)`}
        >
          <LocateFixed />
        </Button>
      </div>
    </>
  );
}
