/**
 * The Memories page (/memories; PLAN.md M30), from the menu on the left, under Terminals.
 *
 * PROTOTYPE (2026-12-14, "rethink the ui to use the space more efficient", and "memories also to
 * be used by the main agent … a general knowledge base"): a menu of the memories on the left and
 * the one picked on the right, as Settings has its sections. First in the menu is what the agent
 * in the sidebar knows, which isn't built: what it shows here is made up and kept in this window
 * only (`useKnownStub`). The fields' memories are the real ones.
 *
 * The menu lists what the agent knows, every field that has an agent, and under "No agent yet"
 * every field that hasn't, so a new memory needs no dialog: picking one shows the task proposed
 * for it, to add. A memory's side has what it keeps in mind, where a sentence is changed in
 * place, and for a field its task beside that. What the agent proposed for a memory shows on top
 * of that memory, with a count at it in the menu.
 */
import { FIELD_MEMORY_LIMITS, type FieldAgent, type FieldAgentsResponse, type FieldMemory, type FieldMemoryChange, type FieldMemoryEntry, type FieldName, type MemoryAuthor, type MemoryChange } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { BookOpenText, Bot, Check, MessageSquareMore, NotebookPen, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { MemoryChangeView } from "@/components/memory-change";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useAskAgent } from "@/lib/ask-agent";
import { dateTime, dayKey, errorMessage, shortDay } from "@/lib/format";
import { queryKeys, useAiOn, useMemories } from "@/lib/queries";
import { settingsSearch } from "@/lib/settings-sections";

/** A link in a line of the page's own words. */
const LINK = "rounded-sm text-foreground underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

const count = (number: number) => number.toLocaleString("en");
const who = (by: MemoryAuthor) => (by === "me" ? "me" : "the agent");
/** "me, 4 Dec", or "today" for today's. */
const whoAndWhen = (by: MemoryAuthor, at: string, now: number) => `${who(by)}, ${dayKey(at) === dayKey(now) ? "today" : shortDay(dayKey(at), now)}`;

/** What the menu and the page call the agent's own memory. */
const KNOWN = "What the agent knows";
type Picked = "known" | FieldName;

// ---------------------------------------------------------------------------
// PROTOTYPE: what the agent knows, made up, in this window only
// ---------------------------------------------------------------------------

const KNOWN_LIMITS = { entries: 3_000, entry: 300 } as const;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const KNOWN_START: FieldMemoryEntry[] = [
  { id: "k1", text: "SHOP is the web shop's project in Jira; the platform team's work is in Azure DevOps.", by: "me", at: daysAgo(9) },
  { id: "k2", text: "Sprints run two weeks, from Thursday to Wednesday.", by: "me", at: daysAgo(9) },
  { id: "k3", text: 'I\'m the product owner of the web shop: "my team" means the people on the Shop board.', by: "agent", at: daysAgo(6) },
  { id: "k4", text: "A story isn't ready for a sprint without acceptance criteria.", by: "me", at: daysAgo(4) },
  { id: "k5", text: "Answer in Dutch when I ask in Dutch.", by: "agent", at: daysAgo(2) },
  { id: "k6", text: 'When I say "the release", I mean the epic Checkout redesign.', by: "agent", at: daysAgo(0) },
];
const KNOWN_PROPOSED = { text: "The web shop's demo is on the last Wednesday of a sprint.", reason: 'You said "the demo is on the last Wednesday" when you asked what should be done by then.' };

function useKnownStub() {
  const [entries, setEntries] = useState(KNOWN_START);
  const [on, setOn] = useState(true);
  const [proposed, setProposed] = useState<typeof KNOWN_PROPOSED | null>(KNOWN_PROPOSED);
  const save = (wanted: Wanted[], done: () => void) => {
    setEntries((before) => wanted.map((one, index) => before.find((entry) => entry.id === one.id && entry.text === one.text) ?? { id: one.id ?? `k-new-${index}-${wanted.length}`, text: one.text, by: "me", at: new Date().toISOString() }));
    done();
  };
  const takeProposed = (keep: boolean) => {
    if (keep && proposed) setEntries((before) => [...before, { id: "k7", text: proposed.text, by: "agent", at: new Date().toISOString() }]);
    setProposed(null);
  };
  return { entries, on, setOn, save, proposed, takeProposed };
}
type Known = ReturnType<typeof useKnownStub>;

/** The agent's change to what it knows, as its change to a field's memory shows (memory-change.tsx). */
function KnownProposal({ known }: { known: Known }) {
  if (!known.proposed) return null;
  return (
    <section aria-label="Know from now on" className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <NotebookPen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        The agent wants to know this from now on
      </h4>
      <p className="rounded-md bg-muted/60 px-2 py-1.5">{known.proposed.text}</p>
      <p className="text-xs text-muted-foreground">The agent's reason: {known.proposed.reason}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" onClick={() => known.takeProposed(true)}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => known.takeProposed(false)}>
          Don't save
        </Button>
        <span className="text-xs text-muted-foreground">Nothing changes until you save it.</span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The pieces every memory's side has
// ---------------------------------------------------------------------------

/** "104 of 1,000 characters", red once it's over. */
function Fill({ used, room, more }: { used: number; room: number; more?: string | undefined }) {
  return (
    <span className={cn("font-normal", used > room ? "text-destructive" : "text-muted-foreground")}>
      {count(used)} of {count(room)} characters{more ? ` · ${more}` : ""}
    </span>
  );
}

/** A memory's side: its name with what's said of it, what stands at the name's end, and its content. A region named after it. */
function Side({ icon, title, about, actions, children }: { icon: ReactNode; title: string; about: string; actions?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="@container flex min-w-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b pb-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="flex items-center gap-2 font-semibold [&_svg]:size-4 [&_svg]:text-muted-foreground">
            {icon}
            {title}
          </h2>
          <p className="text-sm text-muted-foreground">{about}</p>
        </div>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A sentence as the list should have it: one with its id keeps who wrote it and when while its words stay. */
interface Wanted {
  id?: string;
  text: string;
}

/**
 * What a memory keeps in mind, or what the agent knows: the sentences, each to change in place
 * or to remove, and a field to add one. `save` gets the whole list as it should be.
 */
function Sentences({
  title,
  name,
  entries,
  room,
  busy,
  placeholder,
  empty,
  save,
  onTyping,
}: {
  title: string;
  /** Whose they are, for the names of the controls: "Title's agent". */
  name: string;
  entries: FieldMemoryEntry[];
  room: number;
  busy: boolean;
  placeholder: string;
  empty: string;
  save: (wanted: Wanted[], done: () => void) => void;
  onTyping?: () => void;
}) {
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const listId = useId();
  const addId = useId();
  const now = Date.now();
  const used = entries.reduce((sum, entry) => sum + entry.text.length, 0);
  const kept: Wanted[] = entries.map(({ id, text }) => ({ id, text }));
  const toAdd = adding.trim();
  const addFits = toAdd.length > 0 && toAdd.length <= FIELD_MEMORY_LIMITS.entry && used + toAdd.length <= room;
  const add = () => {
    if (addFits && !busy) save([...kept, { text: toAdd }], () => setAdding(""));
  };
  const edited = editing?.text.trim() ?? "";
  const keepEdit = () => {
    if (!editing || edited === "" || busy) return;
    save(
      kept.map((one) => (one.id === editing.id ? { ...one, text: edited } : one)),
      () => setEditing(null),
    );
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium">
        <span id={listId}>{title}</span>
        <Fill used={used} room={room} />
      </span>
      {entries.length > 0 ? (
        <ul aria-labelledby={listId} className="flex flex-col divide-y rounded-md border bg-background text-sm">
          {entries.map((entry) =>
            editing?.id === entry.id ? (
              <li key={entry.id} className="flex items-center gap-1 p-1">
                <Input
                  autoFocus
                  value={editing.text}
                  maxLength={FIELD_MEMORY_LIMITS.entry}
                  disabled={busy}
                  aria-label={`Change: ${entry.text}`}
                  className="h-7 flex-1 md:text-sm"
                  onChange={(event) => {
                    onTyping?.();
                    setEditing({ id: entry.id, text: event.target.value });
                  }}
                  onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                    if (event.key === "Enter") keepEdit();
                    if (event.key === "Escape") setEditing(null);
                  }}
                />
                <Button type="button" variant="ghost" size="icon-sm" className="size-7" disabled={busy || edited === ""} aria-label="Keep the change" title="Keep (Enter)" onClick={keepEdit}>
                  <Check />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className="size-7" disabled={busy} aria-label="Leave it as it was" title="Leave it (Esc)" onClick={() => setEditing(null)}>
                  <X />
                </Button>
              </li>
            ) : (
              <li key={entry.id} className="flex items-center gap-3 py-0.5 pr-1 pl-3">
                <span className="min-w-0 flex-1 py-1">{entry.text}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title={dateTime(entry.at)}>
                  {entry.by === "agent" && <Bot className="size-3.5" aria-hidden />}
                  {whoAndWhen(entry.by, entry.at, now)}
                </span>
                <span className="flex shrink-0 items-center">
                  <Button type="button" variant="ghost" size="icon-sm" className="size-7 text-muted-foreground" disabled={busy} aria-label={`Change: ${entry.text}`} title="Change" onClick={() => setEditing({ id: entry.id, text: entry.text })}>
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7 text-muted-foreground"
                    disabled={busy}
                    aria-label={`Remove: ${entry.text}`}
                    title="Remove"
                    onClick={() => save(kept.filter((one) => one.id !== entry.id), () => {})}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
      <div className="flex items-center gap-2">
        <label htmlFor={addId} className="sr-only">
          {`Something for ${name} to keep in mind`}
        </label>
        <Input
          id={addId}
          value={adding}
          placeholder={placeholder}
          maxLength={FIELD_MEMORY_LIMITS.entry}
          disabled={busy}
          autoComplete="off"
          className="h-8 min-w-0 flex-1 md:text-sm"
          onChange={(event) => {
            onTyping?.();
            setAdding(event.target.value);
          }}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter") add();
          }}
        />
        <Button type="button" size="sm" variant="outline" disabled={!addFits || busy} onClick={add}>
          <Plus /> Add
        </Button>
      </div>
      {toAdd.length > 0 && used + toAdd.length > room && <p className="text-xs text-destructive">That doesn't fit: {count(room)} characters is all there's room for. Shorten or remove something first.</p>}
    </div>
  );
}

/** What the chat agent proposed for this memory or changed without asking, on top of its side. */
function FromTheAgent({ changes }: { changes: MemoryChange[] }) {
  const client = useQueryClient();
  const seen = useMutation({
    mutationFn: api.memoryChangesSeen,
    onSuccess: () => client.setQueryData<FieldAgentsResponse>(queryKeys.memories, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.status === "waiting") }),
  });
  const saved = changes.filter((change) => change.status === "saved");
  if (changes.length === 0) return null;
  return (
    <section aria-label="From the agent" className="flex flex-col gap-2">
      {changes.map((change) => (
        <MemoryChangeView key={change.id} change={change} />
      ))}
      {saved.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Saved without asking: it's in the memory below already.
          <Button type="button" size="sm" variant="outline" disabled={seen.isPending} onClick={() => seen.mutate()}>
            Seen
          </Button>
          <Link to="/settings" search={settingsSearch("ai", "ai.memories.askBeforeSaving")} className={LINK}>
            Have the agent ask first, under AI
          </Link>
        </p>
      )}
      <Problem text={seen.isError ? errorMessage(seen.error) : null} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// What the agent knows
// ---------------------------------------------------------------------------

function KnownSide({ known }: { known: Known }) {
  const ai = useAiOn();
  const switchId = useId();
  return (
    <Side
      icon={<BookOpenText aria-hidden />}
      title={KNOWN}
      about="The agent in the sidebar reads this with every question, and adds to it as you talk."
      actions={
        <>
          <label htmlFor={switchId} className="flex items-center gap-2 pr-1 text-sm">
            On
            <Switch id={switchId} checked={known.on} onCheckedChange={known.setOn} />
          </label>
          {ai && (
            <Button type="button" size="sm" variant="outline">
              <MessageSquareMore /> Talk about it
            </Button>
          )}
        </>
      }
    >
      <KnownProposal known={known} />
      <Sentences
        title="It knows"
        name="the agent"
        entries={known.entries}
        room={KNOWN_LIMITS.entries}
        busy={false}
        placeholder="Such as: Sprints run from Thursday to Wednesday."
        empty="Nothing yet. Tell the agent how your team works, or add a sentence here."
        save={known.save}
      />
    </Side>
  );
}

// ---------------------------------------------------------------------------
// A field's agent
// ---------------------------------------------------------------------------

/** What a field's agent gives, by its kind. */
const KIND_WORDS = {
  write: "Writes the field's text at its button, for you to keep or drop.",
  choose: "Suggests one at its button, from the item and others like it.",
  set: "Suggests one at its button, from the item and others like it.",
} as const satisfies Record<FieldAgent["kind"], string>;

/** Shows a field's agent as the api answered with it, in the list every part of the app reads. */
function useShowMemory(): (agent: FieldAgent) => void {
  const client = useQueryClient();
  return (agent) => client.setQueryData<FieldAgentsResponse>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === agent.field ? agent : one)) });
}

function FieldSide({ agent, memory, changes }: { agent: FieldAgent; memory: FieldMemory; changes: MemoryChange[] }) {
  const show = useShowMemory();
  // The task as I'm typing it; null while it's the saved one.
  const [task, setTask] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const taskId = useId();
  const askId = useId();
  const switchId = useId();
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
  const label = agent.label;

  const typed = task ?? memory.task;
  const taskChanged = task !== null && task.trim() !== memory.task;
  const taskFits = typed.trim().length > 0 && typed.trim().length <= FIELD_MEMORY_LIMITS.task;
  const saveTask = () => {
    if (taskChanged && taskFits && !busy) change.mutate({ task: typed.trim() }, { onSuccess: () => setTask(null) });
  };

  return (
    <Side
      icon={<Bot aria-hidden />}
      title={`${label}'s agent`}
      about={KIND_WORDS[agent.kind]}
      actions={
        asking ? (
          <span role="group" aria-label={agent.fromStart ? `Reset ${label}'s memory?` : `Remove ${label}'s memory?`} className="flex flex-wrap items-center gap-1.5 text-sm">
            {agent.fromStart ? "Back to how sluis came with it?" : "Remove it, and its button?"}
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => remove.mutate()}>
              {agent.fromStart ? "Reset" : "Remove"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Keep
            </Button>
          </span>
        ) : (
          <>
            <label htmlFor={switchId} className="flex items-center gap-2 pr-1 text-sm" title={memory.on ? "On: the field has its agent's button" : "Off: the field has no button, and its memory waits"}>
              On
              <Switch id={switchId} checked={memory.on} disabled={busy} onCheckedChange={(on) => change.mutate({ on })} />
            </label>
            {ai && (
              <Button type="button" size="sm" variant="outline" title={`Talk with the agent about what ${label}'s agent does and keeps in mind`} onClick={() => talkAbout(agent.field)}>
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
          </>
        )
      }
    >
      <FromTheAgent changes={changes} />
      <Problem text={change.isError ? errorMessage(change.error) : remove.isError ? errorMessage(remove.error) : null} />
      {/* Side by side while there's room for both, which is most of the time; under each other beside the agent's sidebar. */}
      <div className="grid gap-x-8 gap-y-5 @3xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          <Sentences
            title="Keeps in mind"
            name={`${label}'s agent`}
            entries={memory.entries}
            room={FIELD_MEMORY_LIMITS.entries}
            busy={busy}
            placeholder={agent.field === "title" ? "Such as: Titles are in Dutch." : "A sentence it should keep in mind"}
            empty={`Nothing yet. What you add is said after the task, every time ${label}'s button is pressed.`}
            save={(wanted, done) => change.mutate({ entries: wanted }, { onSuccess: done })}
            onTyping={() => change.reset()}
          />
          {agent.kind === "write" && (
            // Only the fields I write: a field I choose or set can always ask, as one of its three answers.
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <label htmlFor={askId} className="text-xs font-medium">
                  May ask first
                </label>
                <p id={`${askId}-hint`} className="text-xs text-muted-foreground">
                  With too little to go on, it asks one question in place of writing.
                </p>
              </div>
              <Switch id={askId} checked={memory.mayAsk} disabled={busy} aria-describedby={`${askId}-hint`} onCheckedChange={(mayAsk) => change.mutate({ mayAsk })} />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium">
            <label htmlFor={taskId}>Its task</label>
            <Fill used={typed.trim().length} room={FIELD_MEMORY_LIMITS.task} more={agent.fromStart ? (memory.ownTask ? "changed from sluis's" : "as sluis came with it") : undefined} />
          </span>
          <Textarea
            id={taskId}
            value={typed}
            disabled={busy}
            className="field-sizing-content max-h-[22rem] min-h-20 text-sm md:text-sm"
            onChange={(event) => {
              change.reset();
              setTask(event.target.value);
            }}
          />
          {(taskChanged || (agent.fromStart && memory.ownTask)) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {taskChanged && (
                <>
                  <Button type="button" size="sm" disabled={!taskFits || busy} onClick={saveTask}>
                    {change.isPending ? "Saving…" : "Save task"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setTask(null)}>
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
      </div>
    </Side>
  );
}

/** A field that has no agent yet: the task proposed for it, to add as it is or in my words. */
function NoAgentSide({ agent, changes }: { agent: FieldAgent; changes: MemoryChange[] }) {
  const show = useShowMemory();
  const [typed, setTyped] = useState<string | null>(null);
  const task = typed ?? agent.proposedTask;
  const taskId = useId();
  const ai = useAiOn();
  const { talkAbout } = useAskAgent();
  const save = useMutation({ mutationFn: api.changeMemory, onSuccess: show });
  const tooLong = task.length > FIELD_MEMORY_LIMITS.task;
  return (
    <Side icon={<Plus aria-hidden />} title={`${agent.label} has no agent yet`} about={`${KIND_WORDS[agent.kind]} Once it has a task, ${agent.label} gets its button in an item's details.`}>
      <FromTheAgent changes={changes} />
      <div className="flex max-w-2xl flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium">
          <label htmlFor={taskId}>Its task, as proposed</label>
          <Fill used={task.length} room={FIELD_MEMORY_LIMITS.task} />
        </span>
        <Textarea
          id={taskId}
          value={task}
          aria-invalid={tooLong || undefined}
          className="field-sizing-content min-h-20 text-sm md:text-sm"
          onChange={(event) => {
            save.reset();
            setTyped(event.target.value);
          }}
        />
        <Problem text={save.isError ? errorMessage(save.error) : null} />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" disabled={task.trim() === "" || tooLong || save.isPending} onClick={() => save.mutate({ field: agent.field, change: { task: task.trim() } })}>
            <Plus /> {save.isPending ? "Adding…" : "Add its agent"}
          </Button>
          {ai && (
            <Button type="button" size="sm" variant="outline" onClick={() => talkAbout(agent.field)}>
              <MessageSquareMore /> Talk about it
            </Button>
          )}
        </div>
      </div>
    </Side>
  );
}

// ---------------------------------------------------------------------------
// The page: the menu, and the memory picked in it
// ---------------------------------------------------------------------------

/** A memory in the menu: what it holds at its end, and before that how many of the agent's changes wait at it. */
function MenuEntry({ picked, icon, label, holds, waiting, dim, onPick }: { picked: boolean; icon: ReactNode; label: string; holds?: string | undefined; waiting: number; dim?: boolean; onPick: () => void }) {
  return (
    <li>
      <button
        type="button"
        aria-current={picked ? "true" : undefined}
        aria-label={waiting > 0 ? `${label}: ${waiting} from the agent` : label}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0",
          picked ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          dim && !picked && "text-muted-foreground/70",
        )}
        onClick={onPick}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {waiting > 0 && (
          <span aria-hidden className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] leading-none font-medium text-white tabular-nums">
            {waiting}
          </span>
        )}
        {holds && (
          <span aria-hidden className="text-xs font-normal text-muted-foreground tabular-nums">
            {holds}
          </span>
        )}
      </button>
    </li>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <li className="px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">{children}</li>;

export function MemoriesPage() {
  const titleId = useId();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby={titleId} className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 id={titleId} className="text-xl font-semibold">
            Memories
          </h1>
          <p className="text-sm text-muted-foreground">What the agent knows, and what each field's agent does and keeps in mind.</p>
        </header>
        <Memories />
      </section>
    </div>
  );
}

function Memories() {
  const query = useMemories();
  const ai = useAiOn();
  const known = useKnownStub();
  // The memory I picked; until then the first one the agent has something for, else what it knows.
  const [mine, setMine] = useState<Picked | null>(null);
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error, "Couldn't read the memories.")} />;
  const { agentsOn, fields, fromAgent } = query.data;
  const withAgent = fields.filter((agent) => agent.memory);
  const without = fields.filter((agent) => !agent.memory);
  const waitingAt = (field: FieldName) => fromAgent.filter((change) => change.field === field).length;
  const picked: Picked = mine ?? (known.proposed ? "known" : (fromAgent[0]?.field ?? "known"));
  const agent = fields.find((one) => one.field === picked);
  // Why no field shows its button, whatever its memory says.
  // AI has no switch: it's on while the chat model has its address and its name (PLAN.md M28).
  const off = !ai
    ? { why: "AI is off, so the agent reads none of this and no field shows its agent's button.", to: "ai.chat.address" as const, link: "Name a chat model under AI" }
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
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
        <nav aria-label="Memories" className="shrink-0 md:sticky md:top-4 md:w-64">
          <ul className="flex flex-col gap-0.5">
            <MenuEntry picked={picked === "known"} icon={<BookOpenText aria-hidden />} label={KNOWN} holds={String(known.entries.length)} waiting={known.proposed ? 1 : 0} onPick={() => setMine("known")} />
            <Heading>Field agents</Heading>
            {withAgent.map((one) => (
              <MenuEntry
                key={one.field}
                picked={picked === one.field}
                icon={<Bot aria-hidden />}
                label={one.label}
                holds={!one.memory?.on ? "off" : one.memory.entries.length > 0 ? String(one.memory.entries.length) : undefined}
                waiting={waitingAt(one.field)}
                dim={!one.memory?.on}
                onPick={() => setMine(one.field)}
              />
            ))}
            {without.length > 0 && <Heading>No agent yet</Heading>}
            {without.map((one) => (
              <MenuEntry key={one.field} picked={picked === one.field} icon={<Plus aria-hidden />} label={one.label} waiting={waitingAt(one.field)} dim onPick={() => setMine(one.field)} />
            ))}
          </ul>
        </nav>
        {/* Made anew for each memory, so what I was typing at one doesn't show at the next. */}
        {!agent ? (
          <KnownSide known={known} />
        ) : agent.memory ? (
          <FieldSide key={agent.field} agent={agent} memory={agent.memory} changes={fromAgent.filter((change) => change.field === agent.field)} />
        ) : (
          <NoAgentSide key={agent.field} agent={agent} changes={fromAgent.filter((change) => change.field === agent.field)} />
        )}
      </div>
    </div>
  );
}
