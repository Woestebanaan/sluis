/**
 * The full site's details, edited in place, draft first (PLAN.md, M14): in Fields, type (M19),
 * state, assignee, priority and sprint are a click away, points an input, and tags chips to add and
 * remove (tag-editor.tsx, M17); the title in the
 * header and the description in its category work the same way. A choice goes into the item's
 * drafts at once (lib/item-drafts.ts); nothing reaches the tool until I apply them from the header.
 *
 * Each field shows what the item will be once the drafts are applied. A field a draft changes
 * has the dashed outline drafts have, what the tool has and who drafted it on hover, and Keep
 * beside its label, which takes that field out of the draft again. The header's toggle shows
 * what the tool has instead (item-details.tsx).
 *
 * A new type goes into the draft with a state of that type (stateForNewType): the item's own when
 * the new type has it, which I can change before applying; Keep on the type puts that state back
 * too when the tool's type doesn't have it.
 *
 * A draft item, which isn't in the tool yet, edits the same way, in its own create draft, and
 * its tool, project and type are a choice too, until it's applied (lib/item-drafts.ts).
 *
 * Every field that can have an agent shows, with the pointer over it or the focus in it, the
 * button that starts a conversation about its memory in the agent's sidebar (PLAN.md M30,
 * field-agent.tsx): a + while it has none, the balloon once it has one. The description has it
 * right of its agent's button. A field I choose or set has its agent's button left of the
 * balloon once its memory is on, and what a press gives shows under the field
 * (field-suggestion.tsx), for a draft item too. The title has its agent's button as well, left
 * of its balloon: the title it writes from the description opens in the title's field, to change
 * and keep or to drop, as the description's improved wording opens in its editor. While their
 * memory says they may ask first, the question they ask goes to the agent's sidebar, and what
 * the chat agent writes from my answer opens in the same places (lib/ask-agent.tsx).
 */
import { projectChoices, projectChoiceOf } from "@/lib/new-item";
import { displayIdOf, END_DATE_LABELS, FIELD_AGENTS, PRIORITY_LABELS, SOURCE_LABELS, START_DATE_LABEL, stateForNewType, TOOLS, type FieldName, type Priority, type Source, type WorkItem } from "@planner/core";
import { cn } from "cn";
import { Loader2, Pencil, Undo2 } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DatePicker } from "@/components/date-picker";
import { DRAFT_OUTLINE, shownId } from "@/components/draft-mark";
import { AgentIcon, MemoryButton, ON_FIELD } from "@/components/field-agent";
import { FieldPressAnswer, FieldPressButton, useFieldPress } from "@/components/field-suggestion";
import { Markdown } from "@/components/markdown";
import { ItemTypeIcon, StateBadge } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { improveDescription, suggestTitle } from "@/lib/agent-writing";
import { hasFiles, imagesOf, imagesRefusal, useDescriptionImages } from "@/lib/description-images";
import { TagEditor } from "@/components/tag-editor";
import { assignablePeople, sprintsFor, statesOf, typesOf } from "@/lib/editing";
import type { ItemDraftRow, ItemDrafts } from "@/lib/item-drafts";
import { dateTime, dayDate, errorMessage, shortDate } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useAskAgent, useHandedSuggestion } from "@/lib/ask-agent";
import { useFieldAgent, useFieldAgentOn, useMeta } from "@/lib/queries";
import { useSendKeys } from "@/lib/shortcuts";
import { useFilterByTag } from "@/lib/tags";
import { labelsLabel, noSprintLabel, sprintLabel, stateLabel } from "@/lib/tools";
import { useConnectionTitle, useTellsToolsApart } from "@/lib/tools-in-use";

/** Radix's Select can't hold an empty value, so "none" gets a name of its own. */
const NONE = "__none";

/** Who drafted a field's value, and why, on hover over the field. */
export function draftedBy(row: Pick<ItemDraftRow, "author" | "reason" | "createdAt">): string {
  const why = row.reason.trim();
  return `Drafted by ${row.author === "agent" ? "the agent" : "you"}, ${dateTime(row.createdAt)}${why ? `. Why: ${why}` : ""}`;
}

/** What the tool has for a field, in words. */
function toolText(item: WorkItem, field: FieldName): string {
  switch (field) {
    case "title":
      return item.title;
    case "description":
      return item.description?.trim() ? "a description" : "no description";
    case "type":
      return item.source.type;
    case "state":
      return item.source.state || "no state";
    case "assigneeId":
      return item.assignee?.name ?? "Unassigned";
    case "priority":
      return item.priority ? PRIORITY_LABELS[item.priority] : "None";
    case "sprintId":
      return item.sprint?.name ?? "None";
    case "labels":
      return item.labels.length > 0 ? item.labels.join(", ") : "None";
    case "points":
      return item.estimate?.points !== undefined ? String(item.estimate.points) : "None";
    case "parentId":
      return item.parentId ? displayIdOf(item.parentId) : "No parent";
    case "startDate":
      return item.startDate ? dayDate(item.startDate) : "None";
    case "endDate":
      return item.endDate ? dayDate(item.endDate) : "None";
  }
}

/** On hover over a drafted value: what the tool has, and who drafted it and why. */
export function draftedTitle(fields: ItemDrafts, field: FieldName): string | undefined {
  const row = fields.byField.get(field);
  if (!row) return undefined;
  return `${SOURCE_LABELS[fields.item.source.system]} has: ${toolText(fields.item, field)}. ${draftedBy(row)}`;
}

/** Keep: the small undo beside something a draft changes, which takes that change out of the drafts. */
export function UndoDraftButton({ label, title, disabled, onClick, className }: { label: string; title: string; disabled: boolean; onClick: () => void; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-xs" className={cn("-my-1 size-5 shrink-0 text-muted-foreground", className)} aria-label={label} title={title} disabled={disabled} onClick={onClick}>
      <Undo2 />
    </Button>
  );
}

/**
 * Beside a drafted field's label: Keep, which takes the field out of its draft, so the item keeps what
 * the tool has. `also` are fields that go with it, such as a state the tool's type doesn't have.
 */
export function KeepButton({ fields, field, label, also = [], className }: { fields: ItemDrafts; field: FieldName; label: string; also?: FieldName[]; className?: string }) {
  if (!fields.byField.has(field)) return null;
  const tool = SOURCE_LABELS[fields.item.source.system];
  return (
    <UndoDraftButton
      className={className}
      label={`Keep what ${tool} has for ${label.toLowerCase()}`}
      title={`Keep what ${tool} has (${toolText(fields.item, field)}): take ${label.toLowerCase()} out of the draft`}
      disabled={fields.busy}
      onClick={() => void fields.keep(field, ...also)}
    />
  );
}

/** One field: its label, its control, and when a draft changes it, the outline and Keep. */
function Field({
  label,
  field,
  fields,
  keepAlso,
  className,
  children,
}: {
  label: string;
  field?: FieldName;
  fields?: ItemDrafts;
  /** Fields Keep takes out along with this one. */
  keepAlso?: FieldName[];
  className?: string;
  children: ReactNode;
}) {
  const drafted = field && fields?.byField.has(field) ? { field, fields } : null;
  // Its agent's button, once the field has a memory that's on (field-suggestion.tsx).
  const press = useFieldPress(field, fields);
  return (
    <div className={cn("group/field flex min-w-0 flex-col gap-0.5", className)} data-field={field} data-drafted={drafted ? "" : undefined}>
      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {drafted && <KeepButton fields={drafted.fields} field={drafted.field} label={label} {...(keepAlso ? { also: keepAlso } : {})} />}
        {/* Its agent's button, and right of it the + or the balloon: with the pointer over the field or the focus in it. As high as the label, so no row moves. */}
        {(press || field) && (
          <span className="-my-0.5 flex items-center">
            {press && <FieldPressButton press={press} className={ON_FIELD} />}
            {field && <MemoryButton field={field} className={cn("text-foreground", ON_FIELD)} />}
          </span>
        )}
      </dt>
      <dd className={cn("min-w-0 rounded-sm text-sm break-words", drafted && DRAFT_OUTLINE)} title={drafted ? draftedTitle(drafted.fields, drafted.field) : undefined}>
        {children}
      </dd>
      {press && <FieldPressAnswer press={press} />}
    </div>
  );
}

const trigger =
  "h-auto! w-full min-w-0 justify-between gap-1 rounded-sm border-transparent bg-transparent px-1 py-0.5 -mx-1 text-sm shadow-none hover:bg-accent focus-visible:border-ring dark:bg-transparent dark:hover:bg-accent [&>svg]:opacity-0 hover:[&>svg]:opacity-50 focus-visible:[&>svg]:opacity-50 data-[state=open]:[&>svg]:opacity-50";

/**
 * A choice from a list, a click away. The chosen value shows at once while it's saved into
 * the draft; once the details have it, they show it themselves.
 */
function ChoiceField({
  label,
  value,
  options,
  onChoose,
  shown,
  pinned = 0,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChoose: (value: string) => Promise<boolean>;
  /** What the trigger shows for the current value, when it's more than its words. */
  shown?: ReactNode;
  /** How many options at the top are kept apart from the rest by a line. */
  pinned?: number;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <Select
      value={chosen ?? value}
      onValueChange={(next) => {
        if (next === value) return;
        setChosen(next);
        void onChoose(next).finally(() => setChosen(null));
      }}
    >
      <SelectTrigger aria-label={label} className={trigger}>
        {chosen === null && shown ? <span className="flex min-w-0 items-center">{shown}</span> : <SelectValue />}
      </SelectTrigger>
      {/* Below the value, as a menu: lined up on the chosen option, a long list can start above the window. */}
      <SelectContent position="popper" align="start" className="max-h-72">
        {options.map((option, index) => (
          <Fragment key={option.value}>
            {index > 0 && index === pinned && <SelectSeparator />}
            <SelectItem value={option.value}>
              {option.label}
            </SelectItem>
          </Fragment>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Text that becomes an input when clicked. Enter or leaving it keeps the value, and Escape
 * puts it back. Escape is marked handled, so it doesn't collapse the details as well
 * (CollapseOnEscape). `check` says what's wrong with a value, and keeps the input open.
 */
/** A text a field opens with, and what's said under it meanwhile. A new one opens the field again. */
interface TextOffer {
  text: string;
  note: string;
}

function TextField({
  label,
  value,
  numeric,
  check,
  onSave,
  offer,
  inputClassName,
  children,
}: {
  label: string;
  value: string;
  numeric?: boolean;
  check?: (text: string) => string | null;
  onSave: (text: string) => Promise<boolean>;
  /** A text the field opens with, such as its agent's: changed, kept or dropped as one I typed. */
  offer?: TextOffer | null;
  inputClassName?: string;
  /** What shows while it isn't edited. Default: the value. */
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // What's said under the field while it holds an offered text.
  const [note, setNote] = useState<string | null>(null);
  const finished = useRef(false);

  const begin = () => {
    finished.current = false;
    setText(value);
    setProblem(null);
    setNote(null);
    setEditing(true);
  };
  useEffect(() => {
    if (!offer) return;
    finished.current = false;
    setText(offer.text);
    setProblem(null);
    setNote(offer.note);
    setEditing(true);
  }, [offer]);
  const finish = (keep: boolean) => {
    if (finished.current) return;
    if (!keep || text.trim() === value.trim()) {
      finished.current = true;
      setEditing(false);
      return;
    }
    const wrong = check?.(text.trim()) ?? null;
    if (wrong) {
      setProblem(wrong);
      return;
    }
    finished.current = true;
    setEditing(false);
    setSaving(text.trim());
    void onSave(text.trim()).finally(() => setSaving(null));
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };

  if (editing) {
    return (
      <span className="flex min-w-0 flex-col gap-1">
        <input
          autoFocus
          aria-label={label}
          aria-invalid={problem !== null}
          inputMode={numeric ? "decimal" : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
          }}
          onKeyDown={keys}
          onBlur={() => finish(true)}
          className={cn(
            "-mx-1 h-7 w-[calc(100%+0.5rem)] min-w-0 rounded-sm border border-input bg-background px-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive",
            inputClassName,
          )}
        />
        {problem ? (
          <span role="alert" className="text-xs text-destructive">
            {problem}
          </span>
        ) : (
          note && <span className="text-xs font-normal text-muted-foreground">{note}</span>
        )}
      </span>
    );
  }
  const current = saving ?? value;
  return (
    <button
      type="button"
      aria-label={`${label}: ${current || "None"}`}
      title={`Click to change ${label.toLowerCase()}`}
      onClick={begin}
      className={cn(
        "-mx-1 block w-[calc(100%+0.5rem)] min-w-0 rounded-sm px-1 py-0.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
        saving !== null && "opacity-60",
      )}
    >
      {saving !== null ? saving || "None" : (children ?? (current || "None"))}
    </button>
  );
}

/**
 * A planning date in place: a click opens a calendar (date-picker.tsx). Picking a day saves it,
 * Clear takes the date away, Escape or a click outside changes nothing. A draft like any other
 * field. With no date yet the calendar opens on `openOn`, the item's other date.
 */
function DateField({ label, value, openOn, onSave }: { label: string; value: string | undefined; openOn?: string | undefined; onSave: (day: string | null) => Promise<boolean> }) {
  const [saving, setSaving] = useState<string | null>(null);

  const save = (day: string) => {
    setSaving(day);
    void onSave(day === "" ? null : day).finally(() => setSaving(null));
  };
  const current = saving ?? value ?? "";
  const shown = current ? dayDate(current) : "None";
  return (
    <DatePicker label={label} value={value ?? ""} openOn={openOn} onChange={save}>
      <button
        type="button"
        aria-label={`${label}: ${shown}`}
        title={`Click to change the ${label.toLowerCase()}`}
        className={cn(
          "-mx-1 block w-[calc(100%+0.5rem)] min-w-0 rounded-sm px-1 py-0.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          saving !== null && "opacity-60",
        )}
      >
        {shown}
      </button>
    </DatePicker>
  );
}

const pointsProblem = (text: string) => {
  if (text === "") return null;
  const points = Number(text);
  return Number.isFinite(points) && points >= 0 ? null : "Points have to be a number, 0 or more.";
};


const AGENTS_TITLE = "The agent's title: Enter keeps it, Esc keeps yours.";

/**
 * The question of a field I write, asked in the agent's sidebar (PLAN.md M30, May ask first): a
 * new conversation opens there with it, and a note here says where it went.
 */
function useWrittenQuestion(field: "title" | "description", fields: ItemDrafts): (question: string) => void {
  const memory = useFieldAgent(field)?.memory;
  const { askFieldQuestion } = useAskAgent();
  const { label } = FIELD_AGENTS[field];
  return (question) => {
    if (!memory) return;
    askFieldQuestion({
      field,
      itemId: fields.item.id,
      itemLabel: shownId(fields.item),
      itemTitle: (fields.drafted.title ?? "").slice(0, 300),
      question: question.slice(0, 600),
      task: memory.task,
      entries: memory.entries.map((entry) => entry.text),
    });
    toast.add({ type: "info", title: `${label}'s agent has a question`, description: "It's in the agent's sidebar. Answer it there, and what it writes opens here.", timeout: 8_000, priority: "low" });
  };
}

/** The title in the header, in place, with Keep at its end while a draft changes it. */
export function TitleField({ fields }: { fields: ItemDrafts }) {
  const drafted = fields.byField.has("title");
  // The title's agent: AI is on, and so is its memory (PLAN.md M30).
  const ai = useFieldAgentOn("title");
  const [writing, setWriting] = useState(false);
  const [offer, setOffer] = useState<TextOffer | null>(null);
  const asked = useRef<AbortController | null>(null);
  const itemId = fields.item.id;

  // Another item, or the details closed: its title isn't wanted any more.
  useEffect(
    () => () => {
      asked.current?.abort();
      asked.current = null;
      setWriting(false);
      setOffer(null);
    },
    [itemId],
  );

  // While its memory says it may ask first, it asks in the sidebar, and what the chat agent writes
  // from my answer opens here as its own title does.
  const askInSidebar = useWrittenQuestion("title", fields);
  useHandedSuggestion(itemId, "title", (handed) => {
    if (handed.kind === "text") setOffer({ text: handed.text, note: AGENTS_TITLE });
  });

  /** The agent's title for the description, in the title's field: nothing is drafted until I keep it there. */
  const write = async () => {
    const description = fields.drafted.description?.trim() ?? "";
    if (!description) {
      toast.add({ type: "info", title: "Write the description first", description: "The agent makes the title from it.", timeout: 8_000, priority: "low" });
      return;
    }
    asked.current?.abort();
    const controller = new AbortController();
    asked.current = controller;
    setWriting(true);
    try {
      const written = await suggestTitle(description, controller.signal);
      if (controller.signal.aborted) return;
      if ("question" in written) askInSidebar(written.question);
      else setOffer({ text: written.text, note: AGENTS_TITLE });
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.add({ type: "error", title: "The agent couldn't write a title", description: errorMessage(error, "Try again in a minute."), timeout: 10_000, priority: "high" });
    } finally {
      if (asked.current === controller) {
        asked.current = null;
        setWriting(false);
      }
    }
  };

  return (
    <div data-field="title" data-drafted={drafted ? "" : undefined} className="group/field flex items-start gap-1">
      <h2 className={cn("min-w-0 flex-1 rounded-sm text-base leading-snug font-semibold text-balance", drafted && DRAFT_OUTLINE)} title={draftedTitle(fields, "title")}>
        <TextField
          label="Title"
          value={fields.drafted.title}
          check={(text) => (text ? null : "An item needs a title.")}
          onSave={(title) => fields.set({ title })}
          offer={offer}
          inputClassName="h-auto py-0.5 text-base leading-snug font-semibold"
        />
      </h2>
      {drafted && <KeepButton fields={fields} field="title" label="Title" className="my-0.5 ml-1" />}
      {/* Its agent's button, and right of it the + or the balloon, as a field in Fields has them. */}
      <span className="my-0.5 flex shrink-0 items-center">
        {ai && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            // Shown while it writes, wherever the pointer is.
            className={cn("size-5 text-foreground", !writing && ON_FIELD)}
            aria-label="Write the title from the description"
            title={writing ? "The agent is writing a title…" : "Let the agent write the title from the description: you see it before anything is drafted"}
            aria-busy={writing || undefined}
            disabled={writing || fields.busy}
            onClick={() => void write()}
          >
            {writing ? <Loader2 className="animate-spin" /> : <AgentIcon />}
          </Button>
        )}
        <MemoryButton field="title" className={ON_FIELD} />
      </span>
    </div>
  );
}

/** An item's planning dates as its tool has them, in the tool's words (PLAN.md M20). Both always, as the fields in place have them. */
export function PlanningDates({ item }: { item: WorkItem }) {
  return (
    <>
      <Field label={START_DATE_LABEL}>{item.startDate ? dayDate(item.startDate) : "None"}</Field>
      <Field label={END_DATE_LABELS[item.source.system]}>{item.endDate ? dayDate(item.endDate) : "None"}</Field>
    </>
  );
}

/** The Fields category: every field in place. */
export function FieldsInPlace({ fields }: { fields: ItemDrafts }) {
  const { data: meta } = useMeta();
  const me = useMe();
  const { item, drafted } = fields;
  const system = item.source.system;
  const filterByTag = useFilterByTag();
  const tool = SOURCE_LABELS[system];
  // A drafted type brings its own states; the tool's state stays a choice only while the type does.
  const retyped = drafted.source.type !== item.source.type;
  const states = statesOf(meta, item.source, drafted.source.type);
  const people = assignablePeople(meta, item.source);
  const sprints = sprintsFor(meta, item.source);
  // The values the item has now, in the tool and in its drafts, stay in each list even when the sync doesn't offer them.
  const stateNames = [...new Set([drafted.source.state, ...(retyped ? [] : [item.source.state]), ...states.map((s) => s.name)].filter(Boolean))];
  const known = (list: { id: string; name: string }[], ...extra: ({ id: string; name: string } | undefined)[]) => {
    const all = [...list];
    for (const one of extra) if (one && !all.some((other) => other.id === one.id)) all.unshift(one);
    return all;
  };
  // Me and Unassigned at the top, the rest by name.
  const peopleShown = known(people, drafted.assignee, item.assignee);
  const myself = peopleShown.find((person) => me.ids.includes(person.id));
  const assignees = [
    ...(myself ? [{ value: myself.id, label: myself.name }] : []),
    { value: NONE, label: "Unassigned" },
    ...peopleShown.filter((person) => person !== myself).map((person) => ({ value: person.id, label: person.name })),
  ];
  const sprintsShown = known(sprints, drafted.sprint, item.sprint);
  const points = drafted.estimate?.points !== undefined ? String(drafted.estimate.points) : "";
  const typeShown = (
    <span className="flex items-center gap-1.5">
      <ItemTypeIcon item={drafted} />
      {drafted.source.type}
    </span>
  );
  // A draft item moves to another tool, project or type until it's applied; a synced item can't.
  const { setTarget } = fields;
  // Whose the item is goes unsaid, and unasked of a new one, while one tool is in use (PLAN.md M40, part 2).
  const tellsApart = useTellsToolsApart();
  // And which connection of its tool, while the tool has more than one: two sites each have a SHOP-14.
  const connection = useConnectionTitle(item);
  const tools = [...new Set((meta?.projects ?? []).map((project) => project.source))];
  // A project is one connection's: two of a tool can each have one of a key, so a choice says both.
  const projects = projectChoices(meta, system);
  const projectNow = projectChoiceOf(meta, item.source);
  const projectsShown = projects.some((one) => one.value === projectNow) ? projects : [{ value: projectNow, label: item.source.project }, ...projects];
  const chooseProject = async (value: string) => {
    const chosen = projects.find((one) => one.value === value);
    return chosen && setTarget ? setTarget({ project: chosen.project, connection: chosen.connection }) : false;
  };
  const types = typesOf(meta, item.source).map((type) => type.name);
  const withCurrent = (list: string[], current: string) => (list.includes(current) ? list : [current, ...list]);
  // A new type for an item in its tool goes with a state of that type: the one it has, when the type has it too.
  const retype = (type: string) => {
    const state = stateForNewType(statesOf(meta, item.source, type), { state: drafted.source.state, status: drafted.status });
    return fields.set({ type, ...(state ? { state } : {}) });
  };
  // Keep on the type: the drafted state goes too when the tool's type doesn't have it.
  const toolStates = statesOf(meta, item.source, item.source.type);
  const keepWithType: FieldName[] = fields.byField.has("state") && toolStates.length > 0 && !toolStates.some((s) => s.name === drafted.source.state) ? ["state"] : [];

  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
      {setTarget ? (
        <>
          {(tellsApart || tools.length > 1) && (
            <Field label="Tool">
              <ChoiceField
                label="Tool"
                value={system}
                options={withCurrent(tools, system).map((one) => ({ value: one, label: SOURCE_LABELS[one as Source] }))}
                onChoose={(next) => setTarget({ system: next as Source })}
              />
            </Field>
          )}
          <Field label="Project">
            <ChoiceField label="Project" value={projectNow} options={projectsShown.map(({ value, label }) => ({ value, label }))} onChoose={chooseProject} />
          </Field>
          {/* A draft item's type has its agent too: Use moves the draft to that type, as choosing it does. */}
          <Field label="Type" field="type" fields={fields}>
            <ChoiceField label="Type" value={item.source.type} options={withCurrent(types, item.source.type).map((name) => ({ value: name, label: name }))} onChoose={(type) => setTarget({ type })} shown={typeShown} />
          </Field>
        </>
      ) : (
        <>
          {tellsApart && <Field label="Tool">{tool}</Field>}
          {connection && <Field label="Connection">{connection}</Field>}
          <Field label="Project">{item.source.project}</Field>
          <Field label="Type" field="type" fields={fields} keepAlso={keepWithType}>
            <ChoiceField
              label="Type"
              value={drafted.source.type}
              options={withCurrent(withCurrent(types, item.source.type), drafted.source.type).map((name) => ({ value: name, label: name }))}
              onChoose={retype}
              shown={typeShown}
            />
          </Field>
        </>
      )}
      <Field label={stateLabel(system)} field="state" fields={fields}>
        <ChoiceField
          label={stateLabel(system)}
          value={drafted.source.state || NONE}
          // A new item starts in the state its tool gives it, unless one is chosen.
          options={[...(fields.newItem ? [{ value: NONE, label: `Set by ${tool}` }] : []), ...stateNames.map((name) => ({ value: name, label: name }))]}
          pinned={fields.newItem ? 1 : 0}
          onChoose={(state) => (state === NONE ? fields.keep("state") : fields.set({ state }))}
          shown={drafted.source.state ? <StateBadge item={drafted} className="w-fit" /> : <span className="text-muted-foreground">Set by {tool} when it's created</span>}
        />
      </Field>
      <Field label="Assignee" field="assigneeId" fields={fields}>
        <ChoiceField
          label="Assignee"
          value={drafted.assignee?.id ?? NONE}
          options={assignees}
          pinned={myself ? 2 : 1}
          onChoose={(id) => fields.set({ assigneeId: id === NONE ? null : id })}
        />
      </Field>
      <Field label="Priority" field="priority" fields={fields}>
        <ChoiceField
          label="Priority"
          value={drafted.priority ? String(drafted.priority) : NONE}
          // The tools can't clear a priority, so "None" only shows while there is none.
          options={[...(drafted.priority ? [] : [{ value: NONE, label: "None" }]), ...([1, 2, 3, 4] as Priority[]).map((p) => ({ value: String(p), label: PRIORITY_LABELS[p] }))]}
          onChoose={(value) => (value === NONE ? Promise.resolve(true) : fields.set({ priority: Number(value) as Priority }))}
        />
      </Field>
      <Field label={sprintLabel(system)} field="sprintId" fields={fields}>
        <ChoiceField
          label={sprintLabel(system)}
          value={drafted.sprint?.id ?? NONE}
          options={[
            { value: NONE, label: noSprintLabel(system) },
            ...sprintsShown.map((sprint) => {
              const state = sprints.find((s) => s.id === sprint.id)?.state;
              return { value: sprint.id, label: `${sprint.name}${state === "active" ? " (current)" : state === "closed" ? " (finished)" : ""}` };
            }),
          ]}
          onChoose={(id) => fields.set({ sprintId: id === NONE ? null : id })}
        />
      </Field>
      <Field label="Points" field="points" fields={fields}>
        <TextField label="Points" numeric value={points} check={pointsProblem} onSave={(text) => fields.set({ points: text === "" ? null : Number(text) })} />
      </Field>
      {drafted.estimate?.remainingHours !== undefined && <Field label="Hours left">{drafted.estimate.remainingHours}</Field>}
      <Field label={START_DATE_LABEL} field="startDate" fields={fields}>
        <DateField label={START_DATE_LABEL} value={drafted.startDate} openOn={drafted.endDate} onSave={(startDate) => fields.set({ startDate })} />
      </Field>
      <Field label={END_DATE_LABELS[system]} field="endDate" fields={fields}>
        <DateField label={END_DATE_LABELS[system]} value={drafted.endDate} openOn={drafted.startDate} onSave={(endDate) => fields.set({ endDate })} />
      </Field>
      <Field label={labelsLabel(system)} field="labels" fields={fields} className="col-span-2">
        <TagEditor
          source={system}
          project={drafted.source.project}
          value={drafted.labels}
          onChange={(labels) => void fields.set({ labels })}
          // A draft item's tags aren't anywhere yet to filter by.
          {...(fields.newItem ? {} : { onPick: filterByTag })}
        />
      </Field>
      {fields.newItem ? (
        <Field label="Drafted">{dateTime(item.createdAt)}</Field>
      ) : (
        <>
          <Field label="Created">{shortDate(item.createdAt)}</Field>
          <Field label="Updated">{dateTime(item.updatedAt)}</Field>
        </>
      )}
    </dl>
  );
}

/**
 * The description, in place: its Markdown, rendered, which a click turns into a text area with the
 * text as written, in the details' own type (a link in it still opens, and selecting text to copy
 * doesn't start an edit). Save or send's shortcut (⌘Enter or Ctrl+Enter), Save draft or
 * leaving it keeps the text in the draft; Escape and Cancel put it back. Escape is marked
 * handled, so the details stay. Going to another window (to copy a screenshot, say) isn't leaving it.
 *
 * An image pasted while the description only shows, or dropped on it, opens the text area with
 * the image at the end (a paste only when no other field has the focus).
 *
 * Beside the pencil, the agent's button improves the wording (lib/agent-writing.ts): its version
 * opens in the same text area, to read, change, and keep with Save draft or drop with Cancel.
 * The button is there only while AI is on (Settings, under AI).
 */
export function DescriptionField({ fields }: { fields: ItemDrafts }) {
  const value = fields.drafted.description ?? "";
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState<string | null>(null);
  // What it says now: text on its way to the draft is the description already.
  const shown = saving ?? value;
  // The agent improving the wording, and whether the editor holds its version.
  const [improving, setImproving] = useState(false);
  const [improved, setImproved] = useState(false);
  const improvement = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // Files the text area opened for, put in once it's there.
  const waitingFiles = useRef<readonly File[]>([]);
  const finished = useRef(false);
  // The description's agent: AI is on, and so is its memory (PLAN.md M30).
  const ai = useFieldAgentOn("description");
  const drafted = fields.byField.has("description");
  const system = fields.item.source.system;
  const itemId = fields.item.id;
  // An image pasted or dropped in goes in at the cursor, once it's stored here (lib/description-images.ts).
  const images = useDescriptionImages({ update: setText, refusal: imagesRefusal(system) });

  // Another item, or the details closed: its improvement isn't wanted any more.
  useEffect(
    () => () => {
      improvement.current?.abort();
      improvement.current = null;
      setImproving(false);
    },
    [itemId],
  );

  const begin = () => {
    finished.current = false;
    setText(shown);
    setImproved(false);
    setEditing(true);
  };
  const beginWith = (files: readonly File[]) => {
    begin();
    // At the end, on a line of its own. What's left of it when nothing goes in isn't kept (finish trims).
    if (shown.trim()) setText(`${shown.trimEnd()}\n\n`);
    waitingFiles.current = files;
  };
  useEffect(() => {
    const files = waitingFiles.current;
    if (!editing || !area.current || files.length === 0) return;
    waitingFiles.current = [];
    area.current.setSelectionRange(area.current.value.length, area.current.value.length);
    images.add(area.current, files);
  }, [editing, images]);

  // An image pasted while the description shows, when the paste isn't another field's or a dialog's.
  const pasted = useRef<(event: ClipboardEvent) => void>(() => {});
  pasted.current = (event) => {
    if (editing || improving || event.defaultPrevented) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.isContentEditable || target?.closest("input, textarea, select, [role=dialog], [role=alertdialog]")) return;
    const files = imagesOf(event.clipboardData?.files);
    if (files.length === 0) return;
    event.preventDefault();
    beginWith(files);
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => pasted.current(event);
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  /** The agent's wording, open in the editor: nothing is drafted until I save it there. */
  const openImproved = (better: string) => {
    finished.current = false;
    setText(better);
    setImproved(true);
    setEditing(true);
  };
  // As the title's: a question goes to the sidebar, and what the chat agent writes from my answer opens here.
  const askInSidebar = useWrittenQuestion("description", fields);
  // Not while I'm writing in it: what was handed over waits until I'm done, and opens then.
  useHandedSuggestion(editing ? undefined : fields.item.id, "description", (handed) => {
    if (handed.kind === "text") openImproved(handed.text);
  });

  const improve = async () => {
    improvement.current?.abort();
    const controller = new AbortController();
    improvement.current = controller;
    setImproving(true);
    try {
      const written = await improveDescription(shown, controller.signal);
      if (controller.signal.aborted) return;
      if ("question" in written) askInSidebar(written.question);
      else openImproved(written.text);
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.add({
        type: "error",
        title: "The agent couldn't improve the description",
        description: errorMessage(error, "Try again in a minute."),
        timeout: 10_000,
        priority: "high",
      });
    } finally {
      if (improvement.current === controller) {
        improvement.current = null;
        setImproving(false);
      }
    }
  };
  const finish = (keep: boolean) => {
    // Saving waits for an image that's still being stored; Cancel doesn't.
    if (finished.current || (keep && images.uploading)) return;
    finished.current = true;
    setEditing(false);
    setImproved(false);
    const next = text.trimEnd();
    if (!keep || next === shown.trimEnd()) return;
    setSaving(next);
    void fields.set({ description: next }).finally(() => setSaving((now) => (now === next ? null : now)));
  };
  // The details go to another item without a click here first (a notification, Back): kept, as leaving it is.
  const leave = useRef(() => {});
  leave.current = () => {
    if (editing) finish(true);
  };
  useEffect(() => () => leave.current(), []);
  const send = useSendKeys();
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
    if (send.pressed(event)) {
      event.preventDefault();
      finish(true);
    }
  };
  // The buttons keep the focus in the text area, so leaving it doesn't save before Cancel.
  const stayFocused = (event: { preventDefault: () => void }) => event.preventDefault();

  if (editing) {
    return (
      <div ref={box} className="flex flex-col gap-2">
        <Textarea
          ref={area}
          autoFocus
          aria-label="Description"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={keys}
          {...images.handlers}
          // Leaving for something outside the editor keeps it, as in the fields. Not leaving the window,
          // where the text area stays the page's focused element: I come back to paste what I copied there.
          onBlur={(event) => document.activeElement !== event.currentTarget && !box.current?.contains(event.relatedTarget as Node | null) && finish(true)}
          rows={14}
          // The text as written, Markdown and all, in the details' own type; shown, it's rendered.
          className="max-h-[60dvh] min-h-40 overflow-y-auto text-sm leading-relaxed"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="xs" disabled={images.uploading} onMouseDown={stayFocused} onClick={() => finish(true)}>
            {images.uploading ? "Adding the image…" : "Save draft"}
          </Button>
          <Button type="button" size="xs" variant="outline" onMouseDown={stayFocused} onClick={() => finish(false)}>
            Cancel
          </Button>
          <p className="text-xs text-muted-foreground">
            {improved ? "The agent's version: Save draft keeps it, Cancel keeps yours. " : ""}
            Markdown{imagesRefusal(system) ? "" : ", and paste or drop an image to put it in"}. {SOURCE_LABELS[system]} gets it as {TOOLS[system].words.descriptionFormat}.
          </p>
        </div>
        {images.problem && (
          <p role="alert" className="text-xs text-destructive">
            {images.problem}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn("group relative rounded-sm", drafted && DRAFT_OUTLINE, saving !== null && "opacity-60")}
      data-field="description"
      data-drafted={drafted ? "" : undefined}
      title={draftedTitle(fields, "description")}
      onDragOver={(event) => {
        if (improving || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        if (improving || !hasFiles(event)) return;
        event.preventDefault();
        beginWith([...event.dataTransfer.files]);
      }}
    >
      {shown.trim() ? (
        <>
          {/* A click on the text edits it. The button is the same for the keyboard. */}
          <div
            className="-mx-1 cursor-text rounded-sm px-1 py-0.5 hover:bg-accent"
            onClick={(event) => {
              if ((event.target as Element).closest("a, button") || window.getSelection()?.toString()) return;
              begin();
            }}
          >
            <Markdown>{shown}</Markdown>
          </div>
          {/* On hover or focus, and while the agent is at it. */}
          <div
            className={cn("absolute top-0 right-0 flex gap-0.5 rounded-sm bg-background opacity-0 group-hover:opacity-100 focus-within:opacity-100", improving && "opacity-100")}
          >
            {ai && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Improve the description with the agent"
                title={improving ? "The agent is improving the wording…" : "Let the agent improve the wording: you see its version before anything is drafted"}
                aria-busy={improving || undefined}
                disabled={improving || fields.busy}
                onClick={() => void improve()}
              >
                {improving ? <Loader2 className="animate-spin" /> : <AgentIcon />}
              </Button>
            )}
            {/* Right of its agent's button, and there while that agent is switched off too. */}
            <MemoryButton field="description" className="size-6" />
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Edit the description" title="Edit the description" disabled={improving} onClick={begin}>
              <Pencil />
            </Button>
          </div>
        </>
      ) : (
        <>
          <button
            type="button"
            className={cn(
              "-mx-1 w-[calc(100%+0.5rem)] rounded-sm px-1 py-0.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
            )}
            onClick={begin}
          >
            No description. Click to add one.
          </button>
          {/* With nothing to improve there's no agent's button, and the balloon stands alone. */}
          <div className="absolute top-0 right-0 flex rounded-sm bg-background opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <MemoryButton field="description" className="size-6" />
          </div>
        </>
      )}
    </div>
  );
}
