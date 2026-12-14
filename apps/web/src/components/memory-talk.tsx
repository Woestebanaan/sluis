/**
 * A conversation about a memory, in the agent's sidebar (PLAN.md M30, "The balloon and the +
 * start a conversation about the memory"): the line that says what it's about, and the words
 * it opens with. About a field's memory, or about what the agent itself knows (Talk about it
 * on the Memories page), which opens with the list, numbered, and "What should it know?".
 *
 * The opening words are the page's, made from the memory without a model call and kept in the
 * conversation as it was then (lib/memory-talk.ts). For a field with a memory: whether its
 * agent is on, its task (a long one by its first lines, with Show all), what it keeps in mind,
 * numbered as `remember` numbers them, and "What should change?". For a field without one: the
 * task proposed for it as a change to save, so a memory as proposed is defined with one click.
 * That Save is mine, in the app's own window (PATCH /api/memories/:field); it shows only while
 * the field still has no memory.
 *
 * What I answer goes to the chat agent with a note on what the memory holds, and each change
 * it proposes shows under its answer with Save and Don't save (memory-change.tsx).
 */
import { FIELD_AGENTS, KNOWLEDGE, memoryTalkTitle, type AgentName, type FieldMemoryTalk, type MemoriesView, type MemoryName, type MemoryTalk } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, NotebookPen } from "lucide-react";
import { useId, useState } from "react";
import { AgentPair } from "@/components/field-agent";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { openingOf } from "@/lib/memory-talk";
import { queryKeys, useMemories } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** Under the sidebar's header: the pair of icons, and whose agent the conversation is about. */
export function MemoryTalkLine({ field }: { field: MemoryName }) {
  return (
    <div className="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs" data-memory-talk={field}>
      <AgentPair className="text-muted-foreground" />
      <h3 className="font-medium">{memoryTalkTitle(field)}</h3>
      <Link
        to="/memories"
        search={{ memory: field }}
        className="ml-auto rounded-sm text-muted-foreground underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        Memories
      </Link>
    </div>
  );
}

/** A task longer than this shows by its first lines. */
const LONG_TASK = { characters: 160, lines: 3 };

/** A memory's task: whole when it's short, else its first lines and Show all. */
function Task({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const id = useId();
  const long = text.length > LONG_TASK.characters || text.split("\n").length > LONG_TASK.lines;
  return (
    <div className="flex flex-col items-start gap-1">
      <p id={id} className={cn("w-full rounded-md bg-muted/60 px-2 py-1.5 whitespace-pre-wrap wrap-anywhere", long && !all && "line-clamp-3")}>
        {text}
      </p>
      {long && (
        <Button type="button" variant="link" size="xs" className="h-auto px-0 text-xs" aria-expanded={all} aria-controls={id} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </Button>
      )}
    </div>
  );
}

/** The opening for a field that has a memory: what it held when the conversation started. */
function Held({ label, memory }: { label: string; memory: NonNullable<FieldMemoryTalk["memory"]> }) {
  return (
    <>
      <p>{memory.on ? `${label}'s agent is on.` : `${label}'s agent is switched off, so the field has no button for it.`} Its task:</p>
      <Task text={memory.task} />
      {memory.entries.length === 0 ? (
        <p>It keeps nothing in mind yet.</p>
      ) : (
        <>
          <p>It keeps in mind:</p>
          <ol className="flex list-decimal flex-col gap-1 pl-5" aria-label={`What ${label}'s agent keeps in mind`}>
            {memory.entries.map((text, index) => (
              <li key={index} className="wrap-anywhere">
                {text}
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="font-medium">What should change?</p>
      <p className="text-xs text-muted-foreground">Say it in your own words: “at most eight words”, “drop the second one”, “switch it off for now”. Each change shows here first, to save or not.</p>
    </>
  );
}

/** The opening for a field without a memory: the task proposed for it, to save as it is. */
function Proposed({ field }: { field: AgentName }) {
  const { label } = FIELD_AGENTS[field];
  const client = useQueryClient();
  // As the field is now: once it has a memory, from here or from a change the agent proposed, there's nothing left to save here.
  const agent = useMemories().data?.fields.find((one) => one.field === field);
  const task = agent?.proposedTask ?? FIELD_AGENTS[field].task;
  const save = useMutation({
    mutationFn: () => api.changeMemory({ field, change: { task } }),
    onSuccess: (saved) => client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === saved.field ? saved : one)) }),
  });
  const title = `Give ${label} an agent`;
  return (
    <>
      <p>{label} has no agent yet. This is the task proposed for it:</p>
      <section aria-label={title} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
        <h4 className="flex items-start gap-1.5 font-medium">
          <NotebookPen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {title}
        </h4>
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-medium text-muted-foreground">Its task</span>
          <p className="rounded-md bg-muted/60 px-2 py-1.5 whitespace-pre-wrap wrap-anywhere">{task}</p>
        </div>
        <Problem text={save.isError ? errorMessage(save.error) : null} />
        {agent?.memory ? (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5" aria-hidden />
            {label} has an agent now
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Not until the api said the field has no memory: saving over one would replace its task. */}
            <Button type="button" size="sm" disabled={!agent || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            <span className="text-xs text-muted-foreground">Nothing is there until you save it.</span>
          </div>
        )}
      </section>
      <p>{agent?.memory ? "Say what it should keep in mind, or what should change." : "Save it as it is, or say what its agent should do instead."}</p>
    </>
  );
}

/** The opening for the general knowledge: the list as it was when the conversation started. */
function Known({ memory }: { memory: Extract<MemoryTalk, { field: typeof KNOWLEDGE }>["memory"] }) {
  return (
    <>
      {!memory.on && <p>General knowledge is switched off in Settings, so the agent isn't told any of this.</p>}
      {memory.entries.length === 0 ? (
        <p>The agent knows nothing about you and your work yet.</p>
      ) : (
        <>
          <p>This is what the agent knows about you and your work:</p>
          <ol className="flex list-decimal flex-col gap-1 pl-5" aria-label="General knowledge">
            {memory.entries.map((text, index) => (
              <li key={index} className="wrap-anywhere">
                {text}
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="font-medium">What should it know, or what should change?</p>
      <p className="text-xs text-muted-foreground">Say it in your own words: “sprints run two weeks”, “drop the second one”. Each change shows here first, to save or not.</p>
    </>
  );
}

/** The words a conversation about a memory opens with: nothing for a message that isn't one. */
export function MemoryOpeningMessage({ message }: { message: Pick<UIMessage, "role" | "parts"> }) {
  const talk = openingOf(message);
  if (!talk) return null;
  return (
    <div className="flex flex-col gap-2 text-sm" data-role="assistant" data-memory-opening={talk.field}>
      {talk.field === KNOWLEDGE ? <Known memory={talk.memory} /> : talk.memory ? <Held label={FIELD_AGENTS[talk.field].label} memory={talk.memory} /> : <Proposed field={talk.field} />}
    </div>
  );
}
