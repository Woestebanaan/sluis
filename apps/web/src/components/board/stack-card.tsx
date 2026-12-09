/**
 * Where an item above a column's cards shows when it isn't a card in that column (PLAN.md section
 * 15, "Views"): a slim pointer, not a second card, so an item never looks as if it were on the
 * board twice. Its own card is in the column of its status, and the pointer says which ("card in New");
 * one that doesn't pass the filters sits between two that do, dimmed, as on the graph. Its title
 * shows it in the details; "› 3 items" opens it, and the cards under it show below it, each
 * dragging on its own (board-view.tsx). A card that heads a stack is work-card.tsx with the same
 * line (card-parts.tsx).
 */
import { displayId, type BoardParent } from "@planner/core";
import { memo } from "react";
import { ItemTypeIcon } from "@/components/tool-style";
import { FocusLink } from "@/lib/details";
import { cn } from "@/lib/utils";
import { StackSummary, type StackControls } from "./card-parts";

export const StackCard = memo(function StackCard({ parent, stack, where }: { parent: BoardParent; stack: StackControls; where: string }) {
  const { item, matches } = parent;
  return (
    <div role="listitem" data-stack={item.id} className="group/card">
      <div
        title={matches ? undefined : "Not in your filters: shown for the items under it."}
        className={cn(
          "flex flex-col gap-0.5 rounded-md border border-dashed border-foreground/20 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60",
          !matches && "opacity-60",
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <ItemTypeIcon item={item} />
          <span className="shrink-0 font-medium tabular-nums">{displayId(item)}</span>
          <FocusLink
            id={item.id}
            draggable={false}
            title={item.title}
            className={cn(
              "min-w-0 truncate rounded-sm font-medium text-foreground/80 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[status=active]:text-primary",
              item.status === "done" && "line-through",
            )}
          >
            {item.title}
          </FocusLink>
        </div>
        <StackSummary item={item} stack={stack}>
          {where && <span className="truncate">{where}</span>}
        </StackSummary>
      </div>
    </div>
  );
});
