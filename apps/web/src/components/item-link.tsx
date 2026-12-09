/** Another item in an item's details: its parent, a child, a link or a possible duplicate. */
import { STATUS_LABELS, type WorkItem } from "@planner/core";
import { cn } from "cn";
import type { ReactNode } from "react";
import { shownId } from "@/components/draft-mark";
import { ItemTypeIcon } from "@/components/tool-style";
import { FocusLink } from "@/lib/details";

const rowClass =
  "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * The item in its tool's style; it opens in the details. `detail` null leaves out the second
 * line. `struck`: a draft takes it away, such as a link a draft removes.
 */
export function ItemLink({ item, detail, badge, action, struck = false }: { item: WorkItem; detail?: string | null; badge?: ReactNode; action?: ReactNode; struck?: boolean }) {
  const link = (
    <FocusLink id={item.id} className={rowClass}>
      <ItemTypeIcon item={item} className="mt-0.5" />
      <span className={cn("flex min-w-0 flex-1 flex-col", struck && "text-muted-foreground line-through")}>
        <span>
          <span className="font-mono text-xs text-muted-foreground">{shownId(item)}</span> {item.title}
        </span>
        {detail !== null && <span className="text-xs text-muted-foreground">{detail ?? STATUS_LABELS[item.status]}</span>}
      </span>
      {badge}
    </FocusLink>
  );
  return action ? (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{link}</div>
      {action}
    </div>
  ) : (
    link
  );
}
