/**
 * A board card (PLAN.md section 15). It looks like it does on the graph, and so like its own
 * tool's. Dragging is drag.ts's and board-view.tsx's; this is only what a card shows. A tagged
 * card has its tags on one line under the title (M17). A card with cards below it in its column
 * heads their stack (`stack`): the line along its bottom opens the stack, and a click anywhere else
 * shows it in the details, as on any card.
 * The top of a stack that isn't a card in the column is stack-card.tsx.
 */
import { displayId, PRIORITY_LABELS, type BoardCard, type WorkItem } from "@planner/core";
import { GripVertical } from "lucide-react";
import { memo } from "react";
import { DraftBadge, draftClasses, draftOf, shownId } from "@/components/draft-mark";
import { TagChips } from "@/components/tag-chips";
import { initials, ItemTypeIcon, itemTypeStyle, StateBadge, TOOL_LOOK } from "@/components/tool-style";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { FocusLink } from "@/lib/details";
import { cn } from "@/lib/utils";
import { cardHover, edgesRoom, OpenInTool, revealOnHover, StackEdges, StackSummary, type StackControls } from "./card-parts";

/** A drag ends with a pointerup on the card, which would also count as a click on its link. */
let ignoreClicksUntil = 0;
export const ignoreClicksForAMoment = () => {
  ignoreClicksUntil = Date.now() + 300;
};
const clicksIgnored = () => Date.now() < ignoreClicksUntil;

/**
 * The keyboard's way to drag, at the card's left edge, and what a screen reader hears as the
 * draggable part. The mouse and touch drag the whole card (drag.ts); the keyboard only from
 * here, so Enter on the title still opens it.
 */
function DragHandle({ item, handleRef }: { item: WorkItem; handleRef: (element: Element | null) => void }) {
  return (
    <button
      type="button"
      ref={handleRef}
      data-drag-handle=""
      aria-label={`Move ${displayId(item)}. Space to pick up, arrow keys to move, Space to drop.`}
      className={cn(
        "absolute top-1/2 left-0 z-10 -translate-y-1/2 cursor-grab rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        revealOnHover,
      )}
    >
      <GripVertical className="size-3" />
    </button>
  );
}

function Priority({ item }: { item: WorkItem }) {
  if (!item.priority) return null;
  return (
    <span className={cn("font-mono tabular-nums", item.priority === 1 && "font-medium text-destructive")} title={`Priority: ${PRIORITY_LABELS[item.priority]}`}>
      P{item.priority}
    </span>
  );
}

/**
 * A card looks like it does on the graph, and so like its own tool's: Azure DevOps with a
 * stripe in its type's color, the type and #id above the title and a state dot; Jira with
 * the summary first, then the type icon and key, a status lozenge, points and the avatar.
 */
export const WorkCard = memo(function WorkCard({
  card,
  handleRef,
  overlay,
  ghost,
  stack,
}: {
  card: BoardCard;
  handleRef?: (element: Element | null) => void;
  overlay?: boolean;
  ghost?: string;
  /** It heads a stack of the cards below it in its column. */
  stack?: StackControls | undefined;
}) {
  const { item, board } = card;
  const mark = draftOf(item);
  // A real card stays where the tool has it; its ghost shows where a draft takes it.
  const moving = !ghost && mark && !mark.isNew && (mark.changed.includes("column") || mark.changed.includes("state"));
  const flat = TOOL_LOOK[item.source.system] === "flat";
  const id = shownId(item);

  const title = (
    <FocusLink
      id={item.id}
      draggable={false}
      title={item.title}
      className={cn(
        "line-clamp-2 text-sm leading-snug font-medium outline-none hover:underline",
        item.status === "done" && flat && "text-muted-foreground",
        // The whole card is the link, with the handle and the tool's link above it. The selected item's link is active, and rings the card.
        "after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 data-[status=active]:after:ring-2 data-[status=active]:after:ring-primary",
      )}
    >
      {item.title}
    </FocusLink>
  );
  const avatar = (size: string) => (
    <Avatar className={size} title={item.assignee?.name ?? "Unassigned"}>
      <AvatarFallback className="text-[10px] font-medium">{item.assignee ? initials(item.assignee.name) : "?"}</AvatarFallback>
    </Avatar>
  );
  const tags = item.labels.length > 0 && <TagChips labels={item.labels} source={item.source.system} project={item.source.project} max={2} />;
  const moved = moving && <p className="text-xs text-amber-700 dark:text-amber-400" title={`Column on ${board.name}: ${card.placement.column}`}>Waiting: a draft moves it</p>;

  const body = (
    <div
      role="listitem"
      data-card={overlay || ghost ? undefined : item.id}
      data-ghost={ghost ? item.id : undefined}
      aria-label={ghost ? `${mark?.isNew ? "Draft item" : `Where a draft puts ${displayId(item)}`}: ${item.title}` : undefined}
      onClickCapture={(event) => {
        if (clicksIgnored()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={cn(
        "group/card relative flex flex-col gap-1.5 rounded-md border bg-card px-3 py-2.5 text-card-foreground transition-colors",
        cardHover,
        flat ? "shadow-[0_1px_1px_rgba(9,30,66,0.25),0_0_1px_rgba(9,30,66,0.31)]" : "border-l-4 shadow-sm",
        item.status === "done" && "opacity-75",
        overlay && "cursor-grabbing shadow-lg ring-1 ring-ring/30",
        stack?.open && "ring-1 ring-ring/20",
        draftClasses(ghost ? mark : moving ? undefined : mark, { ghost: Boolean(ghost) }),
      )}
      style={flat ? undefined : { borderLeftColor: itemTypeStyle(item).color }}
    >
      {handleRef && <DragHandle item={item} handleRef={handleRef} />}
      {(ghost || !moving) && <DraftBadge mark={mark} className="absolute -top-2.5 right-2 z-10 h-5 px-1.5 text-[10px]" />}
      {flat ? (
        <>
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">{title}</div>
            <OpenInTool item={item} />
          </div>
          {tags}
          {moved}
          <div className="flex items-center gap-1.5 text-xs">
            <ItemTypeIcon item={item} />
            <span className={cn("shrink-0 font-medium whitespace-nowrap text-muted-foreground", item.status === "done" && "line-through")}>{id}</span>
            <span className="ml-auto flex min-w-0 items-center gap-1">
              <span className="text-muted-foreground">
                <Priority item={item} />
              </span>
              <StateBadge item={item} />
              {item.estimate?.points !== undefined && (
                <span className="rounded-full bg-muted px-1.5 text-[11px] leading-4 font-semibold text-muted-foreground tabular-nums" title="Story points">
                  {item.estimate.points}
                </span>
              )}
              {avatar("size-5")}
            </span>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ItemTypeIcon item={item} />
            <span className="truncate">{item.source.type}</span>
            <span className="font-medium text-foreground tabular-nums">{id}</span>
            <StateBadge item={item} className="ml-auto shrink-0" />
          </div>
          {title}
          {tags}
          {moved}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {avatar("size-5")}
            <span className="min-w-0 truncate">{item.assignee?.name ?? "Unassigned"}</span>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              <OpenInTool item={item} />
              <Priority item={item} />
              {item.estimate?.remainingHours !== undefined ? (
                <span className="tabular-nums">{item.estimate.remainingHours} h left</span>
              ) : item.estimate?.points !== undefined ? (
                <span className="tabular-nums">{item.estimate.points} pts</span>
              ) : null}
            </span>
          </div>
        </>
      )}
      {stack && <StackSummary item={item} stack={stack} />}
    </div>
  );
  if (!stack) return body;
  return (
    <div data-stack={overlay || ghost ? undefined : item.id} className={cn("group/card relative", edgesRoom(stack))}>
      {!stack.open && <StackEdges count={stack.count} />}
      {body}
    </div>
  );
});
