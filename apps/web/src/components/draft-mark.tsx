/**
 * How a view shows drafts unless the Filter menu's Drafts is at Hide (PLAN.md section 15): a
 * "Draft" badge on draft items, and on items drafts change, which fields. Ghost cards on the board and
 * dashed outlines come from the views themselves, with draftClasses. A draft item opens in
 * the details like any item, with Apply and Discard.
 */
import { displayId, isTempId, type ViewItem, type WorkItem } from "@planner/core";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type DraftMark = NonNullable<ViewItem["draft"]>;

/** The draft mark an item carries in a view with drafts on. */
export const draftOf = (item: object): DraftMark | undefined => (item as ViewItem).draft;

/** "SHOP-14" or "#1207", or "New" for a draft item, which has no id in the tool yet. */
export const shownId = (item: WorkItem): string => (isTempId(item.id) ? "New" : displayId(item));

/**
 * An item's id on one line, where a card has only so much room. A GitHub issue's is long
 * ("kaas-rs/kaas-consumer-canary#1024"): its repository gives way first and its number stays,
 * with the whole of it on hover.
 */
export function ShownId({ item, className }: { item: WorkItem; className?: string }) {
  const id = shownId(item);
  const number = id.lastIndexOf("#");
  if (number <= 0) return <span className={cn("shrink-0 whitespace-nowrap", className)}>{id}</span>;
  return (
    <span className={cn("flex min-w-0 whitespace-nowrap", className)} title={id}>
      <span className="truncate">{id.slice(0, number)}</span>
      <span className="shrink-0">{id.slice(number)}</span>
    </span>
  );
}

const FIELD_WORDS: Record<DraftMark["changed"][number], string> = {
  title: "title",
  description: "description",
  type: "type",
  state: "state",
  assigneeId: "assignee",
  priority: "priority",
  sprintId: "sprint",
  labels: "labels",
  points: "points",
  parentId: "parent",
  startDate: "start date",
  endDate: "end date",
  column: "column",
  rank: "order",
};

/** "Draft: state, assignee", or "New in a draft", or "Drafted to delete". */
function draftWords(mark: DraftMark): string {
  if (mark.isNew) return "A draft item: it isn't in the tool yet";
  if (mark.pendingDelete) return "A draft deletes it";
  return mark.changed.length > 0 ? `Drafts change its ${mark.changed.map((field) => FIELD_WORDS[field]).join(", ")}` : "Has drafts";
}

/** The orange dashed line around what a draft changes or makes: board cards, graph nodes, drafts that wait. */
export const DRAFT_OUTLINE = "outline-2 outline-offset-2 outline-dashed outline-amber-500/80";

/** Dashed and faded for draft items and ghosts, dashed for items drafts change. */
export function draftClasses(mark: DraftMark | undefined, { ghost = false } = {}): string {
  if (!mark) return "";
  return cn(
    DRAFT_OUTLINE,
    (ghost || mark.isNew) && "opacity-70",
    mark.pendingDelete && "opacity-60 line-through decoration-muted-foreground",
  );
}

export function DraftBadge({ mark, className }: { mark: DraftMark | undefined; className?: string }) {
  if (!mark) return null;
  return (
    <Badge
      variant="outline"
      title={draftWords(mark)}
      className={cn("border-dashed border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200", className)}
    >
      {mark.isNew ? "Draft" : mark.pendingDelete ? "Delete" : "Drafted"}
    </Badge>
  );
}
