/**
 * The list (PLAN.md section 15, milestone 12): sorted and grouped by the api over every
 * matching item, a page at a time (use-list.ts), with TanStack Table for its columns and
 * TanStack Virtual so only the rows on screen exist in the page, in shadcn's table styling.
 * Sort, grouping and columns live in the URL. Title, state, assignee and points edit in
 * place (list-cells.tsx). How many items match, Group by and Columns are on the filter bar's
 * line, where every view's own tools are (components/view-tools.tsx); grouped, Collapse and
 * Expand all groups follow them, and Go to the selected item comes last, grouped or not: the api
 * says where its row is (POST /api/list/reveal), the list opens its group, loads up to it and
 * scrolls there.
 */
import {
  displayId,
  displayIdOf,
  KIND_LABELS,
  LIST_FIELDS,
  LIST_GROUP_FIELDS,
  LIST_PAGE,
  LIST_RANK_LIMIT,
  externalIdOf,
  LIST_ROW_LIMIT,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type ListField,
  type ListGroup,
  type ListGroupField,
  type ListPageRequest,
  type ListSort,
  type Source,
  type WorkItem,
} from "@planner/core";
import {
  columnGroupingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  FlexRender,
  rowExpandingFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type Row,
  type SortingState,
  type Updater,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns3, FoldVertical, UnfoldVertical } from "lucide-react";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { DraftBadge, draftOf, shownId } from "@/components/draft-mark";
import { AssigneeCell, ListEditingProvider, PointsCell, StateCell, TitleCell } from "@/components/list/list-cells";
import { RequestProblem } from "@/components/problem-notice";
import { TagChips } from "@/components/tag-chips";
import { GoToSelected, ToolButton, ViewCount, ViewTools } from "@/components/view-tools";
import { ItemTypeIcon } from "@/components/tool-style";
import { useList } from "@/components/list/use-list";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { dayDate, errorMessage, shortDate } from "@/lib/format";
import { GOAL_PAGES, pageToReach } from "@/lib/go-to";
import { TagPickContext, useLabelsHeading, withTagFilter } from "@/lib/tags";
import { useSprintHeading, useTellsToolsApart, useWhoseItem } from "@/lib/tools-in-use";
import { SOURCE_DOT } from "@/components/tool-style";
import { showsDrafts, type ListSpec } from "@/lib/view-spec";
import { cn } from "@/lib/utils";

const features = tableFeatures({
  columnGroupingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowExpandingFeature,
  rowSortingFeature,
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, datetime: sortFn_datetime, text: sortFn_text },
});

const column = createColumnHelper<typeof features, WorkItem>();
const NONE = "—";

/** An item's tags as chips; a click shows only that tag's items (PLAN.md M17). */
function TagsCell({ item }: { item: WorkItem }) {
  const pick = useContext(TagPickContext);
  if (item.labels.length === 0) return <span className="text-muted-foreground">{NONE}</span>;
  return <TagChips labels={item.labels} source={item.source.system} project={item.source.project} max={3} {...(pick ? { onPick: pick } : {})} />;
}

/** The dot that says whose an item is, while items of more than one tool can be side by side (PLAN.md M40, part 2). */
function ToolDot({ system }: { system: Source }) {
  if (!useTellsToolsApart()) return null;
  return <span aria-hidden title={SOURCE_LABELS[system]} className={cn("size-1.5 shrink-0 rounded-full", SOURCE_DOT[system])} />;
}

/** An item's kind with its type's icon; its type is in the tip, with its tool while there's more than one, and its connection while its tool has more than one. */
function KindCell({ item }: { item: WorkItem }) {
  const whose = useWhoseItem()(item);
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={`${item.source.type}${whose ? ` in ${whose}` : ""}`}>
      <ItemTypeIcon item={item} />
      <span className="truncate">{KIND_LABELS[item.kind]}</span>
    </span>
  );
}

/** A column's name where it follows the tools in use: the tools' own word for a sprint and for labels. */
function ColumnName({ id }: { id: "sprint" | "labels" }) {
  return useColumnNames()[id];
}

/** The names that follow the tools in use, by column. The other columns' names are their own (ALL_COLUMNS). */
function useColumnNames(): Record<"sprint" | "labels", string> {
  const sprint = useSprintHeading();
  const labels = useLabelsHeading();
  return useMemo(() => ({ sprint, labels }), [sprint, labels]);
}

const columns = column.columns([
  column.accessor((item) => displayId(item), {
    id: "id",
    header: "ID",
    size: 120,
    sortFn: "alphanumeric",
    enableGrouping: false,
    cell: ({ row }) => {
      const item = row.original;
      return (
        <span className="flex items-center gap-1.5 font-mono text-xs">
          <ToolDot system={item.source.system} />
          {shownId(item)}
          <DraftBadge mark={draftOf(item)} className="px-1 py-0 font-sans text-[10px]" />
        </span>
      );
    },
  }),
  // Second, after the id: the tool's own icon for the item's type, so the tool shows at a glance too.
  column.accessor((item) => KIND_LABELS[item.kind], {
    id: "kind",
    header: "Kind",
    size: 110,
    sortFn: "text",
    cell: ({ row }) => <KindCell item={row.original} />,
  }),
  column.accessor("title", {
    id: "title",
    header: "Title",
    size: 420,
    sortFn: "text",
    enableGrouping: false,
    cell: ({ row }) => <TitleCell item={row.original} />,
  }),
  column.accessor((item) => item.source.type, { id: "type", header: "Type", size: 110, sortFn: "text" }),
  column.accessor((item) => item.source.state, { id: "state", header: "State", size: 120, sortFn: "text", cell: ({ row }) => <StateCell item={row.original} /> }),
  column.accessor((item) => STATUS_LABELS[item.status], { id: "status", header: "Status", size: 110, sortFn: "text" }),
  column.accessor((item) => item.assignee?.name ?? NONE, { id: "assignee", header: "Assignee", size: 160, sortFn: "text", cell: ({ row }) => <AssigneeCell item={row.original} /> }),
  column.accessor((item) => (item.priority ? `${item.priority} ${PRIORITY_LABELS[item.priority]}` : NONE), {
    id: "priority",
    header: "Priority",
    size: 100,
    sortFn: "text",
    cell: ({ row }) => (row.original.priority ? PRIORITY_LABELS[row.original.priority] : NONE),
  }),
  column.accessor((item) => item.sprint?.name ?? NONE, { id: "sprint", header: () => <ColumnName id="sprint" />, size: 130, sortFn: "text" }),
  column.accessor((item) => item.estimate?.points ?? -1, {
    id: "points",
    header: "Points",
    size: 80,
    sortFn: "basic",
    enableGrouping: false,
    cell: ({ row }) => <PointsCell item={row.original} />,
  }),
  column.accessor((item) => item.estimate?.remainingHours ?? -1, {
    id: "remaining",
    header: "Hours left",
    size: 90,
    sortFn: "basic",
    enableGrouping: false,
    cell: ({ row }) => row.original.estimate?.remainingHours ?? NONE,
  }),
  // Planning dates (PLAN.md M20). Days sort as text.
  column.accessor((item) => item.startDate ?? "", { id: "start", header: "Start", size: 110, sortFn: "text", enableGrouping: false, cell: ({ row }) => (row.original.startDate ? dayDate(row.original.startDate) : NONE) }),
  column.accessor((item) => item.endDate ?? "", { id: "end", header: "End", size: 110, sortFn: "text", enableGrouping: false, cell: ({ row }) => (row.original.endDate ? dayDate(row.original.endDate) : NONE) }),
  column.accessor((item) => item.labels.join(", "), { id: "labels", header: () => <ColumnName id="labels" />, size: 180, sortFn: "text", enableGrouping: false, cell: ({ row }) => <TagsCell item={row.original} /> }),
  column.accessor((item) => item.source.project, { id: "project", header: "Project", size: 120, sortFn: "text" }),
  column.accessor((item) => SOURCE_LABELS[item.source.system], { id: "tool", header: "Tool", size: 110, sortFn: "text" }),
  column.accessor("parentId", { id: "parent", header: "Parent", size: 130, sortFn: "text", enableGrouping: true, cell: ({ row }) => (row.original.parentId ? externalIdOf(row.original.parentId) : NONE) }),
  column.accessor((item) => new Date(item.updatedAt), {
    id: "updated",
    header: "Updated",
    size: 110,
    sortFn: "datetime",
    enableGrouping: false,
    cell: ({ row }) => shortDate(row.original.updatedAt),
  }),
  column.accessor((item) => new Date(item.createdAt), {
    id: "created",
    header: "Created",
    size: 110,
    sortFn: "datetime",
    enableGrouping: false,
    cell: ({ row }) => shortDate(row.original.createdAt),
  }),
]);

/** Every column with its name as written here. Two are written by the tools in use instead (useColumnNames), and start as the app's own word. */
const OWN_NAMES: Record<string, string> = { sprint: "Sprint", labels: "Tags" };
const ALL_COLUMNS: { id: string; label: string }[] = columns.map((c) => ({ id: c.id as string, label: typeof c.header === "string" ? c.header : (OWN_NAMES[c.id as string] ?? (c.id as string)) }));
/** The one column that says whose an item is: not offered while one tool is in use. */
const TOOL_COLUMN = "tool";
const DEFAULT_COLUMNS = ["id", "kind", "title", "state", "assignee", "priority", "sprint", "points", "labels", "updated"];
/** Columns a list can be grouped by, in the order the menu shows them. */
const GROUP_COLUMNS = ["kind", "type", "state", "status", "assignee", "priority", "sprint", "project", "tool", "parent"];

const ROW_HEIGHT = 37;
const NO_GROUP = "none";
/**
 * Which groups are open: all but the ones flipped, or none but those. Collapsing or expanding
 * all groups reaches the ones not loaded yet too. It lasts while the page does, and while the
 * list is grouped by the same column.
 */
interface Folds {
  groupBy: string | undefined;
  closed: boolean;
  flipped: ReadonlySet<string>;
}
const allOpen = (groupBy: string | undefined): Folds => ({ groupBy, closed: false, flipped: new Set() });
const isOpen = (folds: Folds, key: string) => folds.closed === folds.flipped.has(key);
const flip = (folds: Folds, key: string): Folds => {
  const flipped = new Set(folds.flipped);
  if (flipped.has(key)) flipped.delete(key);
  else flipped.add(key);
  return { ...folds, flipped };
};

/** Where "Go to the selected item" is taking the list: the row's group (null ungrouped), and how many rows come before it there. */
interface Goal {
  itemId: string;
  group: string | null;
  index: number;
}

/**
 * One row. Scrolling re-renders the list every frame, and the rows still on screen don't need
 * to. A row only changes with its own object, which TanStack Table makes anew when data
 * changes, its place, and its columns.
 */
const ListRow = memo(function ListRow({ row, index }: { row: Row<typeof features, WorkItem>; index: number; columnsKey: string }) {
  return (
    <TableRow
      aria-rowindex={index}
      style={{ height: ROW_HEIGHT }}
      data-row={row.id}
      data-draft={draftOf(row.original) ? "" : undefined}
      // The selected item's title link is active; CSS marks its row, so rows don't render again when the selection changes.
      className={cn(
        "group/row has-[a[data-status=active]]:bg-muted",
        draftOf(row.original) && "bg-amber-50/60 dark:bg-amber-950/30",
        draftOf(row.original)?.pendingDelete && "line-through decoration-muted-foreground",
      )}
    >
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id} className="truncate py-1.5">
          <FlexRender cell={cell} />
        </TableCell>
      ))}
    </TableRow>
  );
});

function resolve<T>(updater: Updater<T>, current: T): T {
  return typeof updater === "function" ? (updater as (old: T) => T)(current) : updater;
}

/** What the list draws, in order: group headers, rows, and where more loads. */
type Entry =
  | { kind: "group"; group: ListGroup; open: boolean }
  | { kind: "row"; id: string }
  | { kind: "more"; group: string | null; after: string | null }
  | { kind: "groups"; after: string }
  | { kind: "capped" };

const isListField = (field: string): field is ListField => (LIST_FIELDS as readonly string[]).includes(field);
const isGroupField = (field: string | undefined): field is ListGroupField => field !== undefined && (LIST_GROUP_FIELDS as readonly string[]).includes(field);

export function ListView({ spec, onChange }: { spec: ListSpec; onChange: (spec: ListSpec) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const knownColumn = (id: string) => ALL_COLUMNS.some((c) => c.id === id);
  // A tag chip in a row filters the list by its tag, keeping the other filters.
  const pickTag = useCallback((tag: string) => onChange({ ...spec, query: withTagFilter(spec.query, tag) }), [spec, onChange]);

  // Column ids in the URL can be from an older version, or typed by hand. Unknown ones are ignored.
  const visible = useMemo(() => {
    const picked = spec.columns?.filter(knownColumn);
    return picked && picked.length > 0 ? picked : DEFAULT_COLUMNS;
  }, [spec.columns]);
  const sort = useMemo<ListSort>(() => (spec.sort ?? []).flatMap((s) => (isListField(s.field) ? [{ field: s.field, dir: s.dir }] : [])).slice(0, 4), [spec.sort]);
  const sorting = useMemo<SortingState>(() => sort.map((s) => ({ id: s.field, desc: s.dir === "desc" })), [sort]);
  const groupBy = isGroupField(spec.groupBy) ? spec.groupBy : undefined;
  const columnVisibility = useMemo(() => Object.fromEntries(ALL_COLUMNS.map((c) => [c.id, visible.includes(c.id) || c.id === groupBy])), [visible, groupBy]);

  const request = useMemo(() => ({ query: { ...spec.query, includeDrafts: showsDrafts(spec.query) }, sort, ...(groupBy ? { groupBy } : {}) }), [spec.query, sort, groupBy]);
  const data = useList(request);
  const { list } = data;

  // Groups start open, and open again when the list is grouped by another column.
  const [folds, setFolds] = useState<Folds>(() => allOpen(groupBy));
  if (folds.groupBy !== groupBy) setFolds(allOpen(groupBy));
  const toggle = (key: string) => setFolds((current) => flip(current, key));

  // What the list draws, top to bottom.
  const { entries, items } = useMemo(() => {
    const entries: Entry[] = [];
    const items: WorkItem[] = [];
    const addRows = (group: string | null) => {
      const loaded = data.rowsOf(group);
      if (!loaded) {
        entries.push({ kind: "more", group, after: null });
        return;
      }
      for (const row of loaded.rows) {
        entries.push({ kind: "row", id: row.id });
        items.push(row);
      }
      if (loaded.next) entries.push({ kind: "more", group, after: loaded.next });
      else if (loaded.capped) entries.push({ kind: "capped" });
    };
    if (!list) return { entries, items };
    if (!groupBy) addRows(null);
    else {
      for (const group of data.groups) {
        const open = isOpen(folds, group.key);
        entries.push({ kind: "group", group, open });
        if (open && group.count > 0) addRows(group.key);
      }
      if (data.groupsNext) entries.push({ kind: "groups", after: data.groupsNext });
    }
    return { entries, items };
    // Not `data`: useList returns a new object each render, and the virtualizer renders this on every scroll frame.
  }, [list, groupBy, data.rowsOf, data.groups, data.groupsNext, folds]);

  const table = useTable(
    {
      features,
      columns,
      data: items,
      getRowId: (item) => item.id,
      state: { sorting, columnVisibility },
      manualSorting: true,
      onSortingChange: (updater) => {
        const next = resolve(updater, sorting);
        const { sort: _sort, ...rest } = spec;
        onChange(next.length > 0 ? { ...rest, sort: next.map((s) => ({ field: s.id, dir: s.desc ? "desc" : "asc" })) } : rest);
      },
      enableMultiSort: true,
    },
    (state) => state,
  );
  const rowsById = useMemo(() => new Map(table.getRowModel().rows.map((row) => [row.id, row])), [table, items]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  const virtualItems = virtualizer.getVirtualItems();

  // Rows and groups load as they come on screen.
  const { load } = data;
  useEffect(() => {
    const pages: ListPageRequest[] = virtualItems.flatMap((item): ListPageRequest[] => {
      const entry = entries[item.index];
      if (entry?.kind === "more") return [{ kind: "rows", group: entry.group, ...(entry.after ? { after: entry.after } : {}) }];
      if (entry?.kind === "groups") return [{ kind: "groups", after: entry.after }];
      return [];
    });
    if (pages.length > 0) load(pages);
  }, [virtualItems, entries, load]);

  // Go to the selected item: where its row is (loaded, or the api says), then open its group, load up to it and scroll there.
  const { notice } = useChanges();
  const selected = spec.focus;
  const [goal, setGoal] = useState<Goal | null>(null);
  const [scrollGoal, setScrollGoal] = useState<string | null>(null);
  const asked = useRef(new Set<string>());
  useEffect(() => setGoal(null), [request]);
  const goToSelected = useCallback(async () => {
    if (!selected || !list) return;
    asked.current = new Set();
    for (const [key, loaded] of data.rows) {
      if (loaded.rows.some((row) => row.id === selected)) return setGoal({ itemId: selected, group: key === "" ? null : key, index: 0 });
    }
    try {
      const found = await api.listReveal({ ...request, itemId: selected });
      if (found.found) setGoal({ itemId: selected, group: found.group, index: found.index });
      else notice(`${displayIdOf(selected)} isn't in this list. ${found.reason}`, "info");
    } catch (error) {
      notice(`Couldn't find where ${displayIdOf(selected)} is in the list: ${errorMessage(error)}`, "warning");
    }
  }, [selected, list, data.rows, request, notice]);
  useEffect(() => {
    if (!goal) return;
    const name = displayIdOf(goal.itemId);
    const stop = (message: string) => {
      notice(message, "info");
      setGoal(null);
    };
    // Each page once: an answer that changes nothing doesn't ask again, and too many means it's too far.
    const ask = (page: ListPageRequest) => {
      const key = JSON.stringify(page);
      if (asked.current.has(key)) return;
      if (asked.current.size >= GOAL_PAGES) return stop(`Couldn't load the list as far as ${name}. Filter or sort to bring it closer.`);
      asked.current.add(key);
      load([page]);
    };
    // Its group first, a page of groups at a time; then it opens, even one closed by hand.
    if (goal.group !== null) {
      const group = goal.group;
      if (!data.groups.some((g) => g.key === group)) {
        if (!data.groupsNext) return stop(`${name} isn't in the list any more: its group is gone. Try again.`);
        return ask({ kind: "groups", after: data.groupsNext });
      }
      if (!isOpen(folds, group)) return setFolds((current) => (isOpen(current, group) ? current : flip(current, group)));
    }
    // Then its rows, as far as its row in one page.
    const loaded = data.rowsOf(goal.group);
    if (!loaded?.rows.some((row) => row.id === goal.itemId)) {
      const size = pageToReach(goal.index, loaded?.rows.length ?? 0, LIST_PAGE, LIST_ROW_LIMIT);
      if (!loaded) return ask({ kind: "rows", group: goal.group, size });
      if (!loaded.next) return stop(`${name} isn't where the list had it any more. Try again.`);
      return ask({ kind: "rows", group: goal.group, after: loaded.next, size });
    }
    setScrollGoal(goal.itemId);
    setGoal(null);
  }, [goal, data.groups, data.groupsNext, data.rowsOf, load, folds, notice]);
  // Its row is in what the list draws by now: scroll it to the middle.
  useEffect(() => {
    if (!scrollGoal) return;
    const index = entries.findIndex((entry) => entry.kind === "row" && entry.id === scrollGoal);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "center" });
    setScrollGoal(null);
  }, [scrollGoal, entries, virtualizer]);

  const before = virtualItems[0]?.start ?? 0;
  const after = virtualizer.getTotalSize() - (virtualItems.at(-1)?.end ?? 0);
  const leafColumns = table.getVisibleLeafColumns();
  // Which cells a row shows: all a row depends on besides itself.
  const columnsKey = leafColumns.map((c) => c.id).join(",");
  const width = leafColumns.reduce((total, c) => total + c.getSize(), 0);
  // Rows are numbered as a screen reader counts them: the header is 1.
  const numbers = useMemo(() => {
    let rowNumber = 1;
    return entries.map((entry) => (entry.kind === "row" || entry.kind === "group" ? ++rowNumber : 0));
  }, [entries]);

  // The tools in use say two columns' names, and whether a Tool column is worth offering: with one tool it's offered only while it's on, to take it off.
  const names: Record<string, string> = useColumnNames();
  const labelOf = (id: string) => names[id] ?? ALL_COLUMNS.find((c) => c.id === id)?.label;
  const tellsApart = useTellsToolsApart();
  const offered = (id: string) => id !== TOOL_COLUMN || tellsApart || visible.includes(id) || groupBy === id;

  const setColumns = (id: string, on: boolean) => {
    const next = on ? [...visible, id] : visible.filter((c) => c !== id);
    const ordered = ALL_COLUMNS.map((c) => c.id).filter((c) => next.includes(c));
    const { columns: _columns, ...rest } = spec;
    const isDefault = ordered.length === DEFAULT_COLUMNS.length && ordered.every((c) => DEFAULT_COLUMNS.includes(c));
    onChange(isDefault || ordered.length === 0 ? rest : { ...rest, columns: ordered });
  };

  const setGroup = (value: string) => {
    const { groupBy: _groupBy, ...rest } = spec;
    onChange(value === NO_GROUP ? rest : { ...rest, groupBy: value });
  };

  // The list's own tools, on the filter bar's line (components/view-tools.tsx): there while the list loads too, first in the same element each time, so they're the same tools throughout.
  const tools = (
    <ViewTools>
      <ViewCount unseen>{list && `${list.total.toLocaleString()} ${list.total === 1 ? "item" : "items"}`}</ViewCount>
      {/* Its name is inside it, as a filter chip's is: it takes less of the line. */}
      <Select value={groupBy ?? NO_GROUP} onValueChange={setGroup}>
        <SelectTrigger size="sm" aria-label="Group by" className="gap-1.5 px-2.5">
          <span className="text-muted-foreground">Group by</span>
          <SelectValue>{groupBy ? labelOf(groupBy) : "None"}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value={NO_GROUP}>No grouping</SelectItem>
          {GROUP_COLUMNS.filter(offered).map((id) => (
            <SelectItem key={id} value={id}>
              {labelOf(id)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="px-2">
            <Columns3 />
            Columns
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
          <DropdownMenuLabel>Columns to show</DropdownMenuLabel>
          {ALL_COLUMNS.filter((c) => offered(c.id)).map((c) => (
            <DropdownMenuCheckboxItem
              key={c.id}
              checked={visible.includes(c.id)}
              disabled={visible.length === 1 && visible.includes(c.id)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(on) => setColumns(c.id, on === true)}
            >
              {labelOf(c.id)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* At the line's end, as in every view: go to the selected item, with collapse and expand before it while the list is grouped. */}
      <div className="flex items-center">
        {groupBy && (
          <>
            <ToolButton label="Collapse all groups" onClick={() => setFolds((current) => ({ ...current, closed: true, flipped: new Set() }))} disabled={!list || (folds.closed && folds.flipped.size === 0)}>
              <FoldVertical />
            </ToolButton>
            <ToolButton label="Expand all groups" onClick={() => setFolds((current) => ({ ...current, closed: false, flipped: new Set() }))} disabled={!list || (!folds.closed && folds.flipped.size === 0)}>
              <UnfoldVertical />
            </ToolButton>
          </>
        )}
        <GoToSelected selected={selected ? displayIdOf(selected) : null} disabled={!list || list.total === 0} onClick={() => void goToSelected()} />
      </div>
    </ViewTools>
  );

  if (data.error && !list) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {tools}
        <RequestProblem error={data.error} onRetry={() => void data.refetch()} />
      </div>
    );
  }
  if (!list) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {tools}
        <Skeleton className="min-h-40 flex-1" aria-label="Loading" />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {tools}
      {list.order === "recent" && (
        <p role="status" className="text-sm text-muted-foreground">
          Newest first, since more than {LIST_RANK_LIMIT.toLocaleString()} match these words. Add a word or a filter to rank them.
        </p>
      )}

      {list.total === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">No work items match these filters. Clear them, or run a sync if this is a new setup.</p>
      ) : (
        // A native table with spacer rows: only the rows on screen exist, and it's still a real table.
        <div ref={scroller} data-testid="list-scroller" className="min-h-48 flex-1 overflow-auto rounded-md border">
          <TagPickContext.Provider value={pickTag}>
          <ListEditingProvider scrolling={virtualizer.isScrolling}>
            <table aria-rowcount={list.total + (groupBy ? (list.groups?.total ?? 0) : 0) + 1} className="w-full table-fixed caption-bottom text-sm" style={{ minWidth: width }}>
              <colgroup>
                {leafColumns.map((c) => (
                  <col key={c.id} style={{ width: c.getSize() }} />
                ))}
              </colgroup>
              <TableHeader className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_var(--border)]">
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id} className="hover:bg-transparent">
                    {group.headers.map((header) => {
                      const direction = header.column.getIsSorted();
                      return (
                        <TableHead key={header.id} aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}>
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="flex w-full items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <table.FlexRender header={header} />
                            {direction === "asc" && <ArrowUp className="size-3.5" />}
                            {direction === "desc" && <ArrowDown className="size-3.5" />}
                          </button>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {before > 0 && (
                  <tr aria-hidden style={{ height: before }}>
                    <td colSpan={leafColumns.length} />
                  </tr>
                )}
                {virtualItems.map((item) => {
                  const entry = entries[item.index]!;
                  switch (entry.kind) {
                    case "row": {
                      const row = rowsById.get(entry.id);
                      return row ? <ListRow key={`row:${entry.id}`} row={row} index={numbers[item.index]!} columnsKey={columnsKey} /> : null;
                    }
                    case "group":
                      return (
                        <TableRow key={`group:${entry.group.key}`} aria-rowindex={numbers[item.index]} data-group={entry.group.key} style={{ height: ROW_HEIGHT }}>
                          <TableCell colSpan={leafColumns.length} className="py-1.5">
                            <button
                              type="button"
                              onClick={() => toggle(entry.group.key)}
                              aria-expanded={entry.open}
                              className="flex items-center gap-1 font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              {entry.open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                              <span className="truncate">{entry.group.label}</span>
                              <span className="text-muted-foreground tabular-nums">{entry.group.count.toLocaleString()}</span>
                            </button>
                          </TableCell>
                        </TableRow>
                      );
                    default:
                      return (
                        <tr key={`${entry.kind}:${item.index}`} aria-hidden style={{ height: ROW_HEIGHT }}>
                          <td colSpan={leafColumns.length} className="px-2 text-xs text-muted-foreground">
                            {entry.kind === "capped" ? `Showing the first ${LIST_ROW_LIMIT.toLocaleString()} rows. Filter or sort to see others.` : "Loading…"}
                          </td>
                        </tr>
                      );
                  }
                })}
                {after > 0 && (
                  <tr aria-hidden style={{ height: after }}>
                    <td colSpan={leafColumns.length} />
                  </tr>
                )}
              </TableBody>
            </table>
          </ListEditingProvider>
          </TagPickContext.Provider>
        </div>
      )}
    </div>
  );
}
