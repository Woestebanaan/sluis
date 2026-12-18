/**
 * The Memories page (/memories; PLAN.md M30), from the menu on the left, under Terminals: a
 * menu of the memories on the left and the one picked on the right, as Settings has its
 * sections.
 *
 * The menu lists the general knowledge (what the agent in the sidebar knows), then every field
 * agent by where its button is ("Details side panel", "New item dialog", AGENT_PLACE_LABELS),
 * and under "No agent yet" every field that hasn't one, so a new memory needs no dialog: picking
 * one shows the task proposed for it, to add. Each is called "Field agent: <field>" on its side,
 * with its place first in the line under it. A memory's side
 * has its sentences, each changed in place, the memories it follows with their rules, and for a
 * field its task beside that. What the agent proposed for a memory shows on top of that
 * memory, with a count at it in the menu. Which memory is picked is in the address
 * (`?memory=title`), so a conversation's link opens the memory it was about.
 *
 * They're kept in memories.jsonc in the data folder, which is mine to edit as text too: Settings,
 * under AI, Memories, and the command menu hand it to this computer's editor. A mistake in the
 * file is said on top of the page, with its line, while what was read before stays in use.
 * Whether the agent reads the general knowledge, and whether fields have their agents, are
 * settings there too: this page says when one is off, with a link to it.
 */
import {
  AGENT_PLACE_LABELS,
  FIELD_AGENTS,
  FIELD_MEMORY_LIMITS,
  KNOWLEDGE,
  KNOWLEDGE_LABEL,
  KNOWLEDGE_LIMITS,
  type AgentName,
  type FieldAgent,
  type FieldMemory,
  type FieldMemoryChange,
  type FieldMemoryEntry,
  type Knowledge,
  type KnowledgeChange,
  type MemoriesView,
  type EntryAuthor,
  type MemoryChange,
  type MemoryName,
} from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { BookOpenText, Bot, Check, MessageSquareMore, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { ChangeFrom } from "@/components/look-back";
import { MemoryChangeView } from "@/components/memory-change";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
const who = (by: EntryAuthor) => (by === "me" ? "me" : by === "sluis" ? "sluis" : "the agent");
/** "me, 4 Dec", or "today" for today's. A sentence I wrote in the file says no day. */
const whoAndWhen = (by: EntryAuthor, at: string | null, now: number) => (at === null ? who(by) : `${who(by)}, ${dayKey(at) === dayKey(now) ? "today" : shortDay(dayKey(at), now)}`);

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
  adds,
  entries,
  room,
  busy,
  placeholder,
  empty,
  save,
  onTyping,
}: {
  title: string;
  /** What the field that adds one is called: "Something for Title's agent to keep in mind". */
  adds: string;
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
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title={entry.at ? dateTime(entry.at) : "Written in memories.jsonc"}>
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
          {adds}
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
    onSuccess: () => client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.status === "waiting") }),
  });
  const saved = changes.filter((change) => change.status === "saved");
  if (changes.length === 0) return null;
  return (
    <section aria-label="From the agent" className="flex flex-col gap-2">
      {changes.map((change) => (
        <div key={change.id} className="flex flex-col gap-1">
          <ChangeFrom threadId={change.threadId} />
          <MemoryChangeView change={change} />
        </div>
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
// The general knowledge
// ---------------------------------------------------------------------------

function KnownSide({ knowledge, on, changes }: { knowledge: Knowledge; on: boolean; changes: MemoryChange[] }) {
  const ai = useAiOn();
  const client = useQueryClient();
  const { talkAbout } = useAskAgent();
  const change = useMutation({
    mutationFn: (next: KnowledgeChange) => api.changeKnowledge(next),
    onSuccess: (saved) => client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, knowledge: saved }),
  });
  const busy = change.isPending;
  return (
    <Side
      icon={<BookOpenText aria-hidden />}
      title={KNOWLEDGE_LABEL}
      about="The agent in the sidebar reads this with every question, and proposes what to add as you talk."
      actions={
        ai && (
          <Button type="button" size="xs" variant="outline" title="Talk with the agent about the general knowledge" onClick={() => talkAbout(KNOWLEDGE)}>
            <MessageSquareMore /> Talk about it
          </Button>
        )
      }
    >
      {/* Its switch is a setting: only I change one, in Settings. */}
      {!on && (
        <p role="status" className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          General knowledge is off, so the agent reads none of it. The sentences wait as they are.{" "}
          <Link to="/settings" search={settingsSearch("ai", "ai.memories.knowledge")} className={LINK}>
            Turn it on in Settings
          </Link>
        </p>
      )}
      <FromTheAgent changes={changes} />
      <Problem text={change.isError ? errorMessage(change.error) : null} />
      <Sentences
        title="It knows"
        adds="Something for the agent to know"
        entries={knowledge.entries}
        room={KNOWLEDGE_LIMITS.entries}
        busy={busy}
        placeholder="Such as: Sprints run from Thursday to Wednesday."
        empty="Nothing yet. Tell the agent how you and your team work, or add a sentence here."
        save={(wanted, done) => change.mutate({ entries: wanted }, { onSuccess: done })}
        onTyping={() => change.reset()}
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

/** A rule to show how one reads, in the field that adds one: generic, for anyone's work. */
const EXAMPLE_RULES: Partial<Record<FieldAgent["writes"], string>> = {
  title: "Such as: Name the component first.",
  description: "Such as: Name the screen it happens on.",
  priority: "Such as: Security bugs are at least High.",
  labels: "Such as: Every bug gets the label bug.",
};

/** What the New item dialog's own two do, apart from the item's Title and Description. */
const NEW_ITEM_WORDS: Partial<Record<AgentName, string>> = {
  newTitle: "Writes the title from the description.",
  newDescription: "Writes a first description from the title and your notes.",
};

/**
 * The memories whose rules this one keeps in mind too, each with those rules, and the others
 * to follow. Their sentences are said after the task with its own, so two agents that write the
 * same field keep to the same rules; what those follow in turn isn't.
 */
function Follows({ agent, memory, all, busy, save }: { agent: FieldAgent; memory: FieldMemory; all: FieldAgent[]; busy: boolean; save: (follows: AgentName[]) => void }) {
  const followed = memory.follows.flatMap((name) => all.filter((one) => one.field === name));
  const others = all.filter((one) => one.field !== agent.field && one.memory && !memory.follows.includes(one.field));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between gap-3 text-xs font-medium">
        Follows
        {others.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="xs" variant="ghost" disabled={busy} aria-label={`Follow another memory with ${agent.label}'s agent`}>
                <Plus /> Follow…
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(["item", "newItem"] as const).map((place) => {
                const here = others.filter((one) => one.place === place);
                return (
                  here.length > 0 && (
                    <DropdownMenuGroup key={place}>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">{AGENT_PLACE_LABELS[place]}</DropdownMenuLabel>
                      {here.map((one) => (
                        <DropdownMenuItem key={one.field} aria-label={one.label} onSelect={() => save([...memory.follows, one.field])}>
                          {FIELD_AGENTS[one.writes].label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                  )
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
      {followed.length === 0 ? (
        <p className="text-xs text-muted-foreground">No other memory. Follow one to keep to its rules too.</p>
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label={`What ${agent.label}'s agent follows`}>
          {followed.map((one) => (
            <li key={one.field} className="rounded-md border px-3 py-2 text-sm">
              <span className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <Link to="/memories" search={{ memory: one.field }} className={LINK} aria-label={one.label}>
                    {FIELD_AGENTS[one.writes].label}
                  </Link>
                  <span className="truncate text-xs text-muted-foreground">{AGENT_PLACE_LABELS[one.place]}</span>
                </span>
                <Button type="button" size="icon-xs" variant="ghost" aria-label={`Stop following ${one.label}`} title={`Stop following ${one.label}`} disabled={busy} onClick={() => save(memory.follows.filter((name) => name !== one.field))}>
                  <X />
                </Button>
              </span>
              {one.memory && one.memory.entries.length > 0 ? (
                <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
                  {one.memory.entries.map((entry) => (
                    <li key={entry.id}>{entry.text}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-0.5 text-xs text-muted-foreground">Keeps nothing in mind yet.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Shows a field's agent as the api answered with it, in the list every part of the app reads. */
function useShowMemory(): (agent: FieldAgent) => void {
  const client = useQueryClient();
  return (agent) => client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === agent.field ? agent : one)) });
}

function FieldSide({ agent, memory, all, changes }: { agent: FieldAgent; memory: FieldMemory; all: FieldAgent[]; changes: MemoryChange[] }) {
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
      title={`Field agent: ${FIELD_AGENTS[agent.writes].label}`}
      about={`${AGENT_PLACE_LABELS[agent.place]} · ${NEW_ITEM_WORDS[agent.field] ?? KIND_WORDS[agent.kind]}`}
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
              <Button type="button" size="xs" variant="outline" title={`Talk with the agent about what ${label}'s agent does and keeps in mind`} onClick={() => talkAbout(agent.field)}>
                <MessageSquareMore /> Talk about it
              </Button>
            )}
            {agent.fromStart ? (
              <Button type="button" size="sm" variant="ghost" disabled={busy || memory.asCame} title={memory.asCame ? "It's as sluis came with it" : undefined} onClick={() => setAsking(true)}>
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
            adds={`Something for ${label}'s agent to keep in mind`}
            entries={memory.entries}
            room={FIELD_MEMORY_LIMITS.entries}
            busy={busy}
            placeholder={EXAMPLE_RULES[agent.writes] ?? "A sentence it should keep in mind"}
            empty={`Nothing yet. What you add is said after the task, every time ${label}'s button is pressed.`}
            save={(wanted, done) => change.mutate({ entries: wanted }, { onSuccess: done })}
            onTyping={() => change.reset()}
          />
          <Follows agent={agent} memory={memory} all={all} busy={busy} save={(follows) => change.mutate({ follows })} />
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
    <Side icon={<Plus aria-hidden />} title={`Field agent: ${agent.label}`} about={`${AGENT_PLACE_LABELS[agent.place]} · None yet. ${KIND_WORDS[agent.kind]} Once it has a task, ${agent.label} gets its button in an item's details.`}>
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
            <Button type="button" size="xs" variant="outline" onClick={() => talkAbout(agent.field)}>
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
function MenuEntry({
  picked,
  icon,
  label,
  shown,
  holds,
  waiting,
  dim,
  onPick,
}: {
  picked: boolean;
  icon: ReactNode;
  label: string;
  /** What the entry says, when its heading says the rest ("Title" under New item). */
  shown?: string;
  holds?: string | undefined;
  waiting: number;
  dim?: boolean;
  onPick: () => void;
}) {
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
        <span className="min-w-0 flex-1 truncate">{shown ?? label}</span>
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

/** What's wrong in the file, with its line: sluis goes on with what it read before, and writes nothing there meanwhile. */
function FileProblems({ problems }: { problems: MemoriesView["file"]["problems"] }) {
  if (problems.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
      <p className="font-medium">memories.jsonc has {problems.length === 1 ? "a mistake" : `${problems.length} mistakes`}. What sluis read before stays in use until it's fixed.</p>
      <ul className="flex list-disc flex-col gap-0.5 pl-5 text-muted-foreground">
        {problems.map((problem, index) => (
          <li key={index} className="wrap-anywhere">
            {problem.line !== undefined && <span className="font-medium text-foreground">Line {problem.line}: </span>}
            {problem.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MemoriesPage() {
  const titleId = useId();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby={titleId} className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 id={titleId} className="text-xl font-semibold">
            Memories
          </h1>
          <p className="text-sm text-muted-foreground">The general knowledge, and what each field's agent does and keeps in mind.</p>
        </header>
        <Memories />
      </section>
    </div>
  );
}

function Memories() {
  const query = useMemories();
  const ai = useAiOn();
  // The memory I picked is in the address (?memory=title), so a link opens one and Back goes to the one before;
  // until I pick, the first one the agent has something for, else the general knowledge.
  const mine = useSearch({ from: "/_site/memories" }).memory ?? null;
  const navigate = useNavigate({ from: "/memories" });
  const setMine = (memory: MemoryName) => void navigate({ search: (before) => ({ ...before, memory }) });
  // The page's own pick, made once as the memories come: it stays while I look, so saving the last of the agent's
  // changes there, or a new one coming in elsewhere, doesn't move the page to another memory.
  const [first, setFirst] = useState<MemoryName | null>(null);
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error, "Couldn't read the memories.")} />;
  const { agentsOn, knowledgeOn, knowledge, fields, fromAgent, file } = query.data;
  const withAgent = fields.filter((agent) => agent.memory && agent.place === "item");
  const newItem = fields.filter((agent) => agent.memory && agent.place === "newItem");
  const without = fields.filter((agent) => !agent.memory);
  const changesAt = (name: MemoryName) => fromAgent.filter((change) => change.field === name);
  const opening = fromAgent[0]?.field ?? KNOWLEDGE;
  if (first === null) setFirst(opening);
  const picked: MemoryName = mine ?? first ?? opening;
  const agent = fields.find((one) => one.field === picked);
  const entryOf = (one: FieldAgent, shown?: string) => (
    <MenuEntry
      key={one.field}
      picked={picked === one.field}
      icon={<Bot aria-hidden />}
      label={one.label}
      {...(shown ? { shown } : {})}
      holds={!one.memory?.on ? "off" : one.memory.entries.length > 0 ? String(one.memory.entries.length) : undefined}
      waiting={changesAt(one.field).length}
      dim={!one.memory?.on}
      onPick={() => setMine(one.field)}
    />
  );
  // Why the agent reads nothing here, or no field shows its button, whatever its memory says.
  // AI has no switch: it's on while the chat model has its address and its name (PLAN.md M28).
  const off = !ai
    ? { why: "AI is off, so the agent reads none of this and no field shows its agent's button.", to: "ai.chat.address" as const, link: "Name a chat model under AI" }
    : !agentsOn
      ? { why: "Field agents are off, so no field shows its agent's button.", to: "ai.memories.enabled" as const, link: "Turn it on under AI" }
      : undefined;

  return (
    <div className="flex flex-col gap-4">
      <FileProblems problems={file.problems} />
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
            <MenuEntry
              picked={picked === KNOWLEDGE}
              icon={<BookOpenText aria-hidden />}
              label={KNOWLEDGE_LABEL}
              holds={!knowledgeOn ? "off" : knowledge.entries.length > 0 ? String(knowledge.entries.length) : undefined}
              waiting={changesAt(KNOWLEDGE).length}
              dim={!knowledgeOn}
              onPick={() => setMine(KNOWLEDGE)}
            />
            <Heading>{AGENT_PLACE_LABELS.item}</Heading>
            {withAgent.map((one) => entryOf(one))}
            {newItem.length > 0 && <Heading>{AGENT_PLACE_LABELS.newItem}</Heading>}
            {newItem.map((one) => entryOf(one, FIELD_AGENTS[one.writes].label))}
            {without.length > 0 && <Heading>No agent yet</Heading>}
            {without.map((one) => (
              <MenuEntry key={one.field} picked={picked === one.field} icon={<Plus aria-hidden />} label={one.label} waiting={changesAt(one.field).length} dim onPick={() => setMine(one.field)} />
            ))}
          </ul>
        </nav>
        {/* Made anew for each memory, so what I was typing at one doesn't show at the next. */}
        {!agent ? (
          <KnownSide knowledge={knowledge} on={knowledgeOn} changes={changesAt(KNOWLEDGE)} />
        ) : agent.memory ? (
          <FieldSide key={agent.field} agent={agent} memory={agent.memory} all={fields} changes={changesAt(agent.field)} />
        ) : (
          <NoAgentSide key={agent.field} agent={agent} changes={changesAt(agent.field)} />
        )}
      </div>
    </div>
  );
}
