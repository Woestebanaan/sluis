/**
 * Filters for any view. They're the query in the URL, so a filtered view can be linked to. Beside
 * them, "Also showing": the view's exceptions (PLAN.md M21, components/also-showing.tsx). Under
 * them, when "Query" is on, the same filters as one line of text to read and type (PLAN.md M22,
 * components/query-line.tsx); what the dropdowns can't show of it is a chip beside them.
 */
import {
  KIND_LABELS,
  kindSchema,
  SOURCE_LABELS,
  sourceSchema,
  STATUS_LABELS,
  itemStatusSchema,
  UNASSIGNED,
  type Query,
} from "@planner/core";
import { ChevronDown, TextCursorInput, X } from "lucide-react";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AlsoShowing } from "@/components/also-showing";
import { QueryLine, WhereChip } from "@/components/query-line";
import { TagFilter } from "@/components/tag-filter";
import { useMe } from "@/lib/me";
import { useDrafts, useMeta } from "@/lib/queries";
import { remember, remembered } from "@/lib/remembered";
import { sprintOptions } from "@/lib/sprints";
import { cleanQuery, showsDrafts } from "@/lib/view-spec";

interface Option<T extends string> {
  value: T;
  label: string;
  /** A heading to group this option under. */
  group?: string;
}

interface Pinned<T extends string> {
  label: string;
  values: readonly T[];
  title?: string;
}

function MultiSelect<T extends string>(props: {
  label: string;
  options: Option<T>[];
  selected: readonly T[] | undefined;
  onChange: (selected: T[]) => void;
  /** Choices at the top, apart from the rest, such as me and Unassigned. Each can pick several values at once. */
  pinned?: readonly Pinned<T>[];
}) {
  const { options, label, pinned = [] } = props;
  const selected = props.selected ?? [];
  const toggle = (value: T, on: boolean) => props.onChange(on ? [...selected, value] : selected.filter((v) => v !== value));
  // A pinned choice counts once, however many values it picks.
  const pinnedValues = new Set(pinned.flatMap((choice) => choice.values));
  const count = pinned.filter((choice) => choice.values.some((value) => selected.includes(value))).length + selected.filter((value) => !pinnedValues.has(value)).length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={options.length === 0 && pinned.length === 0}>
          {label}
          {count > 0 && (
            <Badge variant="secondary" className="px-1.5 tabular-nums">
              {count}
            </Badge>
          )}
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        {pinned.map((choice) => {
          const on = choice.values.filter((value) => selected.includes(value)).length;
          return (
            <DropdownMenuCheckboxItem
              key={choice.label}
              checked={on === 0 ? false : on === choice.values.length ? true : "indeterminate"}
              title={choice.title}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                props.onChange(checked === true ? [...selected, ...choice.values.filter((value) => !selected.includes(value))] : selected.filter((value) => !choice.values.includes(value)))
              }
            >
              {choice.label}
            </DropdownMenuCheckboxItem>
          );
        })}
        {pinned.length > 0 && options.length > 0 && <DropdownMenuSeparator />}
        {options.map((option, index) => (
          <Fragment key={option.value}>
            {option.group && option.group !== options[index - 1]?.group && (
              <>
                {index > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel>{option.group}</DropdownMenuLabel>
              </>
            )}
            <DropdownMenuCheckboxItem
              checked={selected.includes(option.value)}
              // Stay open, so several can be picked in one go.
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(on) => toggle(option.value, on === true)}
            >
              {option.label}
            </DropdownMenuCheckboxItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Whether the query line shows, remembered in this browser. It doesn't unless I turned it on. */
const LINE_KEY = "planner.queryLine";

/** `extra`: a view's own switch that belongs with the filters, such as the board's columns. */
export function FilterBar({ query, onChange, extra }: { query: Query; onChange: (query: Query) => void; extra?: ReactNode }) {
  const { data: meta } = useMeta();
  // `asked`: counts the times the line was opened, so it takes the keyboard each time.
  const [line, setLine] = useState(() => ({ open: remembered(LINE_KEY, (text) => (text === "true" ? true : text === "false" ? false : undefined), false), asked: 0 }));
  const showLine = (open: boolean) => {
    setLine((was) => ({ open, asked: open ? was.asked + 1 : was.asked }));
    remember(LINE_KEY, String(open));
  };

  const set = (patch: Partial<Query>) => onChange(cleanQuery({ ...query, ...patch }));

  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const project of meta?.projects ?? []) seen.set(project.key, SOURCE_LABELS[project.source]);
    return [...seen].map(([value, tool]) => ({ value, label: value, group: tool })).sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  }, [meta]);

  // Me (from the settings page, or whom I picked in this window) by my name, and
  // Unassigned, at the top. I can be a person in each tool, under a name of each.
  const me = useMe().ids;
  const people = useMemo(() => (meta?.people ?? []).filter((person) => !me.includes(person.id)).map((person) => ({ value: person.id, label: person.name })), [meta, me]);
  const pinnedPeople = useMemo(() => {
    const names = [...new Set(me.map((id) => meta?.people.find((person) => person.id === id)?.name ?? id))];
    return [
      ...(me.length > 0 ? [{ label: names.join(" / "), values: me, title: "Assigned to you" }] : []),
      { label: "Unassigned", values: [UNASSIGNED], title: "Assigned to no one" },
    ];
  }, [me, meta]);
  const sprints = useMemo(() => sprintOptions(meta?.sprints ?? []), [meta]);
  const filtered = Object.keys(cleanQuery({ ...query, text: undefined, around: undefined, limit: undefined, includeDrafts: undefined })).length > 0;
  const waiting = useDrafts().data?.drafts.filter((draft) => draft.state === "open").length ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
      <MultiSelect
        label="Tool"
        options={sourceSchema.options.map((value) => ({ value, label: SOURCE_LABELS[value] }))}
        selected={query.sources}
        onChange={(sources) => set({ sources })}
      />
      <MultiSelect label="Project" options={projects} selected={query.projects} onChange={(selected) => set({ projects: selected })} />
      <MultiSelect
        label="Kind"
        options={kindSchema.options.map((value) => ({ value, label: KIND_LABELS[value] }))}
        selected={query.kinds}
        onChange={(kinds) => set({ kinds })}
      />
      <MultiSelect
        label="Status"
        options={itemStatusSchema.options.map((value) => ({ value, label: STATUS_LABELS[value] }))}
        selected={query.status}
        onChange={(status) => set({ status })}
      />
      <MultiSelect label="Assignee" options={people} selected={query.assigneeIds} onChange={(assigneeIds) => set({ assigneeIds })} pinned={pinnedPeople} />
      <MultiSelect label="Sprint" options={sprints} selected={query.sprintIds} onChange={(sprintIds) => set({ sprintIds })} />
      <TagFilter query={query} onChange={set} />
      <div className="flex items-center gap-2 rounded-md border px-2.5 py-1" title="Shows open drafts in this view: draft items, and the changes drafts would make, as ghosts.">
        {/* On unless turned off: only "off" goes in the URL. */}
        <Switch id="show-drafts" size="sm" checked={showsDrafts(query)} onCheckedChange={(on) => set({ includeDrafts: on ? undefined : false })} />
        <Label htmlFor="show-drafts" className="text-sm font-normal">
          Show drafts
          {waiting > 0 && <span className="text-muted-foreground tabular-nums">{waiting}</span>}
        </Label>
      </div>
      {extra}
      {query.text && (
        // Set from the command menu ("Filter the list by …"), so it shows here, where it can be taken off.
        <Button variant="secondary" size="sm" className="max-w-64" title="Remove this words filter" onClick={() => set({ text: undefined })}>
          <span className="truncate">“{query.text}”</span>
          <X />
          <span className="sr-only">Remove the words filter</span>
        </Button>
      )}
      <WhereChip query={query} onChange={onChange} onEdit={() => showLine(true)} />
      <AlsoShowing query={query} onChange={onChange} />
      {filtered && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(cleanQuery({ text: query.text, around: query.around, limit: query.limit, includeDrafts: query.includeDrafts }))}
        >
          <X />
          Clear filters
        </Button>
      )}
      <Button
        variant={line.open ? "secondary" : "ghost"}
        size="sm"
        className="ml-auto"
        aria-pressed={line.open}
        title="The filters as one line of text, to read and to type: with or, not and brackets"
        onClick={() => showLine(!line.open)}
      >
        <TextCursorInput />
        Query
      </Button>
      {line.open && <QueryLine query={query} onChange={onChange} focus={line.asked} />}
    </div>
  );
}
