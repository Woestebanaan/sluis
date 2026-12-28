/**
 * The filter bar's fields (PLAN.md section 15, "The filter bar"): Tool, Connection (while a
 * tool has more than one, PLAN.md M40), Project, Kind, Status, Assignee, Sprint and Tags, each a
 * list of choices to tick and to find by typing. One list serves
 * the bar's "Filter" menu, which also finds a choice of any field by its name, and the chip of a
 * field that's filtering. Tags (PLAN.md M17): most used first with how many items have them,
 * "No tags" for items without any, and with two or more picked, whether an item needs any of them
 * or all. The Filter menu ends with Drafts, three buttons rather than a field: Show, Only, Hide
 * (`DraftsMode` in lib/view-spec.ts), and, while duplicate detection is on, Possible duplicates,
 * three buttons the same (`DuplicatesMode`).
 */
import { KIND_LABELS, kindSchema, SOURCE_LABELS, STATUS_LABELS, itemStatusSchema, tagFinds, tellsToolsApart, UNASSIGNED, withArticle, type Query, type TagColor } from "@planner/core";
import { Check, ChevronLeft, ChevronRight, CircleDot, Copy, Eye, EyeOff, Focus, FolderKanban, IterationCw, ListFilter, Minus, Network, PencilLine, Plug, Shapes, Tag, User, X, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMe } from "@/lib/me";
import { useMeta, useTags } from "@/lib/queries";
import { draftsPatch, duplicatesPatch, nextShowMode, type DraftsMode, type DuplicatesMode, type ShowMode } from "@/lib/view-spec";
import { sprintOptions } from "@/lib/sprints";
import { tagOptions, useLabelsHeading } from "@/lib/tags";
import { useSprintHeading, useToolsInUse } from "@/lib/tools-in-use";
import { cn } from "@/lib/utils";

export type FieldId = "tool" | "connection" | "project" | "kind" | "status" | "assignee" | "sprint" | "tags";

/** What a tick changes in the query. */
type Patch = Partial<Query>;

interface Choice {
  key: string;
  label: string;
  /** A heading to group this choice under. */
  group?: string;
  /** At the top, apart from the rest: me, Unassigned, No tags. */
  pinned?: boolean;
  title?: string;
  /** A tag: how many items have it, and a color it has somewhere. */
  items?: number;
  color?: TagColor;
  /** "some": it stands for several values, and only some are picked. */
  on: boolean | "some";
  toggle: () => Patch;
}

interface Field {
  id: FieldId;
  label: string;
  /** "a status", for "Find a status". */
  find: string;
  icon: LucideIcon;
  choices: Choice[];
  /** What's picked, by name: the chip's text. */
  picked: string[];
  /** Before the names on the chip: "all of". */
  how?: string;
  /** Takes this field's filter away. */
  clear: Patch;
  /** Whether a name is what was typed. Tags have their own way ("tech-debt" finds "tech debt"). */
  finds?: (label: string, text: string) => boolean;
  /** The most choices listed at once; typing finds the rest. */
  limit?: number;
  /** With two or more tags picked: whether an item needs all of them. */
  all?: boolean;
}

interface Option<T extends string> {
  value: T;
  label: string;
  group?: string;
}

/** A field that is a list of values, any of which an item may have. */
function listField<T extends string>(field: Pick<Field, "id" | "label" | "find" | "icon">, options: readonly Option<T>[], selected: readonly T[] | undefined, patch: (values: T[]) => Patch): Field {
  const on = selected ?? [];
  const known = new Set<string>(options.map((option) => option.value));
  return {
    ...field,
    choices: options.map((option) => ({
      key: option.value,
      label: option.label,
      ...(option.group ? { group: option.group } : {}),
      on: on.includes(option.value),
      toggle: () => patch(on.includes(option.value) ? on.filter((value) => value !== option.value) : [...on, option.value]),
    })),
    // In the list's order; a value the list doesn't have (from an old link) as it's written.
    picked: [...options.filter((option) => on.includes(option.value)).map((option) => option.label), ...on.filter((value) => !known.has(value))],
    clear: patch([]),
  };
}

/**
 * The fields for this query, in the bar's order: seven, or six without Tool while one tool is
 * in use (PLAN.md M40, part 2). A query that names a tool keeps the field, so it can be cleared.
 * Connection is an eighth while a tool has more than one connection, or the query names one:
 * two sites of a tool can each have a project of one key, which Project alone takes together.
 */
export function useFilterFields(query: Query): Field[] {
  const { data: meta } = useMeta();
  const { data: tagData } = useTags();
  const heading = useLabelsHeading();
  const sprint = useSprintHeading();
  const inUse = useToolsInUse();
  const me = useMe().ids;

  return useMemo(() => {
    const projects = new Map<string, string>();
    for (const project of meta?.projects ?? []) projects.set(project.key, SOURCE_LABELS[project.source]);
    const projectOptions = [...projects].map(([value, tool]) => ({ value, label: value, group: tool })).sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));

    // Me (from the settings page) by my name, and Unassigned, at
    // the top. I can be a person in each tool, under a name of each: one choice picks them all.
    const people = meta?.people ?? [];
    const assignees = query.assigneeIds ?? [];
    const others = people.filter((person) => !me.includes(person.id));
    const myName = [...new Set(me.map((id) => people.find((person) => person.id === id)?.name ?? id))].join(" / ");
    const mine = me.filter((id) => assignees.includes(id)).length;
    const assignee = listField(
      { id: "assignee", label: "Assignee", find: "a person", icon: User },
      [{ value: UNASSIGNED, label: "Unassigned" }, ...others.map((person) => ({ value: person.id, label: person.name }))],
      assignees.filter((id) => !me.includes(id)),
      (values) => ({ assigneeIds: [...me.filter((id) => assignees.includes(id)), ...values] }),
    );
    assignee.choices[0] = { ...assignee.choices[0]!, pinned: true, title: "Assigned to no one" };
    if (me.length > 0) {
      assignee.choices.unshift({
        key: "me",
        label: myName,
        pinned: true,
        title: "Assigned to you",
        on: mine === 0 ? false : mine === me.length ? true : "some",
        toggle: () => ({ assigneeIds: mine === me.length ? assignees.filter((id) => !me.includes(id)) : [...assignees, ...me.filter((id) => !assignees.includes(id))] }),
      });
      if (mine > 0) assignee.picked.unshift(myName);
    }
    assignee.clear = { assigneeIds: [] };

    // Picked tags first, also ones no item has any more (from an old link), then the rest by use.
    const tags = tagOptions(tagData?.tags ?? []);
    const labels = query.labels ?? [];
    const none = `No ${heading.toLowerCase()}`;
    const withLabel = (name: string): Patch => {
      const next = labels.includes(name) ? labels.filter((other) => other !== name) : [...labels, name];
      return { labels: next, ...(next.length < 2 ? { labelsMatch: undefined } : {}) };
    };
    const tagField: Field = {
      id: "tags",
      label: heading,
      find: heading === "Labels" ? "a label" : "a tag",
      icon: Tag,
      choices: [
        { key: "(none)", label: none, pinned: true, on: query.unlabeled === true, toggle: () => ({ unlabeled: query.unlabeled ? undefined : true }) },
        ...[...labels.map((name) => tags.find((tag) => tag.name === name) ?? { name, items: 0 }), ...tags.filter((tag) => !labels.includes(tag.name))].map((tag) => ({
          key: `tag:${tag.name}`,
          label: tag.name,
          items: tag.items,
          ...(tag.color ? { color: tag.color } : {}),
          on: labels.includes(tag.name),
          toggle: () => withLabel(tag.name),
        })),
      ],
      picked: [...(query.unlabeled ? [none] : []), ...labels],
      ...(labels.length >= 2 ? { all: query.labelsMatch === "all" } : {}),
      ...(labels.length >= 2 && query.labelsMatch === "all" ? { how: "all of" } : {}),
      clear: { labels: undefined, labelsMatch: undefined, unlabeled: undefined },
      finds: tagFinds,
      limit: 200,
    };

    const tool = listField(
      { id: "tool", label: "Tool", find: "a tool", icon: Plug },
      inUse.map((value) => ({ value, label: SOURCE_LABELS[value] })),
      query.sources,
      (sources) => ({ sources }),
    );

    // Each by what it's called, under its tool where more than one is in use.
    const connections = meta?.connections ?? [];
    const severalOfOne = connections.some((one) => connections.some((other) => other.tool === one.tool && other.name !== one.name));
    const connection = listField(
      { id: "connection", label: "Connection", find: "a connection", icon: Network },
      connections.map((one) => ({ value: one.name, label: one.title, ...(tellsToolsApart(inUse) ? { group: SOURCE_LABELS[one.tool] } : {}) })),
      query.connections,
      (values) => ({ connections: values }),
    );

    return [
      ...(tellsToolsApart(inUse) || (query.sources ?? []).length > 0 ? [tool] : []),
      ...(severalOfOne || (query.connections ?? []).length > 0 ? [connection] : []),
      listField({ id: "project", label: "Project", find: "a project", icon: FolderKanban }, projectOptions, query.projects, (values) => ({ projects: values })),
      listField(
        { id: "kind", label: "Kind", find: "a kind", icon: Shapes },
        kindSchema.options.map((value) => ({ value, label: KIND_LABELS[value] })),
        query.kinds,
        (kinds) => ({ kinds }),
      ),
      listField(
        { id: "status", label: "Status", find: "a status", icon: CircleDot },
        itemStatusSchema.options.map((value) => ({ value, label: STATUS_LABELS[value] })),
        query.status,
        (status) => ({ status }),
      ),
      assignee,
      listField({ id: "sprint", label: sprint, find: withArticle(sprint.toLowerCase()), icon: IterationCw }, sprintOptions(meta?.sprints ?? [], meta?.connections), query.sprintIds, (sprintIds) => ({ sprintIds })),
      tagField,
    ];
  }, [query, meta, tagData, heading, sprint, inUse, me]);
}

const finds = (field: Field, label: string, text: string) => (field.finds ? field.finds(label, text) : label.toLowerCase().includes(text.toLowerCase()));

/** What's picked, short enough for a chip: two names, and how many more. */
function pickedText(field: Field): string {
  const names = field.picked.slice(0, 2).join(", ");
  return `${field.how ? `${field.how} ` : ""}${names}${field.picked.length > 2 ? ` +${field.picked.length - 2}` : ""}`;
}

function ChoiceItem({ field, choice, onPick }: { field: Field; choice: Choice; onPick: (patch: Patch) => void }) {
  return (
    <CommandItem value={`${field.id}:${choice.key}`} title={choice.title} aria-checked={choice.on === "some" ? "mixed" : choice.on} onSelect={() => onPick(choice.toggle())}>
      {choice.on === "some" ? <Minus /> : <Check className={cn(!choice.on && "invisible")} />}
      {choice.items !== undefined && (
        <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-border" style={choice.color ? { backgroundColor: choice.color.background, borderColor: "transparent" } : undefined} />
      )}
      <span className="min-w-0 truncate">{choice.label}</span>
      {choice.items !== undefined && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{choice.items}</span>}
    </CommandItem>
  );
}

/** Choices under their headings, in the order they come. */
function grouped(choices: readonly Choice[]): [string, Choice[]][] {
  const groups = new Map<string, Choice[]>();
  for (const choice of choices) groups.set(choice.group ?? "", [...(groups.get(choice.group ?? "") ?? []), choice]);
  return [...groups];
}

/** One field's choices to tick, and to find by typing. They stay open, so several can be picked in one go. */
function FieldChoices({ field, onPick, onBack }: { field: Field; onPick: (patch: Patch) => void; /** From the Filter menu: back to its fields. */ onBack?: () => void }) {
  const [text, setText] = useState("");
  const wanted = text.trim();
  const found = useMemo(() => field.choices.filter((choice) => !wanted || finds(field, choice.label, wanted)).slice(0, field.limit), [field, wanted]);
  const pinned = found.filter((choice) => choice.pinned);
  const groups = grouped(found.filter((choice) => !choice.pinned));

  return (
    <Command shouldFilter={false} label={`Filter by ${field.label.toLowerCase()}`}>
      {onBack && (
        <button type="button" className="flex items-center gap-1 border-b px-2 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground" onClick={onBack}>
          <ChevronLeft className="size-3.5" />
          {field.label}
        </button>
      )}
      <CommandInput
        // From the Filter menu the list takes the place of the fields: the keyboard goes along.
        autoFocus
        placeholder={`Find ${field.find}`}
        value={text}
        onValueChange={setText}
        onKeyDown={(event) => {
          if (onBack && event.key === "Backspace" && text === "") {
            event.preventDefault();
            onBack();
          }
        }}
      />
      <CommandList className="max-h-72">
        {pinned.length > 0 && (
          <CommandGroup>
            {pinned.map((choice) => (
              <ChoiceItem key={choice.key} field={field} choice={choice} onPick={onPick} />
            ))}
          </CommandGroup>
        )}
        {pinned.length > 0 && groups.length > 0 && <CommandSeparator />}
        {groups.map(([heading, choices]) => (
          <CommandGroup key={heading} {...(heading ? { heading } : {})}>
            {choices.map((choice) => (
              <ChoiceItem key={choice.key} field={field} choice={choice} onPick={onPick} />
            ))}
          </CommandGroup>
        ))}
        <CommandEmpty>Nothing like that.</CommandEmpty>
      </CommandList>
      {field.all !== undefined && (
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
          Items with
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={field.all ? "all" : "any"}
            onValueChange={(value) => value && onPick({ labelsMatch: value === "all" ? "all" : undefined })}
            aria-label="Items with any or all of these"
          >
            <ToggleGroupItem value="any" className="h-7 px-2 text-xs">
              any of them
            </ToggleGroupItem>
            <ToggleGroupItem value="all" className="h-7 px-2 text-xs">
              all of them
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      )}
    </Command>
  );
}

/** Each button's icon: an eye for Show, a frame round a dot for Only, an eye struck through for Hide. Their words are their names and tooltips. */
const MODE_ICONS: Record<ShowMode, LucideIcon> = { show: Eye, only: Focus, hide: EyeOff };

/** `title` starts with the word, as it's what the icon's tooltip says. */
type ModeButtons = readonly { value: ShowMode; label: string; title: string }[];

/** The Drafts row's three buttons. */
const DRAFTS_MODES: ModeButtons = [
  { value: "show", label: "Show", title: "Show open drafts with everything else: draft items, and the changes drafts would make, as ghosts." },
  { value: "only", label: "Only", title: "Only what open drafts touch: draft items, and the items a draft changes." },
  { value: "hide", label: "Hide", title: "Hide open drafts: the view as the tools have it." },
];

/** The Possible duplicates row's three buttons. */
const DUPLICATES_MODES: ModeButtons = [
  { value: "show", label: "Show", title: "Show every item, whether a duplicate scan found possible duplicates for it or not." },
  { value: "only", label: "Only", title: "Only the items a duplicate scan found possible duplicates for, that you haven't decided on: their details suggest them." },
  { value: "hide", label: "Hide", title: "Hide the items with possible duplicates." },
];

/**
 * Typed at the fields: whether it names a row of three buttons (for Drafts "drafts", "only",
 * "hide drafts"), and the mode it names, if one.
 */
function modeTyped(wanted: string, name: string, modes: ModeButtons): { named: boolean; mode?: ShowMode } {
  const words = wanted.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { named: true };
  const nameWords = name.toLowerCase().split(" ");
  const mode = modes.find((one) => words.includes(one.label.toLowerCase()))?.value;
  const named = words.every((word) => nameWords.some((part) => part.startsWith(word)) || modes.some((one) => one.label.toLowerCase().startsWith(word)));
  return mode ? { named, mode } : { named };
}

/**
 * A row of three buttons under the fields: Show unless changed, Only or Hide, as icons, so a long
 * name such as Possible duplicates fits beside them on one line; each is named by its word. Enter
 * on the row picks the mode typed ("only drafts"), or the next of the three.
 */
function ModeRow({
  name,
  icon: Icon,
  count,
  modes,
  mode,
  typed,
  onMode,
}: {
  name: string;
  icon: LucideIcon;
  /** How many there are, beside the name: the drafts that wait. */
  count?: number | undefined;
  modes: ModeButtons;
  mode: ShowMode;
  typed: ShowMode | undefined;
  onMode: (mode: ShowMode) => void;
}) {
  return (
    <CommandItem value={name.toLowerCase()} title={modes.find((one) => one.value === mode)?.title} onSelect={() => onMode(typed ?? nextShowMode(mode))}>
      <Icon />
      {name}
      {count !== undefined && count > 0 && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
      <ToggleGroup
        type="single"
        size="sm"
        variant="outline"
        value={mode}
        onValueChange={(value) => {
          const picked = modes.find((one) => one.value === value);
          if (picked) onMode(picked.value);
        }}
        // A click on a button is the button's, not the row's, which would go to the next mode.
        onClick={(event) => event.stopPropagation()}
        aria-label={`${name} in this view`}
        className="ml-auto"
      >
        {modes.map((one) => {
          const ModeIcon = MODE_ICONS[one.value];
          return (
            <ToggleGroupItem
              key={one.value}
              value={one.value}
              aria-label={one.label}
              title={one.title}
              className="size-6 px-0 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground hover:data-[state=on]:bg-primary/90"
            >
              {/* text-current: the menu's items make an icon without a color muted, which the picked one isn't. */}
              <ModeIcon className="size-3.5 text-current" />
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </CommandItem>
  );
}

/** The most choices of one field among what typing in the Filter menu finds. */
const FOUND_PER_FIELD = 6;

/**
 * The bar's "Filter" button: the fields to choose from, then a field's choices. Typing at the
 * fields finds a choice of any of them ("bug", a person's name, a tag), to tick right there.
 * Under the fields, Drafts: Show (open drafts with everything else, unless changed), Only (what
 * drafts touch) or Hide; and Possible duplicates: Show, Only the items with them, or Hide them.
 */
export function FilterMenu({
  fields,
  drafts,
  duplicates,
  onPick,
  open,
  onOpenChange,
}: {
  fields: readonly Field[];
  /** Whether the view shows open drafts with the rest, only what drafts touch, or none; and how many wait. */
  drafts: { mode: DraftsMode; waiting: number };
  /** Whether the view shows items with possible duplicates with the rest, only them, or none. Absent: no row, as duplicate detection is off. */
  duplicates?: { mode: DuplicatesMode } | undefined;
  onPick: (patch: Patch) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [at, setAt] = useState<FieldId | null>(null);
  const [text, setText] = useState("");
  const field = fields.find((one) => one.id === at);
  const wanted = text.trim();
  // With something typed: the fields with that in their name, then the choices with it in theirs.
  const named = fields.filter((one) => !wanted || one.label.toLowerCase().includes(wanted.toLowerCase()));
  const typed = modeTyped(wanted, "Drafts", DRAFTS_MODES);
  const typedDuplicates = modeTyped(wanted, "Possible duplicates", DUPLICATES_MODES);
  const rows = typed.named || (duplicates !== undefined && typedDuplicates.named);

  // It opens at the fields each time, from the button or from F.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAt(null);
      setText("");
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" title="Filter this view (F)">
          <ListFilter />
          Filter
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0" aria-label="Filter">
        {field ? (
          <FieldChoices key={field.id} field={field} onPick={onPick} onBack={() => setAt(null)} />
        ) : (
          <Command shouldFilter={false} label="Filter">
            <CommandInput autoFocus placeholder="Filter by…" value={text} onValueChange={setText} />
            <CommandList className="max-h-80">
              {named.length > 0 && (
                <CommandGroup>
                  {named.map((one) => (
                    <CommandItem
                      key={one.id}
                      value={`field:${one.id}`}
                      disabled={one.choices.length === 0}
                      onSelect={() => {
                        setAt(one.id);
                        setText("");
                      }}
                    >
                      <one.icon />
                      {one.label}
                      <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground">{pickedText(one)}</span>
                      <ChevronRight className="size-3.5" />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {rows && (
                <>
                  {named.length > 0 && <CommandSeparator />}
                  {/* Show unless changed: only Only and Hide go in the URL. */}
                  <CommandGroup>
                    {typed.named && <ModeRow name="Drafts" icon={PencilLine} count={drafts.waiting} modes={DRAFTS_MODES} mode={drafts.mode} typed={typed.mode} onMode={(mode) => onPick(draftsPatch(mode))} />}
                    {duplicates && typedDuplicates.named && (
                      <ModeRow name="Possible duplicates" icon={Copy} modes={DUPLICATES_MODES} mode={duplicates.mode} typed={typedDuplicates.mode} onMode={(mode) => onPick(duplicatesPatch(mode))} />
                    )}
                  </CommandGroup>
                </>
              )}
              {wanted &&
                fields.map((one) => {
                  const found = one.choices.filter((choice) => finds(one, choice.label, wanted)).slice(0, FOUND_PER_FIELD);
                  return (
                    found.length > 0 && (
                      <CommandGroup key={one.id} heading={one.label}>
                        {found.map((choice) => (
                          <ChoiceItem key={choice.key} field={one} choice={choice} onPick={onPick} />
                        ))}
                      </CommandGroup>
                    )
                  );
                })}
              <CommandEmpty>Nothing like that.</CommandEmpty>
            </CommandList>
          </Command>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A field that's filtering, with what's picked: a click opens its choices, the × takes the filter away. */
export function FieldChip({ field, onPick, open, onOpenChange }: { field: Field; onPick: (patch: Patch) => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const text = field.picked.length > 0 ? pickedText(field) : "any";
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <ButtonGroup>
        <PopoverTrigger asChild>
          <Button variant="secondary" size="sm" className="max-w-80 gap-1.5 pr-1.5" aria-label={`${field.label}: ${text}`} title={field.picked.join(", ")}>
            <span className="font-normal text-muted-foreground">{field.label}</span>
            <span className="truncate">{text}</span>
          </Button>
        </PopoverTrigger>
        <Button variant="secondary" size="sm" className="px-1.5 text-muted-foreground" title={`Remove the ${field.label.toLowerCase()} filter`} onClick={() => onPick(field.clear)}>
          <X />
          <span className="sr-only">Remove the {field.label.toLowerCase()} filter</span>
        </Button>
      </ButtonGroup>
      <PopoverContent align="start" className="w-72 p-0" aria-label={field.label}>
        <FieldChoices field={field} onPick={onPick} />
      </PopoverContent>
    </Popover>
  );
}
