/**
 * The mapping's own controls on the Settings page (PLAN.md milestone 25's "after it", and
 * milestone 28; core's mapping.ts): what a mapping setting's row gets in place of a plain field.
 * A Jira field's id with what the tool calls it and the other fields that would fit, to click
 * instead of typing; type names and priority names with what each counts as; and the boards
 * there are, to switch on. What the tool offers is what the worker found when it last looked
 * (GET /api/settings, `mappingFound`).
 *
 * Each saves on its own change, as every row does: a pick or a switch at once, a typed name or
 * id when I leave the field. Saving changes nothing in Jira or Azure DevOps; it has everything
 * read again, since every item is read differently with another mapping.
 */
import { connectionLineOf, connectionNameOf, foundIn, type FoundOf, type Source, KIND_LABELS, kindSchema, PRIORITY_LABELS, sameValue, statusCategorySchema, type AdoBoardRef, type FieldOption, type JiraFound, type Priority, type SettingsView, type StatusCategory } from "@planner/core";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { draftKeys, TextControl, useDraftText, type SettingControlProps } from "@/components/setting-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useSettings, useSettingsList } from "@/lib/queries";
import { listOfText, settingOfId, writtenOf } from "@/lib/setting-rows";

const hint = "text-xs text-muted-foreground";

/** What the tool has for a field, to click instead of typing an id. */
function Found({ options, onPick }: { options: FieldOption[]; onPick: (id: string) => void }) {
  if (options.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      Found:
      {options.map((option) => (
        <Button key={option.id} type="button" variant="outline" size="sm" className="h-6 px-2 text-xs font-normal" onClick={() => onPick(option.id)}>
          {option.name} ({option.id})
        </Button>
      ))}
    </span>
  );
}

/** What the worker found in the connection a setting is of (PLAN.md M40): each connection has its own to pick from. */
function useFound<Tool extends Source>(id: string, tool: Tool): FoundOf<Tool> | undefined {
  return foundIn(useSettings().data?.mappingFound, connectionNameOf(id) ?? "", tool);
}

/** Which of what was found in Jira each field setting picks from, by the line of the mapping it is. */
const JIRA_FIELDS: Readonly<Record<string, "storyPoints" | "sprint" | "rank" | "startDate">> = {
  storyPointsField: "storyPoints",
  sprintField: "sprint",
  rankField: "rank",
  startDateField: "startDate",
};

/** A Jira field's id, with what Jira calls it and the other fields that would fit. The start date may also be none at all. */
export function JiraFieldControl(props: SettingControlProps) {
  const { id, value, save } = props;
  const found: JiraFound | undefined = useFound(id, "jira");
  const line = connectionLineOf(id) ?? "";
  const kind = Object.hasOwn(JIRA_FIELDS, line) ? JIRA_FIELDS[line] : undefined;
  const options = (kind ? found?.[kind] : undefined) ?? [];
  const current = typeof value === "string" ? value : "";
  const name = options.find((option) => option.id === current)?.name;
  const mayBeNone = kind === "startDate";
  return (
    <div className="flex flex-col gap-1.5">
      <TextControl {...props} {...(value === null ? { placeholder: "None" } : {})} />
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${hint}`}>
        {name && <span>“{name}” in Jira.</span>}
        {value === null && <span>None: issues have a due date and no start.</span>}
        <Found options={options.filter((option) => option.id !== current)} onPick={(field) => save(field)} />
        {mayBeNone && value !== null && (
          <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-xs font-normal" onClick={() => save(null)}>
            No start date
          </Button>
        )}
      </div>
    </div>
  );
}

/** Azure DevOps's story points fields: a list, with what the tool has to add to it at a click. */
export function AdoPointsControl(props: SettingControlProps) {
  const found = useFound(props.id, "azure-devops");
  const listed = Array.isArray(props.value) ? props.value.map(String) : [];
  const options = (found?.storyPoints ?? []).filter((field) => !listed.includes(field)).map((field) => ({ id: field, name: field.split(".").at(-1) ?? field }));
  return (
    <div className="flex flex-col gap-1.5">
      <TextControl {...props} />
      <div className={`flex flex-col gap-1 ${hint}`}>
        <span>Several, separated by commas, when projects differ: each item uses the first it has.</span>
        <Found options={options} onPick={(field) => props.save([...listed, field])} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Names and what each counts as
// ---------------------------------------------------------------------------

/** A type name that counts as a kind, or a priority name that counts as a priority: one row of either list. */
interface Named<T> {
  name: string;
  value: T;
}

const namedOf = <T,>(record: unknown): Named<T>[] => Object.entries((record ?? {}) as Record<string, T>).map(([name, value]) => ({ name, value }));
/** Rows without a name are ones I added and left empty. */
const recordOf = <T,>(rows: Named<T>[]): Record<string, T> => Object.fromEntries(rows.filter((row) => row.name.trim()).map((row) => [row.name.trim(), row.value]));

/**
 * Names on the left, what each counts as on the right. A row is saved once it has a name: when
 * I leave its name, pick what it counts as, or remove it. The list follows what's saved unless
 * I'm changing it.
 */
function NamedList<T extends string | number>({ props, choices, words, first, placeholder, add }: { props: SettingControlProps; choices: readonly T[]; words: Record<T, string>; first: T; placeholder: string; add: string }) {
  const { id, value, save, touched } = props;
  const label = settingOfId(id, useSettingsList()).title;
  const [rows, setRows] = useState(() => namedOf<T>(value));
  const [dirty, setDirty] = useState(false);
  const [seen, setSeen] = useState(value);
  if (!sameValue(seen, value)) {
    setSeen(value);
    if (!dirty) setRows(namedOf<T>(value));
  }
  const edit = (next: Named<T>[]) => {
    if (!dirty) touched();
    setRows(next);
    setDirty(true);
  };
  /** Saves the rows that have a name, when that's another list than what's saved. A row still without a name stays, to be named. */
  const commit = (next: Named<T>[]) => {
    const unnamed = next.filter((row) => !row.name.trim());
    const record = recordOf(next);
    const settle = (saved: unknown) => {
      setRows([...namedOf<T>(saved), ...unnamed]);
      setDirty(unnamed.length > 0);
    };
    if (sameValue(record, value)) settle(value);
    else save(record, { onSuccess: (view: SettingsView) => settle(writtenOf(view, id)) });
  };
  const change = (next: Named<T>[]) => {
    edit(next);
    commit(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            value={row.name}
            placeholder={placeholder}
            aria-label={`${label}: name ${index + 1}`}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 md:text-sm"
            onChange={(event) => edit(rows.map((other, at) => (at === index ? { ...other, name: event.target.value } : other)))}
            onBlur={() => {
              if (dirty) commit(rows);
            }}
            onKeyDown={draftKeys(
              () => commit(rows),
              () => {
                setRows(namedOf<T>(value));
                setDirty(false);
                touched();
              },
            )}
          />
          <Select value={String(row.value)} onValueChange={(next) => change(rows.map((other, at) => (at === index ? { ...other, value: choices.find((choice) => String(choice) === next) ?? other.value } : other)))}>
            <SelectTrigger className="w-36" aria-label={`${label}: what "${row.name || "this name"}" counts as`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((choice) => (
                <SelectItem key={String(choice)} value={String(choice)}>
                  {words[choice]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove ${row.name || "this row"}`} onClick={() => change(rows.filter((_, at) => at !== index))}>
            <X />
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => edit([...rows, { name: "", value: first }])}>
          <Plus />
          {add}
        </Button>
      </div>
    </div>
  );
}

const KINDS = kindSchema.options;
const PRIORITIES: Priority[] = [1, 2, 3, 4];

/** Type names that count as another kind than their level or category says. */
export function KindsControl(props: SettingControlProps) {
  return <NamedList props={props} choices={KINDS} words={KIND_LABELS} first="bug" placeholder="Bug" add="Add a type" />;
}

const STATUS_CATEGORIES = statusCategorySchema.options;
const STATUS_CATEGORY_WORDS: Record<StatusCategory, string> = { todo: "To do", in_progress: "In progress", done: "Done" };

/** What a GitHub Project's Status option means, by the option's name, for the ones whose name doesn't say. */
export function StatusesControl(props: SettingControlProps) {
  return <NamedList props={props} choices={STATUS_CATEGORIES} words={STATUS_CATEGORY_WORDS} first="todo" placeholder="Triage" add="Add a Status" />;
}

/** Priority names of my own, beyond the ones sluis knows. */
export function PrioritiesControl(props: SettingControlProps) {
  return <NamedList props={props} choices={PRIORITIES} words={PRIORITY_LABELS} first={1} placeholder="Blocker" add="Add a priority" />;
}

// ---------------------------------------------------------------------------
// The boards
// ---------------------------------------------------------------------------

/** Boards to switch on or off, each saved as it's switched. `note` marks one that's saved but wasn't there at the last look. */
function Boards<B>({ boards, isOn, onToggle, empty }: { boards: { board: B; key: string; name: string; detail: string; note?: string | undefined }[]; isOn: (board: B) => boolean; onToggle: (board: B, on: boolean) => void; empty: string }) {
  if (boards.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y rounded-md border">
      {boards.map(({ board, key, name, detail, note }) => (
        <li key={key} className="flex items-center gap-3 px-3 py-2">
          <Switch size="sm" checked={isOn(board)} onCheckedChange={(on) => onToggle(board, on)} aria-label={`Read ${name} (${detail})`} />
          <span className="min-w-0 flex-1 text-sm">
            {name} <span className="text-muted-foreground">{detail}</span>
          </span>
          {note && <Badge variant="outline">{note}</Badge>}
        </li>
      ))}
    </ul>
  );
}

const BOARD_ID = /^[1-9]\d*$/;

/** Jira's boards: the ones found in the connected projects to switch on, and any other by its id. */
export function JiraBoardsControl({ id: setting, value, pending, save, touched }: SettingControlProps) {
  const found = useFound(setting, "jira")?.boards ?? [];
  const read = ((pending ? pending.value : value) as number[] | undefined) ?? [];
  const foundIds = new Set(found.map((board) => board.id));
  const listed = read.filter((id) => foundIds.has(id));
  const others = read.filter((id) => !foundIds.has(id));
  const draft = useDraftText(others.join(", "));
  const [problem, setProblem] = useState<string | null>(null);

  const commit = () => {
    if (!draft.dirty) return;
    const typed = listOfText(draft.text);
    if (!typed.every((part) => BOARD_ID.test(part))) {
      setProblem("A board's id is a number, such as 42: the one in the board's address. Separate several with commas.");
      return;
    }
    const next = [...new Set([...listed, ...typed.map(Number)])];
    if (sameValue(next, read)) draft.settle(others.join(", "));
    else save(next, { onSuccess: (view) => draft.settle(((view.values[setting] as number[] | undefined) ?? []).filter((id) => !foundIds.has(id)).join(", ")) });
  };

  return (
    <div className="flex flex-col gap-2">
      <Boards
        empty="No board was found in the connected projects yet."
        boards={found.map((board) => ({ board: board.id, key: String(board.id), name: board.name, detail: `${board.type}, ${board.project}, board ${board.id}` }))}
        isOn={(id) => read.includes(id)}
        onToggle={(id, on) => save(on ? [...listed, id, ...others] : read.filter((other) => other !== id))}
      />
      <Input
        value={draft.text}
        placeholder="Other boards, by id: 42, 57"
        aria-label="Other Jira boards, by id"
        aria-invalid={problem ? true : undefined}
        autoComplete="off"
        spellCheck={false}
        className="md:text-sm"
        onChange={(event) => {
          if (!draft.dirty) touched();
          setProblem(null);
          draft.type(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={draftKeys(commit, () => {
          setProblem(null);
          draft.settle(others.join(", "));
        })}
      />
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <p className={hint}>
        A board's columns and sprints are read, and where each card sits on it. Without a board the Board view has no columns from Jira. The field is for a board that isn't listed, such as one of
        another project: the number in its address.
      </p>
    </div>
  );
}

const boardKey = (board: AdoBoardRef) => JSON.stringify([board.project, board.team, board.backlog]);

/** Azure DevOps's team boards, one per backlog level, to switch on. */
export function AdoBoardsControl({ id, value, pending, save }: SettingControlProps) {
  const found = useFound(id, "azure-devops");
  const read = ((pending ? pending.value : value) as AdoBoardRef[] | undefined) ?? [];
  const foundKeys = new Set((found?.boards ?? []).map(boardKey));
  // What the look listed, then what's switched on and wasn't there: a team or board renamed since.
  const boards = [...(found?.boards ?? []), ...read.filter((board) => !foundKeys.has(boardKey(board)))];
  return (
    <div className="flex flex-col gap-2">
      <Boards
        empty="No team board was found in the connected projects yet."
        boards={boards.map((board) => ({ board, key: boardKey(board), name: `${board.team}: ${board.backlog}`, detail: board.project, note: found && !foundKeys.has(boardKey(board)) ? "Not found at the last look" : undefined }))}
        isOn={(board) => read.some((other) => boardKey(other) === boardKey(board))}
        onToggle={(board, on) => save(on ? [...read, board] : read.filter((other) => boardKey(other) !== boardKey(board)))}
      />
      <p className={hint}>A team's board for one backlog level. Its columns are read, and where each card sits on it. Without a board the Board view has no columns from Azure DevOps.</p>
    </div>
  );
}
