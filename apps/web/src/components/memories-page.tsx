/**
 * The Memories page (/memories; PLAN.md M30): what each field's agent does and what it keeps in
 * mind (/api/memories), from the menu on the left, under Terminals. A memory isn't a setting, and
 * has a page of its own (2026-12-14: "can you move the memory section in the settingspage to a
 * dedicated memorypage and add a button below the terminal button in the main menu?"): a table
 * with a row for every field that has one. The settings stay off limits for the agent; a memory
 * is what it may come to improve.
 *
 * A row says the field, how its task starts, how much it keeps in mind, who changed it last,
 * and whether its agent is on; switching it off takes the field's button away and keeps the
 * memory. The row opens its form in place: the task to change, what it keeps in mind with who
 * wrote each and when, to remove one and to add one, and how full both are. The title's and the
 * description's memory come with sluis: they can be reset to how they came, not removed, and
 * their form has May ask first, a switch that lets their agent ask one question in place of
 * writing when it has too little to go on (a field I choose or set can always ask). New
 * memory, beside the page's title, defines one for a field that has none, starting from the
 * task proposed for it; Remove, in a memory's form, takes it away again.
 *
 * What's kept in mind is said to the chat model after the task every time the field's button is
 * pressed, so it's short: the rules and their words are core's (field-agents.ts), and the api
 * says why a change isn't kept. Nothing here reaches Jira or Azure DevOps.
 *
 * Talk about it, in a memory's form while AI is on, starts the conversation about that memory
 * in the agent's sidebar that the balloon at its field starts (memory-talk.tsx).
 *
 * The chat agent can propose a change to a memory (`remember`). What it proposed and I haven't
 * decided on shows above the table, each whole with Save and Don't save (memory-change.tsx),
 * and so does what it saved while I had asking switched off, until I say I saw it. Those are
 * what the count on Memories in the menu on the left says (nav-menu.tsx).
 */
import { FIELD_MEMORY_LIMITS, type FieldAgent, type FieldAgentsResponse, type FieldMemory, type FieldMemoryChange, type MemoryAuthor } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Bot, ChevronRight, MessageSquareMore, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { Problem } from "@/components/item-actions";
import { MemoryChangeView } from "@/components/memory-change";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useAskAgent } from "@/lib/ask-agent";
import { dateTime, dayKey, errorMessage, shortDay } from "@/lib/format";
import { queryKeys, useAiOn, useMemories } from "@/lib/queries";
import { settingsSearch } from "@/lib/settings-sections";

const COLUMNS = 5;

/** A link in a line of the page's own words. */
const LINK = "rounded-sm text-foreground underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** The table's head: the tint Secrets' has. */
const HEAD = "bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";

const count = (number: number) => number.toLocaleString("en");
const who = (by: MemoryAuthor) => (by === "me" ? "me" : "the agent");
/** "me, 4 Dec", or "today" for today's. */
const whoAndWhen = (by: MemoryAuthor, at: string, now: number) => `${who(by)}, ${dayKey(at) === dayKey(now) ? "today" : shortDay(dayKey(at), now)}`;
const things = (memory: FieldMemory) => (memory.entries.length === 0 ? "Nothing yet" : memory.entries.length === 1 ? "1 thing" : `${memory.entries.length} things`);
/** A task's first line, which is how it starts in the table. */
const firstLine = (task: string) => task.split("\n", 1)[0] ?? "";

/** Shows a field's agent as the api answered with it, in the list every part of the app reads. */
function useShowMemory(): (agent: FieldAgent) => void {
  const client = useQueryClient();
  return (agent) => client.setQueryData<FieldAgentsResponse>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === agent.field ? agent : one)) });
}

/** "104 of 1,000 characters", red once it's over. */
function Fill({ used, room, more }: { used: number; room: number; more?: string }) {
  return (
    <span className={cn("font-normal", used > room ? "text-destructive" : "text-muted-foreground")}>
      {count(used)} of {count(room)} characters{more ? ` · ${more}` : ""}
    </span>
  );
}

/** A memory's form, under its row. */
function MemoryForm({ agent, memory, id }: { agent: FieldAgent; memory: FieldMemory; id: string }) {
  const show = useShowMemory();
  // The task as I'm typing it; null while it's the saved one.
  const [task, setTask] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const [asking, setAsking] = useState(false);
  const taskId = useId();
  const addId = useId();
  const askId = useId();
  // The agent's sidebar is there only while AI is on.
  const ai = useAiOn();
  const { talkAbout } = useAskAgent();
  const change = useMutation({ mutationFn: (next: FieldMemoryChange) => api.changeMemory({ field: agent.field, change: next }), onSuccess: show });
  const remove = useMutation({
    mutationFn: () => api.removeMemory(agent.field),
    onSuccess: (next) => {
      show(next);
      setAsking(false);
      setTask(null);
    },
  });
  const busy = change.isPending || remove.isPending;
  const now = Date.now();

  const typed = task ?? memory.task;
  const taskChanged = task !== null && task.trim() !== memory.task;
  const taskFits = typed.trim().length > 0 && typed.trim().length <= FIELD_MEMORY_LIMITS.task;
  const saveTask = () => {
    if (taskChanged && taskFits && !busy) change.mutate({ task: typed.trim() }, { onSuccess: () => setTask(null) });
  };

  const used = memory.entries.reduce((sum, entry) => sum + entry.text.length, 0);
  const kept = memory.entries.map(({ id: entryId, text }) => ({ id: entryId, text }));
  const toAdd = adding.trim();
  const addFits = toAdd.length > 0 && toAdd.length <= FIELD_MEMORY_LIMITS.entry && used + toAdd.length <= FIELD_MEMORY_LIMITS.entries && memory.entries.length < FIELD_MEMORY_LIMITS.entryCount;
  const add = () => {
    if (addFits && !busy) change.mutate({ entries: [...kept, { text: toAdd }] }, { onSuccess: () => setAdding("") });
  };
  // Typing after a refusal: its words have been read.
  const typing = <T,>(set: (next: T) => void) => (next: T) => {
    change.reset();
    set(next);
  };
  const label = agent.label;

  return (
    <div id={id} role="group" aria-label={`${label}'s memory`} className="flex max-w-2xl flex-col gap-4 py-1 pl-5.5 whitespace-normal">
      <div className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium">
          <label htmlFor={taskId}>Its task</label>
          <Fill used={typed.trim().length} room={FIELD_MEMORY_LIMITS.task} more={agent.fromStart ? (memory.ownTask ? "changed from the one sluis came with" : "as sluis came with it") : undefined} />
        </span>
        <Textarea id={taskId} rows={8} value={typed} disabled={busy} className="text-sm md:text-sm" onChange={(event) => typing(setTask)(event.target.value)} />
        {(taskChanged || (agent.fromStart && memory.ownTask)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {taskChanged && (
              <>
                <Button type="button" size="sm" disabled={!taskFits || busy} onClick={saveTask}>
                  {change.isPending ? "Saving…" : "Save task"}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => typing(setTask)(null)}>
                  Cancel
                </Button>
              </>
            )}
            {agent.fromStart && memory.ownTask && !taskChanged && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} title="The task sluis came with, which follows a later version's" onClick={() => change.mutate({ task: null }, { onSuccess: () => setTask(null) })}>
                <RotateCcw /> Put sluis's task back
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium">
          <span id={`${addId}-list`}>Keeps in mind</span>
          <Fill used={used} room={FIELD_MEMORY_LIMITS.entries} />
        </span>
        {memory.entries.length > 0 ? (
          <ul aria-labelledby={`${addId}-list`} className="flex flex-col divide-y rounded-md border bg-background text-sm">
            {memory.entries.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-1 pr-1 pl-3">
                <span>{entry.text}</span>
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={dateTime(entry.at)}>
                  {whoAndWhen(entry.by, entry.at, now)}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    disabled={busy}
                    aria-label={`Remove: ${entry.text}`}
                    title="Remove"
                    onClick={() => change.mutate({ entries: kept.filter((one) => one.id !== entry.id) })}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing yet. What you add is said to the model after the task, every time {label}'s button is pressed.</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={addId} className="sr-only">
            {`Something for ${label}'s agent to keep in mind`}
          </label>
          <Input
            id={addId}
            value={adding}
            placeholder={agent.field === "title" ? "Such as: Titles are in Dutch." : "A sentence it should keep in mind"}
            maxLength={FIELD_MEMORY_LIMITS.entry}
            disabled={busy}
            autoComplete="off"
            className="h-8 min-w-48 flex-1 md:text-sm"
            onChange={(event) => typing(setAdding)(event.target.value)}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === "Enter") add();
            }}
          />
          <Button type="button" size="sm" variant="outline" disabled={!addFits || busy} onClick={add}>
            <Plus /> Add
          </Button>
        </div>
        {toAdd.length > 0 && used + toAdd.length > FIELD_MEMORY_LIMITS.entries && (
          <p className="text-xs text-destructive">That doesn't fit: {count(FIELD_MEMORY_LIMITS.entries)} characters is all it keeps in mind. Shorten or remove something first.</p>
        )}
      </div>

      {agent.kind === "write" && (
        // Only the fields I write: a field I choose or set can always ask, as one of its three answers.
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <label htmlFor={askId} className="text-xs font-medium">
              May ask first
            </label>
            <p id={`${askId}-hint`} className="text-xs text-muted-foreground">
              When what it's given doesn't say enough, {label}'s agent asks one question in place of writing: in the agent's sidebar, or under the field in the New item dialog. Off: it always writes.
            </p>
          </div>
          <Switch id={askId} checked={memory.mayAsk} disabled={busy} aria-describedby={`${askId}-hint`} onCheckedChange={(mayAsk) => change.mutate({ mayAsk })} />
        </div>
      )}

      <Problem text={change.isError ? errorMessage(change.error) : null} />

      {asking ? (
        <div role="group" aria-label={agent.fromStart ? `Reset ${label}'s memory?` : `Remove ${label}'s memory?`} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              {agent.fromStart
                ? `Reset ${label}'s memory? Its task goes back to the one sluis came with, and what it keeps in mind goes.`
                : `Remove ${label}'s memory? Its agent's button goes with it.`}
            </span>
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => remove.mutate()}>
              {remove.isPending ? (agent.fromStart ? "Resetting…" : "Removing…") : agent.fromStart ? "Reset" : "Remove"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                remove.reset();
                setAsking(false);
              }}
            >
              Keep
            </Button>
          </div>
          <Problem text={remove.isError ? errorMessage(remove.error) : null} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {ai && (
            <Button type="button" size="sm" variant="outline" title={`Talk with the agent about what ${label}'s agent does and keeps in mind`} onClick={() => talkAbout(agent.field)}>
              {/* The balloon, as at the field: at this button's own size, like Reset's icon beside it. */}
              <MessageSquareMore /> Talk about it
            </Button>
          )}
          {agent.fromStart ? (
            <Button type="button" size="sm" variant="ghost" disabled={busy || memory.changedBy === null} title={memory.changedBy === null ? "It's as sluis came with it" : undefined} onClick={() => setAsking(true)}>
              <RotateCcw /> Reset
            </Button>
          ) : (
            <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setAsking(true)}>
              <Trash2 /> Remove
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A field's memory in the table: its row, and under it its form once the row is opened. The two are a group of rows named after the field. */
function MemoryRows({ agent, memory }: { agent: FieldAgent; memory: FieldMemory }) {
  const show = useShowMemory();
  const [open, setOpen] = useState(false);
  const formId = useId();
  const switchOn = useMutation({ mutationFn: (on: boolean) => api.changeMemory({ field: agent.field, change: { on } }), onSuccess: show });
  const now = Date.now();

  return (
    <TableBody aria-label={agent.label} className="border-b last:border-b-0 [&_tr]:border-0 [&_tr]:hover:bg-transparent">
      <TableRow>
        <TableCell className="pl-1.5">
          <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 px-1.5 font-medium" aria-expanded={open} aria-controls={open ? formId : undefined} onClick={() => setOpen(!open)}>
            <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
            <Bot className="size-3.5 text-muted-foreground" aria-hidden />
            {agent.label}
          </Button>
        </TableCell>
        <TableCell className="max-w-72 truncate text-muted-foreground" title={memory.task}>
          {firstLine(memory.task)}
        </TableCell>
        <TableCell>{things(memory)}</TableCell>
        <TableCell className="text-muted-foreground">
          {memory.changedBy && memory.changedAt ? <span title={dateTime(memory.changedAt)}>{whoAndWhen(memory.changedBy, memory.changedAt, now)}</span> : "As sluis came with it"}
        </TableCell>
        <TableCell className="pr-3">
          <Switch checked={memory.on} disabled={switchOn.isPending} aria-label={`${agent.label}'s agent`} title={memory.on ? "On: the field has its agent's button" : "Off: the field has no button, and its memory waits"} onCheckedChange={(on) => switchOn.mutate(on)} />
        </TableCell>
      </TableRow>
      {(open || switchOn.isError) && (
        <TableRow>
          <TableCell colSpan={COLUMNS} className="px-3 pt-0 whitespace-normal">
            <div className="flex flex-col gap-2">
              <Problem text={switchOn.isError ? errorMessage(switchOn.error) : null} />
              {open && <MemoryForm agent={agent} memory={memory} id={formId} />}
            </div>
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  );
}

/** What the chat agent proposed or changed and I haven't looked at: above the table, oldest first. */
function FromTheAgent({ changes }: { changes: FieldAgentsResponse["fromAgent"] }) {
  const client = useQueryClient();
  const seen = useMutation({
    mutationFn: api.memoryChangesSeen,
    onSuccess: () => client.setQueryData<FieldAgentsResponse>(queryKeys.memories, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.status === "waiting") }),
  });
  const waiting = changes.filter((change) => change.status === "waiting");
  const saved = changes.filter((change) => change.status === "saved");
  if (changes.length === 0) return null;
  return (
    <section aria-label="From the agent" className="flex max-w-2xl flex-col gap-3">
      {waiting.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{waiting.length === 1 ? "The agent proposed a change" : `The agent proposed ${waiting.length} changes`}</h3>
          {waiting.map((change) => (
            <MemoryChangeView key={change.id} change={change} />
          ))}
        </div>
      )}
      {saved.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{saved.length === 1 ? "The agent changed a memory without asking" : `The agent changed memories without asking, ${saved.length} times`}</h3>
            <Button type="button" size="sm" variant="outline" disabled={seen.isPending} onClick={() => seen.mutate()}>
              Seen
            </Button>
          </div>
          {saved.map((change) => (
            <MemoryChangeView key={change.id} change={change} />
          ))}
          <p className="text-xs text-muted-foreground">
            They're in the memories below already, where you can change them back.{" "}
            <Link to="/settings" search={settingsSearch("ai", "ai.memories.askBeforeSaving")} className={LINK}>
              Have the agent ask first, under AI
            </Link>
          </p>
          <Problem text={seen.isError ? errorMessage(seen.error) : null} />
        </div>
      )}
    </section>
  );
}

/** What a field's agent gives, by its kind, for New memory's hint. */
const KIND_WORDS = {
  write: "Its agent writes the field's text, for you to keep or drop.",
  choose: "Its agent suggests one for you to use, from what it reads of the item and of others like it.",
  set: "Its agent suggests one for you to use, from what it reads of the item and of others like it.",
} as const satisfies Record<FieldAgent["kind"], string>;

/** A memory for a field that has none: the form in the dialog New memory opens. `onSaved`: it's in the table now. */
function NewMemory({ fields, onSaved }: { fields: FieldAgent[]; onSaved: () => void }) {
  const show = useShowMemory();
  const [field, setField] = useState(fields[0]?.field);
  const agent = fields.find((one) => one.field === field) ?? fields[0];
  // The task proposed for the field, until I type my own; another field brings its own.
  const [typed, setTyped] = useState<string | null>(null);
  const task = typed ?? agent?.proposedTask ?? "";
  const fieldId = useId();
  const taskId = useId();
  const save = useMutation({
    mutationFn: api.changeMemory,
    onSuccess: (saved) => {
      show(saved);
      onSaved();
    },
  });
  if (!agent) return <p className="text-sm text-muted-foreground">Every field has a memory already.</p>;
  const tooLong = task.length > FIELD_MEMORY_LIMITS.task;
  const ready = task.trim() !== "" && !tooLong && !save.isPending;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={fieldId}>Field</Label>
        <Select
          value={agent.field}
          onValueChange={(next) => {
            save.reset();
            setTyped(null);
            setField(fields.find((one) => one.field === next)?.field);
          }}
        >
          <SelectTrigger id={fieldId} className="w-full" aria-describedby={`${fieldId}-hint`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {fields.map((one) => (
              <SelectItem key={one.field} value={one.field}>
                {one.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
          {KIND_WORDS[agent.kind]}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={taskId} className="flex items-baseline justify-between gap-2">
          Its task
          <Fill used={task.length} room={FIELD_MEMORY_LIMITS.task} />
        </Label>
        <Textarea
          id={taskId}
          value={task}
          rows={4}
          aria-describedby={`${taskId}-hint`}
          aria-invalid={tooLong || undefined}
          className="text-sm"
          onChange={(event) => {
            save.reset();
            setTyped(event.target.value);
          }}
        />
        <p id={`${taskId}-hint`} className="text-xs text-muted-foreground">
          What its agent does when you press its button at {agent.label}. This is the task proposed for it: change it here, or later in the table or with the agent.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Problem text={save.isError ? errorMessage(save.error) : null} />
        <div className="flex items-center justify-end gap-2">
          <Button type="button" size="sm" disabled={!ready} onClick={() => save.mutate({ field: agent.field, change: { task: task.trim() } })}>
            {save.isPending ? "Saving…" : "Add memory"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** New memory, beside the page's title: for a field that has none yet. The form closes once its memory is in the table. */
function NewMemoryButton() {
  const view = useMemories().data;
  const [open, setOpen] = useState(false);
  const without = view?.fields.filter((agent) => !agent.memory) ?? [];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" disabled={!view || without.length === 0} title={view && without.length === 0 ? "Every field has a memory already" : undefined}>
          <Plus />
          New memory
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>A new memory</DialogTitle>
          <DialogDescription>For a field that has no agent yet. Once it's saved, the field has its agent's button in an item's details.</DialogDescription>
        </DialogHeader>
        {/* Made anew each time it opens, so it starts from the fields that have none now. */}
        {open && <NewMemory fields={without} onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

export function MemoriesPage() {
  const titleId = useId();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby={titleId} className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        <header className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 id={titleId} className="text-xl font-semibold">
              Memories
            </h1>
            <p className="text-sm text-muted-foreground">What each field's agent does and keeps in mind.</p>
          </div>
          <div className="shrink-0">
            <NewMemoryButton />
          </div>
        </header>
        <MemoryList />
      </section>
    </div>
  );
}

function MemoryList() {
  const query = useMemories();
  const ai = useAiOn();
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error, "Couldn't read the memories.")} />;
  const { agentsOn, fields, fromAgent } = query.data;
  const withMemory = fields.flatMap((agent) => (agent.memory ? [{ agent, memory: agent.memory }] : []));
  // Why no field shows its button, whatever its memory says.
  // AI has no switch: it's on while the chat model has its address and its name (PLAN.md M28).
  const off = !ai
    ? { why: "AI is off, so no field shows its agent's button.", to: "ai.chat.address" as const, link: "Name a chat model under AI" }
    : !agentsOn
      ? { why: "Field agents are off, so no field shows its agent's button.", to: "ai.memories.enabled" as const, link: "Turn it on under AI" }
      : undefined;

  return (
    <div className="flex flex-col gap-4">
      {off && (
        <p role="status" className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          {off.why} The memories wait as they are.{" "}
          <Link to="/settings" search={settingsSearch("ai", off.to)} className={LINK}>
            {off.link}
          </Link>
        </p>
      )}
      <FromTheAgent changes={fromAgent} />
      <div className="overflow-hidden rounded-lg border">
        <Table aria-label="Memories">
          <TableHeader>
            <TableRow className={cn(HEAD, "hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]")}>
              <TableHead className="pl-3">Field</TableHead>
              <TableHead>Its task</TableHead>
              <TableHead>Keeps in mind</TableHead>
              <TableHead>Changed</TableHead>
              <TableHead className="pr-3">On</TableHead>
            </TableRow>
          </TableHeader>
          {withMemory.map(({ agent, memory }) => (
            <MemoryRows key={agent.field} agent={agent} memory={memory} />
          ))}
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        A field's agent does its task when you press its button, and what it keeps in mind is said to the model after the task, every time. What it writes lands in the field for you to keep or drop: a memory changes
        nothing in Jira or Azure DevOps. The agent in the sidebar can propose a change to a memory when you ask it to ("from now on, titles are in Dutch"): it shows here and in the conversation, and is saved when you click
        Save.
      </p>
    </div>
  );
}
