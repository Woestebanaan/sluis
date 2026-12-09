"use client";

/**
 * One Kanban board for Jira and Azure DevOps cards.
 *
 * shadcn components used:
 *   npx shadcn@latest add avatar badge button card dropdown-menu input select sonner toggle-group
 * Render <Toaster /> from "@/components/ui/sonner" once in your layout.
 */

import * as React from "react";
import { ExternalLink, MoreHorizontal, Search } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  applyMove,
  buildBoard,
  displayId,
  GROUP_BY_LABELS,
  KIND_LABELS,
  nativeLanesFor,
  planMove,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  type BoardCard,
  type BoardLane,
  type GroupBy,
  type MovePlan,
  type Placement,
  type Source,
  type UnifiedBoardConfig,
  type UnifiedColumn,
  type WorkItem,
} from "@/lib/unified-board";
import { cn } from "@/lib/utils";

const SOURCE_DOT: Record<Source, string> = {
  jira: "bg-blue-500",
  "azure-devops": "bg-teal-500",
};

type SourceFilter = "all" | Source;
type MoveCard = (card: BoardCard, columnId: string) => Promise<void>;

export interface UnifiedBoardProps {
  items: WorkItem[];
  placements: Placement[];
  config: UnifiedBoardConfig;
  /** Performs the native write, usually through your server. Throw to refuse; the card snaps back. */
  onMove: (plan: MovePlan) => Promise<void>;
  defaultGroupBy?: GroupBy;
  className?: string;
}

export function UnifiedBoard({
  items,
  placements: initialPlacements,
  config,
  onMove,
  defaultGroupBy = "lane",
  className,
}: UnifiedBoardProps) {
  const [placements, setPlacements] = React.useState(initialPlacements);
  const [groupBy, setGroupBy] = React.useState<GroupBy>(defaultGroupBy);
  const [source, setSource] = React.useState<SourceFilter>("all");
  const [query, setQuery] = React.useState("");
  const [dragging, setDragging] = React.useState<BoardCard | null>(null);
  const [pending, setPending] = React.useState<ReadonlySet<string>>(() => new Set());

  // Fresh data from the server replaces the local copy.
  React.useEffect(() => setPlacements(initialPlacements), [initialPlacements]);

  const view = React.useMemo(
    () =>
      buildBoard(items, placements, config, {
        groupBy,
        query,
        sources: source === "all" ? undefined : [source],
      }),
    [items, placements, config, groupBy, query, source],
  );

  const moveCard = React.useCallback<MoveCard>(
    async (card, columnId) => {
      const result = planMove(card, columnId, config);
      if (result.kind === "noop") return;

      const id = displayId(card.item);
      if (result.kind === "blocked") {
        toast.error(`${id} can't move there`, { description: result.reason });
        return;
      }

      const { plan } = result;
      const target = config.columns.find((c) => c.id === columnId)?.title ?? columnId;

      // Optimistic: move the card now, put it back if the tool refuses.
      setPlacements((current) => applyMove(current, plan.itemId, plan.boardId, plan.toColumn));
      setPending((current) => new Set(current).add(plan.itemId));
      try {
        await onMove(plan);
        toast.success(`${id} moved to ${target}`, {
          description: `${card.board.name}: ${plan.fromColumn} → ${plan.toColumn}`,
        });
      } catch (error) {
        setPlacements((current) => applyMove(current, plan.itemId, plan.boardId, plan.fromColumn));
        toast.error(`${id} didn't move`, {
          description: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setPending((current) => {
          const next = new Set(current);
          next.delete(plan.itemId);
          return next;
        });
      }
    },
    [config, onMove],
  );

  const showLanes = groupBy !== "none";

  return (
    <div className={cn("flex min-w-0 flex-col gap-4", className)}>
      <BoardToolbar
        query={query}
        onQueryChange={setQuery}
        source={source}
        onSourceChange={setSource}
        groupBy={groupBy}
        onGroupByChange={setGroupBy}
      />

      {view.unmapped.length > 0 && (
        <p role="status" className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {view.unmapped.length === 1 ? "1 card is" : `${view.unmapped.length} cards are`} hidden because
          their column has no mapping:{" "}
          {view.unmapped.map(({ item, placement }) => `${displayId(item)} (${placement.column})`).join(", ")}. Add
          the column to columnMap or give it a status category.
        </p>
      )}

      <div className="overflow-x-auto pb-2">
        <div
          className="grid gap-x-3 gap-y-2"
          style={{ gridTemplateColumns: `repeat(${view.columns.length}, minmax(16rem, 1fr))` }}
        >
          {view.columns.map((column) => (
            <ColumnHeader key={column.id} column={column} total={view.totals[column.id] ?? 0} />
          ))}

          {view.lanes.map((lane) => (
            <React.Fragment key={lane.key}>
              {showLanes && <LaneHeader lane={lane} groupBy={groupBy} config={config} />}
              {view.columns.map((column) => (
                <BoardCell
                  key={column.id}
                  lane={lane}
                  column={column}
                  columns={view.columns}
                  dragging={dragging}
                  pending={pending}
                  onDragStart={setDragging}
                  onDragEnd={() => setDragging(null)}
                  onMove={moveCard}
                />
              ))}
            </React.Fragment>
          ))}
        </div>

        {view.lanes.length === 0 && (
          <p className="px-1 py-10 text-center text-sm text-muted-foreground">
            No cards match these filters. Clear the search or show all tools.
          </p>
        )}
      </div>
    </div>
  );
}

function BoardToolbar(props: {
  query: string;
  onQueryChange: (query: string) => void;
  source: SourceFilter;
  onSourceChange: (source: SourceFilter) => void;
  groupBy: GroupBy;
  onGroupByChange: (groupBy: GroupBy) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-64">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="board-search"
          type="search"
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          placeholder="Search by title or ID"
          aria-label="Search cards"
          className="pl-8"
        />
      </div>

      <ToggleGroup
        type="single"
        variant="outline"
        value={props.source}
        onValueChange={(value: string) => value && props.onSourceChange(value as SourceFilter)}
        aria-label="Show cards from"
      >
        <ToggleGroupItem value="all" className="px-3">
          All
        </ToggleGroupItem>
        {(Object.keys(SOURCE_LABELS) as Source[]).map((system) => (
          <ToggleGroupItem key={system} value={system} className="gap-2 px-3">
            <span aria-hidden className={cn("size-2 rounded-full", SOURCE_DOT[system])} />
            {SOURCE_LABELS[system]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="flex items-center gap-2 sm:ml-auto">
        <label htmlFor="board-group-by" className="text-sm text-muted-foreground">
          Lanes
        </label>
        <Select value={props.groupBy} onValueChange={(value: string) => props.onGroupByChange(value as GroupBy)}>
          <SelectTrigger id="board-group-by" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(GROUP_BY_LABELS) as GroupBy[]).map((key) => (
              <SelectItem key={key} value={key}>
                {GROUP_BY_LABELS[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function ColumnHeader({ column, total }: { column: UnifiedColumn; total: number }) {
  const overLimit = column.wipLimit !== undefined && total > column.wipLimit;
  return (
    <div className="flex items-center gap-2 px-1">
      <h3 className="text-sm font-medium">{column.title}</h3>
      <Badge
        variant={overLimit ? "destructive" : "secondary"}
        className="tabular-nums"
        title={column.wipLimit ? `Work in progress limit: ${column.wipLimit}, counted across both tools` : undefined}
      >
        {column.wipLimit ? `${total} / ${column.wipLimit}` : total}
      </Badge>
    </div>
  );
}

function LaneHeader({ lane, groupBy, config }: { lane: BoardLane; groupBy: GroupBy; config: UnifiedBoardConfig }) {
  // In mapped-lane mode, show which native lanes were merged into this one.
  const sources = groupBy === "lane" ? nativeLanesFor(config, lane.label) : [];
  return (
    <div className="col-span-full pt-3">
      <div className="sticky left-0 flex w-fit max-w-[calc(100vw-2rem)] flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
        <span className="font-medium">{lane.label}</span>
        <span className="text-muted-foreground tabular-nums">{lane.count}</span>
        {sources.length > 0 && (
          <span className="text-xs text-muted-foreground">
            from {sources.map((s) => `${s.board.name} › ${s.lane}`).join(", ")}
          </span>
        )}
      </div>
    </div>
  );
}

function BoardCell(props: {
  lane: BoardLane;
  column: UnifiedColumn;
  columns: UnifiedColumn[];
  dragging: BoardCard | null;
  pending: ReadonlySet<string>;
  onDragStart: (card: BoardCard) => void;
  onDragEnd: () => void;
  onMove: MoveCard;
}) {
  const { lane, column, dragging } = props;
  const [over, setOver] = React.useState(false);

  // Lanes are derived from fields (or the tools' own lane queries), so a drop only changes the column.
  const accepts = dragging !== null && dragging.laneKey === lane.key && dragging.columnId !== column.id;
  const otherLane = dragging !== null && dragging.laneKey !== lane.key;

  return (
    <div
      role="list"
      aria-label={`${column.title}, ${lane.label}`}
      onDragOver={(event) => {
        if (!accepts) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        // The optimistic move re-mounts the card elsewhere, so its dragend never reaches React. Clear here.
        props.onDragEnd();
        if (accepts && dragging) void props.onMove(dragging, column.id);
      }}
      className={cn(
        "flex min-h-28 flex-col gap-2 rounded-lg border border-transparent bg-muted/50 p-2 transition-[background-color,border-color,opacity]",
        accepts && "border-dashed border-border",
        over && "border-ring bg-accent",
        otherLane && "opacity-40",
      )}
    >
      {lane.cells[column.id].map((card) => (
        <WorkCard
          key={card.item.id}
          card={card}
          columns={props.columns}
          pending={props.pending.has(card.item.id)}
          onDragStart={props.onDragStart}
          onDragEnd={props.onDragEnd}
          onMove={props.onMove}
        />
      ))}
    </div>
  );
}

function WorkCard(props: {
  card: BoardCard;
  columns: UnifiedColumn[];
  pending: boolean;
  onDragStart: (card: BoardCard) => void;
  onDragEnd: () => void;
  onMove: MoveCard;
}) {
  const { card, pending } = props;
  const { item, placement, board } = card;

  return (
    <Card
      role="listitem"
      draggable={!pending}
      aria-busy={pending}
      onDragStart={(event: React.DragEvent<HTMLDivElement>) => {
        event.dataTransfer.setData("text/plain", item.id);
        event.dataTransfer.effectAllowed = "move";
        props.onDragStart(card);
      }}
      onDragEnd={props.onDragEnd}
      className={cn(
        "cursor-grab gap-2 py-3 shadow-xs active:cursor-grabbing",
        pending && "cursor-progress opacity-60",
      )}
    >
      <CardHeader className="gap-2 px-3">
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="font-mono" title={SOURCE_LABELS[item.source.system]}>
            <span aria-hidden className={cn("size-1.5 rounded-full", SOURCE_DOT[item.source.system])} />
            {displayId(item)}
          </Badge>
          <Badge variant="secondary">{KIND_LABELS[item.kind]}</Badge>
          <CardMenu card={card} columns={props.columns} onMove={props.onMove} />
        </div>
        <CardTitle className="text-sm leading-snug font-medium">{item.title}</CardTitle>
      </CardHeader>

      <CardContent className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
        {item.priority && (
          <span
            className={cn("font-mono tabular-nums", item.priority === 1 && "font-medium text-destructive")}
            title={`Priority: ${PRIORITY_LABELS[item.priority]}`}
          >
            P{item.priority}
          </span>
        )}
        <span className="truncate" title={`Column on ${board.name}`}>
          {placement.column}
        </span>
        {item.assignee ? (
          <Avatar className="ml-auto size-6" title={item.assignee.name}>
            {item.assignee.avatarUrl && <AvatarImage src={item.assignee.avatarUrl} alt="" />}
            <AvatarFallback className="text-[10px]">{initials(item.assignee.name)}</AvatarFallback>
          </Avatar>
        ) : (
          <span className="ml-auto">Unassigned</span>
        )}
      </CardContent>
    </Card>
  );
}

function CardMenu({ card, columns, onMove }: { card: BoardCard; columns: UnifiedColumn[]; onMove: MoveCard }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-6 text-muted-foreground"
          aria-label={`Actions for ${displayId(card.item)}`}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        {columns.map((column) => (
          <DropdownMenuItem
            key={column.id}
            disabled={column.id === card.columnId}
            onSelect={() => void onMove(card, column.id)}
          >
            {column.title}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={card.item.source.url} target="_blank" rel="noreferrer">
            <ExternalLink />
            Open in {SOURCE_LABELS[card.item.source.system]}
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}
