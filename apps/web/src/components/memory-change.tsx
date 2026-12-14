/**
 * A change the chat agent proposed to a memory, a field's or what it knows itself (PLAN.md M30,
 * `remember`), shown whole:
 * what it does, what was there and what there will be, and why the agent says it proposed it.
 * While it waits it has Save and Don't save: the click is mine, and the api holds it
 * (POST /api/memories/changes/:id/save), as Apply is for a draft. Once decided it says which.
 *
 * It shows in the conversation the agent proposed it in (MemoryChangeCard, by the id the tool
 * answered with) and on the Memories page among what wants looking at (MemoryChangeView).
 * A memory changes nothing in Jira or Azure DevOps.
 */
import { memoryOpTitle, type MemoriesView, type MemoryChange } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, NotebookPen, X } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useMemoryChange } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** What a block of the change is called: a new sentence has no "was", and one taken out no "becomes". */
const blocksOf = (change: MemoryChange): { label: string; text: string; gone?: boolean }[] => {
  // On or off is in the heading already.
  if (change.op.op === "switch") return [];
  return [
    ...(change.was !== null ? [{ label: change.becomes === null ? "It has now" : "Was", text: change.was, gone: change.becomes === null }] : []),
    ...(change.becomes !== null ? [{ label: change.was === null ? "New" : "Becomes", text: change.becomes }] : []),
  ];
};

/** The change itself, with its buttons while it waits. */
export function MemoryChangeView({ change }: { change: MemoryChange }) {
  const client = useQueryClient();
  // The answer shows at once, here and wherever the change or its memory is listed.
  const show = (next: MemoryChange) => {
    client.setQueryData(queryKeys.memoryChange(next.id), next);
    client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.id !== next.id) });
  };
  const save = useMutation({
    mutationFn: () => api.saveMemoryChange(change.id),
    onSuccess: ({ change: saved, agent, knowledge }) => {
      show(saved);
      client.setQueryData<MemoriesView>(
        queryKeys.memories,
        (view) => view && { ...view, ...(knowledge ? { knowledge } : {}), fields: agent ? view.fields.map((one) => (one.field === agent.field ? agent : one)) : view.fields },
      );
    },
  });
  const drop = useMutation({ mutationFn: () => api.dropMemoryChange(change.id), onSuccess: show });
  const busy = save.isPending || drop.isPending;
  const title = memoryOpTitle(change.field, change.op);
  const failed = save.isError ? save.error : drop.isError ? drop.error : null;

  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <NotebookPen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {title}
      </h4>
      {blocksOf(change).map((block) => (
        <div key={block.label} className="flex flex-col gap-0.5">
          <span className="text-[11px] font-medium text-muted-foreground">{block.label}</span>
          {/* Whole, however long: a task scrolls in its own box. */}
          <p className={cn("max-h-48 overflow-auto rounded-md bg-muted/60 px-2 py-1.5 whitespace-pre-wrap wrap-anywhere", block.gone && "text-muted-foreground line-through")}>{block.text}</p>
        </div>
      ))}
      {change.reason && <p className="text-xs text-muted-foreground">The agent's reason: {change.reason}</p>}
      <Problem text={failed ? errorMessage(failed) : null} />
      {change.status === "waiting" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" disabled={busy} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => drop.mutate()}>
            Don't save
          </Button>
          <span className="text-xs text-muted-foreground">Nothing changes until you save it.</span>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground" title={change.decidedAt ? dateTime(change.decidedAt) : undefined}>
          {change.status === "saved" ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
          {change.status === "saved" ? (change.seen ? "Saved" : "Saved without asking: you switched asking off") : "Not saved"}
        </p>
      )}
    </section>
  );
}

/** A change in the conversation it was proposed in, read by its id: as it is now, which may be decided elsewhere. */
export function MemoryChangeCard({ id }: { id: string }) {
  const query = useMemoryChange(id);
  if (query.isPending) return null;
  if (query.isError) {
    // Reset took it, or another data folder is open: the conversation is older than what it proposed.
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return <p className="text-xs text-muted-foreground">{gone ? "A change to a memory was proposed here. It isn't kept anymore." : errorMessage(query.error, "Couldn't read the change to a memory.")}</p>;
  }
  return <MemoryChangeView change={query.data} />;
}
