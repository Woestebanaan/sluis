/**
 * The mapping on the settings page (PLAN.md milestone 25's "after it"; core's mapping.ts): for
 * each connected tool, which of its fields hold story points, the sprint and the dates, which
 * type names count as which kind, and which boards are read. It used to be a file, mapping.yaml.
 *
 * The worker looks in a tool before its first read and fills these in, and looks again at each
 * full sync, so the page has what the tool offers to pick from: the fields that look right, and
 * the boards there are. What I save here is what counts. Saving changes nothing in Jira or
 * Azure DevOps; it starts a full sync, since every item is read differently with another mapping.
 */
import {
  KIND_LABELS,
  kindSchema,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  type AdoBoardRef,
  type AdoMapping,
  type AdoMappingInput,
  type FieldOption,
  type JiraMapping,
  type JiraMappingInput,
  type Kind,
  type Priority,
  type SettingsView,
  type Source,
} from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { Field, FormActions, TextField } from "@/components/settings-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useSettings } from "@/lib/queries";

const KINDS = kindSchema.options;
const PRIORITIES: Priority[] = [1, 2, 3, 4];

/** A type name that counts as a kind, or a priority name that counts as a priority: one row of either list. */
interface Named<T> {
  name: string;
  value: T;
}

const namedOf = <T,>(record: Record<string, T>): Named<T>[] => Object.entries(record).map(([name, value]) => ({ name, value }));
/** Rows without a name are ones I added and left empty. */
const recordOf = <T,>(rows: Named<T>[]): Record<string, T> => Object.fromEntries(rows.filter((row) => row.name.trim()).map((row) => [row.name.trim(), row.value]));

const listOf = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const boardKey = (board: AdoBoardRef) => JSON.stringify([board.project, board.team, board.backlog]);

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border bg-muted/50 p-3 text-sm">{children}</p>;
}

/** What the tool has for a field, to click instead of typing an id. */
function Found({ options, current, onPick }: { options: FieldOption[]; current: string; onPick: (id: string) => void }) {
  const others = options.filter((option) => option.id !== current.trim());
  if (others.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      Found:
      {others.map((option) => (
        <Button key={option.id} type="button" variant="outline" size="sm" className="h-6 px-2 text-xs font-normal" onClick={() => onPick(option.id)}>
          {option.name} ({option.id})
        </Button>
      ))}
    </span>
  );
}

/** The name the tool gives the field that's filled in, when the worker saw it. */
const nameOf = (options: FieldOption[], id: string) => options.find((option) => option.id === id.trim())?.name;

/** A field id, with what the tool calls it and the other fields that would fit. */
function FieldId({ label, hint, value, onChange, options = [], invalid, placeholder }: { label: string; hint: string; value: string; onChange: (value: string) => void; options?: FieldOption[]; invalid?: string | undefined; placeholder?: string }) {
  const name = nameOf(options, value);
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      invalid={invalid}
      {...(placeholder ? { placeholder } : {})}
      hint={
        <span className="flex flex-col gap-1">
          <span>
            {name ? `"${name}" in Jira. ` : ""}
            {hint}
          </span>
          <Found options={options} current={value} onPick={onChange} />
        </span>
      }
    />
  );
}

/** Names on the left, what each counts as on the right: type names to kinds, or priority names to priorities. */
function NamedList<T extends string | number>({
  label,
  hint,
  rows,
  onChange,
  choices,
  words,
  first,
  placeholder,
  add,
}: {
  label: string;
  hint: string;
  rows: Named<T>[];
  onChange: (rows: Named<T>[]) => void;
  choices: readonly T[];
  words: Record<T, string>;
  first: T;
  placeholder: string;
  add: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-labelledby={id}>
      <span id={id} className="text-sm leading-none font-medium">
        {label}
      </span>
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            value={row.name}
            placeholder={placeholder}
            aria-label={`${label}: name ${index + 1}`}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 md:text-sm"
            onChange={(event) => onChange(rows.map((other, at) => (at === index ? { ...other, name: event.target.value } : other)))}
          />
          <Select value={String(row.value)} onValueChange={(next) => onChange(rows.map((other, at) => (at === index ? { ...other, value: choices.find((choice) => String(choice) === next) ?? other.value } : other)))}>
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
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove ${row.name || "this row"}`} onClick={() => onChange(rows.filter((_, at) => at !== index))}>
            <X />
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { name: "", value: first }])}>
          <Plus />
          {add}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Boards to switch on or off. `note` marks one that's saved but wasn't there at the last look. */
function Boards<B>({ label, hint, boards, isOn, onToggle, empty }: { label: string; hint: string; boards: { board: B; key: string; name: string; detail: string; note?: string | undefined }[]; isOn: (board: B) => boolean; onToggle: (board: B, on: boolean) => void; empty: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-labelledby={id}>
      <span id={id} className="text-sm leading-none font-medium">
        {label}
      </span>
      {boards.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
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
      )}
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/** When the worker last looked in the tool, what it couldn't read then, and a way to have it look now. */
function Looked({ tool, at, problems, missing }: { tool: Source; at: string | undefined; problems: string[]; missing: boolean }) {
  const client = useQueryClient();
  const name = SOURCE_LABELS[tool];
  const look = useMutation({
    mutationFn: () => api.runJob("full"),
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }),
  });
  return (
    <div className="flex flex-col gap-2">
      {missing && (
        <Note>
          {!at
            ? `sluis hasn't looked in ${name} yet. It does before the first read, which starts by itself once ${name} has a read token; then these are filled in.`
            : problems.length > 0
              ? `sluis looked in ${name} and couldn't read what it needs, so nothing is read from it yet. Fix what's below and select Look again, or fill these in and save.`
              : `sluis looked in ${name} and couldn't settle these by itself, so nothing is read from it yet. Fill them in and save.`}
        </Note>
      )}
      {problems.map((problem) => (
        <Problem key={problem} text={problem} />
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{at ? `What ${name} offers here is as sluis found it on ${dateTime(at)}.` : `Nothing was found in ${name} yet.`}</span>
        <Button type="button" variant="outline" size="sm" className="h-7" disabled={look.isPending} title={"Starts the full sync, which looks in the tools first"} onClick={() => look.mutate()}>
          <RefreshCw />
          Look again
        </Button>
        {look.isSuccess && <span role="status">The full sync was started. This page follows when it has looked.</span>}
      </div>
      {look.isError && <Problem text={errorMessage(look.error)} />}
    </div>
  );
}

/** A tool's form in its box, as the connections have theirs. */
function ToolBox({ tool, state, children }: { tool: Source; state: string; children: ReactNode }) {
  return (
    <section aria-label={`${SOURCE_LABELS[tool]} mapping`} className="flex flex-col gap-4 rounded-lg border p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{SOURCE_LABELS[tool]}</h3>
        <Badge variant={state === "In use" ? "secondary" : "outline"}>{state}</Badge>
      </header>
      {children}
    </section>
  );
}

/** A form that follows what's saved, unless I'm changing it: the worker fills a part in while the page is open. */
function useDraft<D>(stored: D): [D, (draft: D) => void, boolean] {
  const [draft, setDraft] = useState(stored);
  const [seen, setSeen] = useState(stored);
  if (!same(seen, stored)) {
    setSeen(stored);
    if (same(draft, seen)) setDraft(stored);
  }
  return [draft, setDraft, !same(draft, stored)];
}

function useSave<I>(send: (input: I) => Promise<SettingsView>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (next) => {
      client.setQueryData(queryKeys.settings, next);
      // What the app can change follows the mapping, and saving starts the full sync.
      void client.invalidateQueries({ queryKey: queryKeys.meta });
      void client.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

// ---------------------------------------------------------------------------
// Jira
// ---------------------------------------------------------------------------

interface JiraDraft {
  storyPointsField: string;
  sprintField: string;
  rankField: string;
  startDateField: string;
  kinds: Named<Kind>[];
  priorities: Named<Priority>[];
  boards: number[];
  /** Board ids typed by hand, for a board the look didn't list. */
  otherBoards: string;
}

function jiraDraftOf(fields: JiraMapping | undefined, boards: number[], foundIds: Set<number>): JiraDraft {
  return {
    storyPointsField: fields?.storyPointsField ?? "",
    sprintField: fields?.sprintField ?? "",
    rankField: fields?.rankField ?? "",
    startDateField: fields?.startDateField ?? "",
    kinds: namedOf(fields?.kinds ?? {}),
    priorities: namedOf(fields?.priorities ?? {}),
    boards: boards.filter((id) => foundIds.has(id)),
    otherBoards: boards.filter((id) => !foundIds.has(id)).join(", "),
  };
}

/** The form as what's saved fills it. */
const jiraStoredOf = (view: SettingsView): JiraDraft => jiraDraftOf(view.mapping.jira, view.mapping.jiraBoards, new Set((view.mappingFound.jira?.boards ?? []).map((board) => board.id)));

function jiraInputOf(draft: JiraDraft): JiraMappingInput {
  const others = listOf(draft.otherBoards).map(Number);
  return {
    fields: {
      storyPointsField: draft.storyPointsField,
      sprintField: draft.sprintField,
      ...(draft.rankField.trim() ? { rankField: draft.rankField } : {}),
      ...(draft.startDateField.trim() ? { startDateField: draft.startDateField } : {}),
      kinds: recordOf(draft.kinds),
      priorities: recordOf(draft.priorities),
    },
    boards: [...draft.boards, ...others],
  };
}

function JiraMappingForm({ view }: { view: SettingsView }) {
  const found = view.mappingFound.jira;
  const fields = view.mapping.jira;
  const stored = jiraStoredOf(view);
  const [draft, setDraft, changed] = useDraft(stored);
  const save = useSave(api.saveJiraMapping);
  const refused = save.error instanceof ApiError ? save.error.fields : {};
  const set = (change: Partial<JiraDraft>) => {
    save.reset();
    setDraft({ ...draft, ...change });
  };

  return (
    <ToolBox tool="jira" state={fields ? "In use" : "Not filled in"}>
      <Looked tool="jira" at={found?.at} problems={found?.problems ?? []} missing={!fields} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldId
          label="Story points field"
          hint="The custom field an issue's estimate is in. Its id differs per site."
          placeholder="customfield_10016"
          value={draft.storyPointsField}
          options={found?.storyPoints}
          invalid={refused["fields.storyPointsField"]}
          onChange={(storyPointsField) => set({ storyPointsField })}
        />
        <FieldId
          label="Sprint field"
          hint="The custom field an issue's sprints are in."
          placeholder="customfield_10020"
          value={draft.sprintField}
          options={found?.sprint}
          invalid={refused["fields.sprintField"]}
          onChange={(sprintField) => set({ sprintField })}
        />
        <FieldId
          label="Rank field"
          hint="The order of issues on a board. Empty: customfield_10019, as on most sites."
          placeholder="customfield_10019"
          value={draft.rankField}
          options={found?.rank}
          invalid={refused["fields.rankField"]}
          onChange={(rankField) => set({ rankField })}
        />
        <FieldId
          label="Start date field"
          hint={'The timeline\'s "Start date". Empty: issues have a due date and no start.'}
          placeholder="customfield_10015"
          value={draft.startDateField}
          options={found?.startDate}
          invalid={refused["fields.startDateField"]}
          onChange={(startDateField) => set({ startDateField })}
        />
      </div>
      <NamedList
        label="Issue types that count as another kind"
        hint="By the type's name in Jira. Any other type goes by its level: above stories an epic, a story's level a story, below it a task."
        rows={draft.kinds}
        onChange={(kinds) => set({ kinds })}
        choices={KINDS}
        words={KIND_LABELS}
        first="bug"
        placeholder="Bug"
        add="Add a type"
      />
      <NamedList
        label="Priority names of your own"
        hint="Only for names beyond Jira's Highest to Lowest, such as Blocker."
        rows={draft.priorities}
        onChange={(priorities) => set({ priorities })}
        choices={PRIORITIES}
        words={PRIORITY_LABELS}
        first={1}
        placeholder="Blocker"
        add="Add a priority"
      />
      <Boards
        label="Boards to read"
        hint="A board's columns and sprints are read, and where each card sits on it. Without a board the Board view has no columns from Jira."
        empty="No board was found in the connected projects yet."
        boards={(found?.boards ?? []).map((board) => ({ board: board.id, key: String(board.id), name: board.name, detail: `${board.type}, ${board.project}, board ${board.id}` }))}
        isOn={(id) => draft.boards.includes(id)}
        onToggle={(id, on) => set({ boards: on ? [...draft.boards, id] : draft.boards.filter((other) => other !== id) })}
      />
      <TextField
        label="Other boards, by id"
        hint="For a board that isn't listed above, such as one of another project. The number in the board's address, several separated by commas."
        placeholder="42, 57"
        value={draft.otherBoards}
        invalid={refused.boards ?? Object.entries(refused).find(([key]) => key.startsWith("boards"))?.[1]}
        onChange={(otherBoards) => set({ otherBoards })}
      />
      <FormActions
        changed={changed}
        saving={save.isPending}
        saved={save.isSuccess}
        problem={save.isError ? errorMessage(save.error) : null}
        saveLabel="Save Jira's mapping"
        onCancel={() => {
          save.reset();
          setDraft(stored);
        }}
        // What's saved comes back with what I left empty filled in and tidied: the form shows that.
        onSave={() => save.mutate(jiraInputOf(draft), { onSuccess: (next) => setDraft(jiraStoredOf(next)) })}
      />
    </ToolBox>
  );
}

// ---------------------------------------------------------------------------
// Azure DevOps
// ---------------------------------------------------------------------------

const RESOLVED_WORDS: Record<AdoMapping["resolvedStatus"], string> = { in_progress: "Still in progress", done: "Done" };

interface AdoDraft {
  /** As typed: several separated by commas, for projects on different processes. */
  storyPointsField: string;
  kinds: Named<Kind>[];
  resolvedStatus: AdoMapping["resolvedStatus"];
  startDateField: string;
  endDateFields: string;
  timeZone: string;
  boards: AdoBoardRef[];
}

function adoDraftOf(fields: AdoMapping | undefined): AdoDraft {
  return {
    storyPointsField: fields?.storyPointsField.join(", ") ?? "",
    kinds: namedOf(fields?.kinds ?? {}),
    resolvedStatus: fields?.resolvedStatus ?? "in_progress",
    startDateField: fields?.startDateField ?? "",
    endDateFields: fields?.endDateFields.join(", ") ?? "",
    timeZone: fields?.timeZone ?? "",
    boards: fields?.boards ?? [],
  };
}

function adoInputOf(draft: AdoDraft): AdoMappingInput {
  const ends = listOf(draft.endDateFields);
  return {
    fields: {
      storyPointsField: listOf(draft.storyPointsField),
      kinds: recordOf(draft.kinds),
      resolvedStatus: draft.resolvedStatus,
      ...(draft.startDateField.trim() ? { startDateField: draft.startDateField } : {}),
      ...(ends.length > 0 ? { endDateFields: ends } : {}),
      ...(draft.timeZone.trim() ? { timeZone: draft.timeZone } : {}),
      boards: draft.boards,
    },
  };
}

function AdoMappingForm({ view }: { view: SettingsView }) {
  const found = view.mappingFound.azureDevOps;
  const fields = view.mapping.azureDevOps;
  const stored = adoDraftOf(fields);
  const [draft, setDraft, changed] = useDraft(stored);
  const save = useSave(api.saveAdoMapping);
  const refused = save.error instanceof ApiError ? save.error.fields : {};
  const set = (change: Partial<AdoDraft>) => {
    save.reset();
    setDraft({ ...draft, ...change });
  };
  const foundKeys = new Set((found?.boards ?? []).map(boardKey));
  // What the look listed, then what's saved or switched on and wasn't there: a team or board renamed since.
  const boards = [...(found?.boards ?? []), ...[...(fields?.boards ?? []), ...draft.boards].filter((board, index, all) => !foundKeys.has(boardKey(board)) && all.findIndex((other) => boardKey(other) === boardKey(board)) === index)];
  const pointOptions = (found?.storyPoints ?? []).map((id) => ({ id, name: id.split(".").at(-1) ?? id }));
  const typed = listOf(draft.storyPointsField);

  return (
    <ToolBox tool="azure-devops" state={fields ? "In use" : "Not filled in"}>
      <Looked tool="azure-devops" at={found?.at} problems={found?.problems ?? []} missing={!fields} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Story points field"
          placeholder="Microsoft.VSTS.Scheduling.StoryPoints"
          value={draft.storyPointsField}
          invalid={refused["fields.storyPointsField"]}
          onChange={(storyPointsField) => set({ storyPointsField })}
          hint={
            <span className="flex flex-col gap-1">
              <span>StoryPoints in the Agile process, Effort in Scrum and Basic, Size in CMMI. Several, separated by commas, when projects differ: each item uses the first it has.</span>
              <Found options={pointOptions.filter((option) => !typed.includes(option.id))} current="" onPick={(id) => set({ storyPointsField: [...typed, id].join(", ") })} />
            </span>
          }
        />
        <Field label="Resolved counts as" hint="Azure DevOps has states between active and closed, such as Resolved.">
          {({ id, hintId }) => (
            <Select value={draft.resolvedStatus} onValueChange={(next) => set({ resolvedStatus: next as AdoMapping["resolvedStatus"] })}>
              <SelectTrigger id={id} aria-describedby={hintId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(RESOLVED_WORDS) as AdoMapping["resolvedStatus"][]).map((option) => (
                  <SelectItem key={option} value={option}>
                    {RESOLVED_WORDS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <TextField
          label="Start date field"
          hint="Empty: Microsoft.VSTS.Scheduling.StartDate."
          placeholder="Microsoft.VSTS.Scheduling.StartDate"
          value={draft.startDateField}
          invalid={refused["fields.startDateField"]}
          onChange={(startDateField) => set({ startDateField })}
        />
        <TextField
          label="Time zone of the dates"
          hint="Where the people who pick dates are: Azure DevOps keeps a day as its midnight there. Empty: Europe/Amsterdam."
          placeholder="Europe/Amsterdam"
          value={draft.timeZone}
          invalid={refused["fields.timeZone"]}
          onChange={(timeZone) => set({ timeZone })}
        />
        <div className="sm:col-span-2">
          <TextField
            label="End date fields"
            hint="Separated by commas: each item uses the first that's set. Empty: the Target Date, then the Due Date, then the Finish Date."
            placeholder="Microsoft.VSTS.Scheduling.TargetDate"
            value={draft.endDateFields}
            invalid={refused["fields.endDateFields"]}
            onChange={(endDateFields) => set({ endDateFields })}
          />
        </div>
      </div>
      <NamedList
        label="Work item types that count as another kind"
        hint="By the type's name in Azure DevOps. Any other type goes by its category: the epic, feature, requirement, task and bug categories."
        rows={draft.kinds}
        onChange={(kinds) => set({ kinds })}
        choices={KINDS}
        words={KIND_LABELS}
        first="bug"
        placeholder="Bug"
        add="Add a type"
      />
      <Boards
        label="Boards to read"
        hint="A team's board for one backlog level. Its columns are read, and where each card sits on it. Without a board the Board view has no columns from Azure DevOps."
        empty="No team board was found in the connected projects yet."
        boards={boards.map((board) => ({ board, key: boardKey(board), name: `${board.team}: ${board.backlog}`, detail: board.project, note: found && !foundKeys.has(boardKey(board)) ? "Not found at the last look" : undefined }))}
        isOn={(board) => draft.boards.some((other) => boardKey(other) === boardKey(board))}
        onToggle={(board, on) => set({ boards: on ? [...draft.boards, board] : draft.boards.filter((other) => boardKey(other) !== boardKey(board)) })}
      />
      <FormActions
        changed={changed}
        saving={save.isPending}
        saved={save.isSuccess}
        problem={save.isError ? errorMessage(save.error) : null}
        saveLabel="Save Azure DevOps's mapping"
        onCancel={() => {
          save.reset();
          setDraft(stored);
        }}
        // What's saved comes back with what I left empty filled in and tidied: the form shows that.
        onSave={() => save.mutate(adoInputOf(draft), { onSuccess: (next) => setDraft(adoDraftOf(next.mapping.azureDevOps)) })}
      />
    </ToolBox>
  );
}

export function MappingSettings() {
  const settings = useSettings();
  const view = settings.data;
  if (!view) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the mapping.")} />;
    return <Skeleton className="h-72" aria-label="Loading the mapping" />;
  }
  return (
    <div className="flex flex-col gap-4">
      {view.sampleData && <Note>This sluis runs on sample data, which has a mapping of its own. What you save here is kept, and used once it runs on your own tools.</Note>}
      {!view.jira && !view.azureDevOps && <Note>Nothing is connected yet. Connect Jira or Azure DevOps under Connections first: sluis then looks in it for these fields and fills them in.</Note>}
      {view.azureDevOps && <AdoMappingForm view={view} />}
      {view.jira && <JiraMappingForm view={view} />}
    </div>
  );
}
