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
import { Decided, ProposalBlock, ProposalButtons, ProposalCard, ProposalFrame } from "@/components/proposal-card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys, useMemoryChange } from "@/lib/queries";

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
    <ProposalFrame
      label={title}
      icon={NotebookPen}
      heading={title}
      reason={change.reason}
      failed={failed}
      footer={
        change.status === "waiting" ? (
          <ProposalButtons says="Nothing changes until you save it.">
            <Button type="button" size="sm" disabled={busy} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => drop.mutate()}>
              Don't save
            </Button>
          </ProposalButtons>
        ) : (
          <Decided icon={change.status === "saved" ? Check : X} at={change.decidedAt}>
            {change.status === "saved" ? (change.seen ? "Saved" : "Saved without asking: you switched asking off") : "Not saved"}
          </Decided>
        )
      }
    >
      {/* Whole, however long: a task scrolls in its own box. */}
      {blocksOf(change).map((block) => (
        <ProposalBlock key={block.label} {...block} className="max-h-48" />
      ))}
    </ProposalFrame>
  );
}

/** A change in the conversation it was proposed in. */
export function MemoryChangeCard({ id }: { id: string }) {
  return (
    <ProposalCard query={useMemoryChange(id)} gone="A change to a memory was proposed here. It isn't kept anymore." unread="Couldn't read the change to a memory.">
      {(change) => <MemoryChangeView change={change} />}
    </ProposalCard>
  );
}
