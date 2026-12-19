/**
 * The list's editable cells: title, state, assignee and points (PLAN.md section 15).
 * Each shows plain text until clicked, and each edit goes through POST /api/edits with
 * the revision the row showed.
 *
 * Scrolling 5,000 rows re-renders the rows on screen every frame, and mounts new ones,
 * and an editable cell has about twice the elements of plain text. So the cells are
 * memoized on their item, read meta and the save function from one context the list
 * provides instead of subscribing one by one, and only work out a menu's options once
 * it's opened. A cell that first appears while the list is scrolling shows plain text,
 * as M3's list did, and becomes editable once scrolling stops (`useLite`).
 */
import { SOURCE_LABELS, type EditableFields, type Meta, type Source, type WorkItem } from "@planner/core";
import { Pencil } from "lucide-react";
import { createContext, memo, useContext, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { draftOf } from "@/components/draft-mark";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useChanges } from "@/lib/changes";
import { FocusLink } from "@/lib/details";
import { assignablePeople, canWrite, statesOf } from "@/lib/editing";
import { useMeta } from "@/lib/queries";
import { stateLabel } from "@/lib/tools";
import { cn } from "@/lib/utils";

const NONE = "—";
const UNASSIGNED = "__none";

type Submit = ReturnType<typeof useChanges>["submit"];

interface ListEditing {
  meta: Meta | undefined;
  submit: Submit;
  writable: Record<Source, boolean>;
}

const ListEditingContext = createContext<ListEditing | null>(null);
/** Apart from the rest, so starting and stopping a scroll doesn't re-render the editable cells. */
const ListScrollingContext = createContext(false);

/**
 * Wraps the list's rows: one meta subscription and one save function for every cell.
 * `scrolling` is the virtualizer's: true while the list scrolls, and for a moment after.
 */
export function ListEditingProvider({ scrolling, children }: { scrolling: boolean; children: ReactNode }) {
  const { data: meta } = useMeta();
  const { submit } = useChanges();
  const value = useMemo<ListEditing>(
    () => ({ meta, submit, writable: { jira: canWrite(meta, "jira"), "azure-devops": canWrite(meta, "azure-devops"), github: canWrite(meta, "github") } }),
    [meta, submit],
  );
  return (
    <ListEditingContext.Provider value={value}>
      <ListScrollingContext.Provider value={scrolling}>{children}</ListScrollingContext.Provider>
    </ListEditingContext.Provider>
  );
}

/**
 * Whether a cell shows plain text for now. One that first appears while the list is
 * scrolling does, until scrolling stops. One that's already editable stays editable,
 * so scrolling a focused button into view never takes it away.
 */
function useLite(): boolean {
  const scrolling = useContext(ListScrollingContext);
  const [lite, setLite] = useState(scrolling);
  if (lite && !scrolling) setLite(false);
  return lite;
}

function useListEditing(): ListEditing {
  const editing = useContext(ListEditingContext);
  if (!editing) throw new Error("The list's cells need a ListEditingProvider around them.");
  return editing;
}

/** Saves one field of one row, and keeps whether it's saving. How it went is a toast. */
function useCellSave(item: WorkItem) {
  const { submit } = useListEditing();
  const [saving, setSaving] = useState(false);
  const save = async (fields: EditableFields) => {
    setSaving(true);
    await submit({ kind: "update", itemId: item.id, fields }, { baseRevision: item.source.revision });
    setSaving(false);
  };
  return { saving, save };
}

/** A row with drafts on shows what the drafts would make it, so editing it in place would start from the wrong values. */
function useWritable(item: WorkItem) {
  const { meta, writable } = useListEditing();
  return { meta, writable: writable[item.source.system] && item.status !== "removed" && !draftOf(item) };
}

function Status({ saving, children }: { saving: boolean; children: ReactNode }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1", saving && "opacity-50")} aria-busy={saving}>
      {children}
    </span>
  );
}

const plainButton =
  "min-w-0 truncate rounded-sm text-left outline-none hover:underline hover:decoration-dotted hover:underline-offset-2 focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Enter saves, Escape puts it back, leaving the field saves. */
function TextEditor({ initial, label, numeric, onSave, onCancel }: { initial: string; label: string; numeric?: boolean; onSave: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") onSave(value);
    if (event.key === "Escape") {
      // Handled, so Escape doesn't collapse the details too (CollapseOnEscape).
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <input
      autoFocus
      aria-label={label}
      inputMode={numeric ? "decimal" : undefined}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={keys}
      onBlur={() => onSave(value)}
      className="h-7 w-full min-w-0 rounded-sm border border-input bg-background px-1.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    />
  );
}

function TitleLink({ item, className }: { item: WorkItem; className: string }) {
  return (
    <FocusLink id={item.id} className={cn("block truncate underline-offset-2 hover:underline", className)} title={item.title}>
      {item.title}
    </FocusLink>
  );
}

export const TitleCell = memo(function TitleCell({ item }: { item: WorkItem }) {
  return useLite() ? <TitleLink item={item} className="" /> : <EditableTitle item={item} />;
});

const EditableTitle = memo(function EditableTitle({ item }: { item: WorkItem }) {
  const { writable } = useWritable(item);
  const { saving, save } = useCellSave(item);
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <TextEditor
        initial={item.title}
        label={`Title of ${item.source.externalId}`}
        onCancel={() => setEditing(false)}
        onSave={(value) => {
          setEditing(false);
          if (value.trim() && value.trim() !== item.title) void save({ title: value.trim() });
        }}
      />
    );
  }
  return (
    <Status saving={saving}>
      <TitleLink item={item} className="min-w-0 flex-1" />
      {writable && (
        <button
          type="button"
          aria-label={`Edit the title of ${item.source.externalId}`}
          title="Edit the title"
          onClick={() => setEditing(true)}
          className="shrink-0 rounded-sm p-0.5 text-muted-foreground opacity-0 outline-none group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Pencil className="size-3.5" />
        </button>
      )}
    </Status>
  );
});

const pointsText = (item: WorkItem) => (item.estimate?.points !== undefined ? String(item.estimate.points) : "");

export const PointsCell = memo(function PointsCell({ item }: { item: WorkItem }) {
  return useLite() ? <>{pointsText(item) || NONE}</> : <EditablePoints item={item} />;
});

const EditablePoints = memo(function EditablePoints({ item }: { item: WorkItem }) {
  const { writable } = useWritable(item);
  const { saving, save } = useCellSave(item);
  const [editing, setEditing] = useState(false);
  const shown = pointsText(item);

  if (!writable) return <>{shown || NONE}</>;
  if (editing) {
    return (
      <TextEditor
        numeric
        initial={shown}
        label={`Points of ${item.source.externalId}`}
        onCancel={() => setEditing(false)}
        onSave={(value) => {
          setEditing(false);
          const text = value.trim();
          if (text === shown) return;
          const points = text === "" ? null : Number(text);
          if (points !== null && (!Number.isFinite(points) || points < 0)) return;
          void save({ points });
        }}
      />
    );
  }
  return (
    <Status saving={saving}>
      <button type="button" className={plainButton} aria-label={`Points of ${item.source.externalId}: ${shown || "none"}. Edit`} onClick={() => setEditing(true)}>
        {shown || NONE}
      </button>
    </Status>
  );
});

/** A value that turns into a menu when clicked, and saves when a choice is made. */
function MenuCell({
  item,
  shown,
  label,
  value,
  options,
  toFields,
}: {
  item: WorkItem;
  shown: string;
  label: string;
  value: string;
  /** Only called once the menu opens. */
  options: () => { value: string; label: string }[];
  toFields: (value: string) => EditableFields;
}) {
  const { writable } = useWritable(item);
  const { saving, save } = useCellSave(item);
  const [open, setOpen] = useState(false);

  if (!writable) return <span className="truncate">{shown}</span>;
  if (!open) {
    return (
      <Status saving={saving}>
        <button type="button" className={plainButton} aria-label={`${label}: ${shown}. Change`} onClick={() => setOpen(true)}>
          {shown}
        </button>
      </Status>
    );
  }
  return (
    <Select
      defaultOpen
      value={value}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
      onValueChange={(next) => {
        setOpen(false);
        if (next !== value) void save(toFields(next));
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="h-7 w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options().map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const StateCell = memo(function StateCell({ item }: { item: WorkItem }) {
  return useLite() ? <>{item.source.state}</> : <EditableState item={item} />;
});

const EditableState = memo(function EditableState({ item }: { item: WorkItem }) {
  const { meta } = useListEditing();
  const options = () => {
    const states = statesOf(meta, item.source.system, item.source.project, item.source.type);
    return [...new Set([item.source.state, ...states.map((s) => s.name)])].map((name) => ({ value: name, label: name }));
  };
  return (
    <MenuCell
      item={item}
      shown={item.source.state}
      label={`${stateLabel(item.source.system)} of ${item.source.externalId}`}
      value={item.source.state}
      options={options}
      toFields={(state) => ({ state })}
    />
  );
});

export const AssigneeCell = memo(function AssigneeCell({ item }: { item: WorkItem }) {
  return useLite() ? <>{item.assignee?.name ?? NONE}</> : <EditableAssignee item={item} />;
});

const EditableAssignee = memo(function EditableAssignee({ item }: { item: WorkItem }) {
  const { meta } = useListEditing();
  const options = () => {
    const people = assignablePeople(meta, item.source.system);
    return [
      { value: UNASSIGNED, label: "Unassigned" },
      ...(item.assignee && !people.some((p) => p.id === item.assignee?.id) ? [{ value: item.assignee.id, label: item.assignee.name }] : []),
      ...people.map((person) => ({ value: person.id, label: person.name })),
    ];
  };
  return (
    <MenuCell
      item={item}
      shown={item.assignee?.name ?? NONE}
      label={`Assignee of ${item.source.externalId} in ${SOURCE_LABELS[item.source.system]}`}
      value={item.assignee?.id ?? UNASSIGNED}
      options={options}
      toFields={(id) => ({ assigneeId: id === UNASSIGNED ? null : id })}
    />
  );
});
