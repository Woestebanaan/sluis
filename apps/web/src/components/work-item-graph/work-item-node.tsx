/**
 * The cards on the canvas. An Azure DevOps item looks like an Azure Boards card (a
 * stripe in its type's color, the type icon and #id, a state dot) and a Jira item like
 * a Jira card (summary first, the square type icon and key below it, a status
 * lozenge and a points pill). Tags (M17) fit in the fixed height: at most two chips and
 * "+N", in place of the assignee's name on Azure DevOps cards and beside the children's
 * progress on Jira's. A + on the card, shown on hover, opens the New item dialog for an item
 * under it, when something can go under it.
 *
 * With filters, the chip on a card's side says how many of its children match and how many it
 * has ("3/40", "0/40"), and a card that shows as an exception has an "Also showing" badge
 * (PLAN.md M21).
 */
import { displayId, SOURCE_LABELS, type WorkItem } from "@planner/core";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { cn } from "cn";
import { ChevronRight, Eye, Loader2, Minus, MoreHorizontal, Plus } from "lucide-react";
import { memo, type CSSProperties, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import { useWorkItemGraph } from "./graph-context";
import { TagChips } from "@/components/tag-chips";
import { NODE_HEIGHT, NODE_WIDTH, type GroupFlowNode, type MoreCardsFlowNode, type WorkItemFlowNode, type WorkItemNodeData } from "./layout";
import { initials, itemTypeStyle, ItemTypeIcon, StateBadge, TOOL_LOOK, TypeIcon, type ToolLook } from "@/components/tool-style";
import { DraftBadge, draftClasses, draftOf, ShownId, shownId } from "@/components/draft-mark";
import { useTellsToolsApart } from "@/lib/tools-in-use";

/** Feedback while dragging and saving. React Flow puts `draggable` and `dragging` classes on the card's wrapper. */
function interactionClasses(data: { dropState: "valid" | "invalid" | null; saving?: boolean }) {
  return cn(
    "[.draggable_&]:cursor-grab [.dragging_&]:cursor-grabbing [.dragging_&]:shadow-xl",
    data.saving && "animate-pulse",
    data.dropState === "valid" && "ring-2 ring-emerald-500 ring-offset-2 ring-offset-background",
    data.dropState === "invalid" && "ring-2 ring-destructive ring-offset-2 ring-offset-background",
  );
}

function CardShell({ data, selected, className, style, children }: {
  data: WorkItemNodeData;
  selected: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const { item } = data;
  const mark = draftOf(item);
  return (
    <div
      data-node={item.id}
      data-draft={mark ? "" : undefined}
      role="group"
      data-also={data.also ? "" : undefined}
      aria-label={`${mark?.isNew ? "Draft " : ""}${item.source.type} ${mark?.isNew ? "" : displayId(item)} in ${SOURCE_LABELS[item.source.system]}${data.dimmed ? ", doesn't match the filters" : data.also ? ", doesn't match the filters, showing anyway" : ""}`}
      title={data.dimmed ? "Doesn't match the filters. It's here for what's under it." : undefined}
      className={cn(
        "group/node relative bg-card text-card-foreground",
        item.status === "done" && "opacity-75",
        // Shown for a match below it, not for itself.
        data.dimmed && "opacity-50 saturate-50",
        selected && "ring-2 ring-ring",
        data.highlighted && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        interactionClasses(data),
        draftClasses(mark),
        className,
      )}
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT, ...style }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      {mark && <DraftBadge mark={mark} className="absolute -top-2.5 left-2 z-10 h-5 px-1.5 text-[10px]" />}
      {data.also && (
        <span
          className="absolute -top-2.5 right-4 z-10 flex h-5 items-center gap-1 rounded-full border bg-background px-1.5 text-[10px] font-medium text-muted-foreground"
          title="Doesn't match the filters. Showing it anyway: it's under “Also showing” in the filter bar."
        >
          <Eye aria-hidden className="size-3" />
          Also showing
        </span>
      )}
      {children}
      <ExpandChip
        count={data.childCount}
        total={data.filtered ? data.childTotal : undefined}
        expanded={data.expanded}
        label={
          data.filtered
            ? data.childCount === 0
              ? `the ${data.childTotal} ${data.childTotal === 1 ? "child" : "children"} of ${displayId(item)}, which ${data.childTotal === 1 ? "doesn't" : "don't"} match the filters`
              : `${data.childCount} of ${data.childTotal} children of ${displayId(item)} that match`
            : `${data.childCount} ${data.childCount === 1 ? "child" : "children"} of ${displayId(item)}`
        }
        onToggle={() => data.onToggle(item.id)}
      />
      <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
    </div>
  );
}

/**
 * The title opens the details. A button, so the keyboard can get there too. Its two lines are
 * the text's own, inside the button: WebKit, the desktop app's window on a Mac and Linux, cuts
 * no lines on a button itself, and a long title then ran out of the card over the one below.
 */
function Title({ item, className }: { item: WorkItem; className?: string }) {
  const graph = useWorkItemGraph();
  return (
    <button
      type="button"
      title={item.title}
      className={cn(
        "block max-h-[2.75em] overflow-hidden rounded-sm pr-2 text-left text-sm leading-snug font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        item.status === "done" && TOOL_LOOK[item.source.system] === "flat" && "text-muted-foreground",
        className,
      )}
      onClick={(event) => {
        // The click is handled here, so React Flow's node click doesn't open it a second time.
        event.stopPropagation();
        graph?.onOpen(item.id);
      }}
    >
      <span className="line-clamp-2">{item.title}</span>
    </button>
  );
}

/** Shows only on hover or focus where the device can hover; always on touch screens. */
const revealOnHover = "opacity-0 group-hover/node:opacity-100 group-focus-within/node:opacity-100 [@media(hover:none)]:opacity-100";

/** The + that opens the New item dialog for an item under this one. Nothing shows when nothing can go under it. */
function AddChildButton({ item, className }: { item: WorkItem; className?: string }) {
  const graph = useWorkItemGraph();
  if (!graph?.canAddChild(item)) return null;
  return (
    <button
      type="button"
      // nodrag/nopan: the button doesn't start a drag or a pan. stopPropagation: no node click.
      className={cn(
        "nodrag nopan flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground",
        "hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        graph.onAddChild(item);
      }}
      aria-label={`New item under ${displayId(item)}`}
      title="New item under this one"
    >
      <Plus className="size-3.5" />
    </button>
  );
}

function Rollup({ rollup }: { rollup: { done: number; total: number } }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5" title={`${rollup.done} of ${rollup.total} children done`}>
      <Progress value={(rollup.done / rollup.total) * 100} className="h-1.5 w-12" />
      <span className="tabular-nums">
        {rollup.done}/{rollup.total}
      </span>
    </span>
  );
}

function AzureDevOpsCard({ data, selected }: { data: WorkItemNodeData; selected: boolean }) {
  const { item, rollup } = data;
  return (
    <CardShell data={data} selected={selected} className="rounded-md border border-l-4 shadow-sm" style={{ borderLeftColor: itemTypeStyle(item).color }}>
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ItemTypeIcon item={item} />
          <span className="truncate">{item.source.type}</span>
          <span className="font-medium text-foreground tabular-nums">{shownId(item)}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <AddChildButton item={item} className={revealOnHover} />
            <StateBadge item={item} />
          </span>
        </div>
        <Title item={item} />
        <div className="mt-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Avatar className="size-5" title={item.assignee?.name ?? "Unassigned"}>
            <AvatarFallback className="text-[9px] font-medium">{item.assignee ? initials(item.assignee.name) : "?"}</AvatarFallback>
          </Avatar>
          {/* A node has no room for another line: tags take the name's place, which the avatar still says on hover. */}
          {item.labels.length > 0 ? (
            <TagChips labels={item.labels} source={item.source.system} project={item.source.project} max={2} />
          ) : (
            <span className="min-w-0 truncate">{item.assignee?.name ?? "Unassigned"}</span>
          )}
          <span className="ml-auto flex shrink-0 items-center">
            {rollup ? (
              <Rollup rollup={rollup} />
            ) : item.estimate?.remainingHours !== undefined ? (
              <span className="tabular-nums">{item.estimate.remainingHours} h left</span>
            ) : item.estimate?.points !== undefined ? (
              <span className="tabular-nums">{item.estimate.points} pts</span>
            ) : null}
          </span>
        </div>
      </div>
    </CardShell>
  );
}

function JiraCard({ data, selected }: { data: WorkItemNodeData; selected: boolean }) {
  const { item, rollup } = data;
  return (
    <CardShell data={data} selected={selected} className="rounded-md border shadow-[0_1px_1px_rgba(9,30,66,0.25),0_0_1px_rgba(9,30,66,0.31)]">
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-start gap-1">
          <Title item={item} className="min-w-0 flex-1" />
          <AddChildButton item={item} className={cn("mt-0.5", revealOnHover)} />
        </div>
        {(rollup || item.labels.length > 0) && (
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {rollup && <Rollup rollup={rollup} />}
            <TagChips labels={item.labels} source={item.source.system} project={item.source.project} max={2} />
          </div>
        )}
        <div className="mt-auto flex items-center gap-1.5 text-xs">
          <ItemTypeIcon item={item} />
          <ShownId item={item} className={cn("font-medium text-muted-foreground", item.status === "done" && "line-through")} />
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            <StateBadge item={item} />
            {item.estimate?.points !== undefined && (
              <span className="rounded-full bg-muted px-1.5 text-[11px] leading-4 font-semibold text-muted-foreground tabular-nums" title="Story points">
                {item.estimate.points}
              </span>
            )}
            <Avatar className="size-6" title={item.assignee?.name ?? "Unassigned"}>
              <AvatarFallback className="text-[10px] font-medium">{item.assignee ? initials(item.assignee.name) : "?"}</AvatarFallback>
            </Avatar>
          </span>
        </div>
      </div>
    </CardShell>
  );
}

const CARDS: Record<ToolLook, (props: { data: WorkItemNodeData; selected: boolean }) => React.ReactNode> = { flat: JiraCard, edged: AzureDevOpsCard };

export const WorkItemNode = memo(function WorkItemNode({ data, selected }: NodeProps<WorkItemFlowNode>) {
  const Card = CARDS[TOOL_LOOK[data.item.source.system]];
  return <Card data={data} selected={selected} />;
});

/** "Bugs without a parent": a dashed card that holds one tool's items of one kind that have no parent. */
export const WorkItemGroupNode = memo(function WorkItemGroupNode({ data }: NodeProps<GroupFlowNode>) {
  const { group, rollup } = data;
  const open = rollup ? rollup.total - rollup.done : 0;
  // Whose the group is, while more than one tool has one (PLAN.md M40, part 2).
  const tellsApart = useTellsToolsApart();
  return (
    <div
      data-group={group.id}
      className={cn("relative rounded-md border border-dashed border-muted-foreground/40 bg-muted/60 text-card-foreground", interactionClasses(data))}
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <TypeIcon system={group.system} type={group.type} kind={group.kind} />
          <span>{tellsApart ? `${SOURCE_LABELS[group.system]}, no parent` : "No parent"}</span>
        </div>
        <p className="pr-2 text-sm leading-snug font-medium">{group.title}</p>
        <div className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{open} open</span>
          {rollup && <Rollup rollup={rollup} />}
        </div>
      </div>
      <ExpandChip
        count={data.childCount}
        total={data.filtered ? data.childTotal : undefined}
        expanded={data.expanded}
        label={data.filtered ? `${group.title.toLowerCase()} that match (${data.childCount} of ${data.childTotal})` : `${group.title.toLowerCase()} (${data.childCount})`}
        onToggle={() => data.onToggle(group.id)}
      />
      <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
    </div>
  );
});

/**
 * `label` says what opens: "4 children of #140", "bugs without a parent (2)". With filters, "3/40": 3 of 40 match.
 * "0/40": none match; opening it shows them anyway, as exceptions (the graph's toggle).
 */
function ExpandChip({ count, total, expanded, label, onToggle }: { count: number; total?: number | undefined; expanded: boolean; label: string; onToggle: () => void }) {
  const noneMatch = count === 0 && total !== undefined && total > 0;
  if (count === 0 && !noneMatch) return null;
  // Nothing shows under it yet, whatever "expanded" says.
  const open = expanded && !noneMatch;
  return (
    <button
      type="button"
      // nodrag/nopan: clicking the chip doesn't drag the card or pan the canvas.
      className={cn(
        "nodrag nopan absolute top-1/2 -right-3 z-10 flex h-6 min-w-6 -translate-y-1/2 items-center justify-center gap-0.5 rounded-full border bg-background px-1.5 text-[11px] font-medium text-foreground tabular-nums shadow-sm",
        "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
      )}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      aria-expanded={open}
      aria-label={noneMatch ? `Show ${label}` : `${open ? "Collapse" : "Expand"} ${label}`}
      title={
        noneMatch
          ? `None of the ${total.toLocaleString()} match the filters. Open to show them anyway.`
          : total !== undefined
            ? `${count.toLocaleString()} of ${total.toLocaleString()} match`
            : undefined
      }
    >
      {open ? (
        <Minus className="size-3" />
      ) : (
        <>
          {total !== undefined ? `${count.toLocaleString()}/${total.toLocaleString()}` : count.toLocaleString()}
          <ChevronRight className="size-3" />
        </>
      )}
    </button>
  );
}

/**
 * Cards of a level the graph hasn't loaded yet: a click loads the next page of them. Or, with
 * filters, the children the filters leave out (`gap.rest`): a click shows them as exceptions.
 */
export const MoreCardsNode = memo(function MoreCardsNode({ data }: NodeProps<MoreCardsFlowNode>) {
  const { gap, loading } = data;
  if (gap.rest) {
    const label = `Show ${gap.count.toLocaleString()} that ${gap.count === 1 ? "doesn't" : "don't"} match`;
    return (
      <div data-more={gap.id} className="flex items-center justify-center" style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}>
        <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
        <button
          type="button"
          className={cn(
            "nodrag nopan flex h-14 w-full items-center justify-center gap-2 rounded-md border border-dashed border-muted-foreground/40 bg-muted/40 px-3 text-sm text-muted-foreground",
            "hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          )}
          onClick={(event) => {
            event.stopPropagation();
            data.onLoad(gap.id);
          }}
          title="The filters leave these out. Showing them adds them under “Also showing” in the filter bar."
        >
          <Eye aria-hidden className="size-4" />
          <span>{label}</span>
        </button>
      </div>
    );
  }
  const label = loading ? "Loading…" : `Show ${Math.min(gap.count, 50).toLocaleString()} more`;
  return (
    <div data-more={gap.id} className="flex items-center justify-center" style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}>
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      <button
        type="button"
        disabled={loading}
        className={cn(
          "nodrag nopan flex h-14 w-full items-center justify-center gap-2 rounded-md border border-dashed border-muted-foreground/40 bg-muted/40 px-3 text-sm text-muted-foreground",
          "hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default",
        )}
        onClick={(event) => {
          event.stopPropagation();
          data.onLoad(gap.id);
        }}
        aria-label={loading ? `Loading ${gap.count.toLocaleString()} more cards` : `${label} of ${gap.count.toLocaleString()} not loaded`}
      >
        {loading ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
        <span>{label}</span>
        {!loading && <span className="tabular-nums">of {gap.count.toLocaleString()}</span>}
      </button>
    </div>
  );
});
