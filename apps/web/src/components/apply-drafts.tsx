/**
 * Applying the drafts that wait for an item, from its details' header on the full site
 * (PLAN.md, M14), in one group with Delete: Apply sends all of them to the tool, oldest first
 * (the order they were made in), its children's parents and its links included, and Discard
 * drops them all. Each has its own Apply, Discard and Edit in the activity. Applying is my explicit action (CLAUDE.md, hard rule 1): each
 * draft goes through the changes flow, so a change in the tool meanwhile shows the conflict
 * dialog, and a toast says how it went.
 */
import { isWaitingDraft, SOURCE_LABELS, type DraftRow, type WorkItem } from "@planner/core";
import { Undo2 } from "lucide-react";
import { useMemo } from "react";
import { useChange } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useChanges, type ChangeOutcome } from "@/lib/changes";
import { canWrite, NOT_WRITABLE } from "@/lib/editing";
import { useMeta } from "@/lib/queries";
import { errorMessage } from "@/lib/format";

/** The drafts that wait for the item, oldest first: the order they apply in. The activity lists them newest first. */
export function waitingDrafts(drafts: readonly DraftRow[]): DraftRow[] {
  return drafts.filter(isWaitingDraft).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1));
}

/**
 * Applying or discarding every draft that waits for the item, oldest first: for the details'
 * header (ApplyDrafts).
 */
function useApplyDrafts(item: WorkItem, drafts: readonly DraftRow[]) {
  const { data: meta } = useMeta();
  const { applyDraft, refresh } = useChanges();
  const change = useChange();
  const waiting = useMemo(() => waitingDrafts(drafts), [drafts]);
  const tool = SOURCE_LABELS[item.source.system];
  const writable = canWrite(meta, item.source.system);
  const one = waiting.length === 1;

  const applyAll = () =>
    change.run(async () => {
      let outcome: ChangeOutcome = { status: "error", error: "There was nothing to apply." };
      for (const draft of waiting) {
        outcome = await applyDraft(draft.id);
        if (outcome.status !== "applied") break;
      }
      return outcome;
    });

  const discardAll = () =>
    change.run(async () => {
      try {
        for (const draft of waiting) await api.discardDraft(draft.id);
        toast.add({ type: "info", title: one ? "Discarded the draft" : `Discarded ${waiting.length} drafts`, description: `${tool} keeps what it has.`, timeout: 6_000 });
        return { status: "discarded", draftId: waiting[0]!.id };
      } catch (error) {
        const message = errorMessage(error);
        toast.add({ type: "error", title: "Not every draft was discarded", description: message, timeout: 0, priority: "high" });
        return { status: "error", error: message };
      } finally {
        await refresh();
      }
    });

  /** Why Apply is off, or what it does: its title. */
  const applyTitle = writable ? `Apply ${one ? "the draft" : `all ${waiting.length} drafts, oldest first`}: this changes ${tool}` : NOT_WRITABLE(item.source.system);
  return { waiting, one, tool, writable, change, applyAll, discardAll, applyTitle };
}

/**
 * Apply and Discard, while drafts wait for the item: two bare buttons, which the header puts in
 * one group with Delete (item-actions.tsx). Discard's icon isn't Delete's bin: the item stays.
 */
export function ApplyDrafts({ item, drafts }: { item: WorkItem; drafts: readonly DraftRow[] }) {
  const { waiting, one, tool, writable, change, applyAll, discardAll, applyTitle } = useApplyDrafts(item, drafts);
  if (waiting.length === 0) return null;

  return (
    <>
      <Button size="xs" variant="outline" disabled={change.off || !writable} title={applyTitle} onClick={() => void applyAll()}>
        {one ? "Apply draft" : `Apply ${waiting.length} drafts`}
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={change.off}
        title={`${one ? "Discard the draft" : `Discard all ${waiting.length} drafts`}: ${tool} keeps what it has`}
        onClick={() => void discardAll()}
      >
        <Undo2 />
        Discard
      </Button>
    </>
  );
}

/** Under the header's buttons, only when something's wrong: a draft the tool didn't take, or no write token to apply them with. */
export function DraftsProblem({ item, drafts, onShowEach }: { item: WorkItem; drafts: readonly DraftRow[]; onShowEach: () => void }) {
  const { data: meta } = useMeta();
  const waiting = drafts.filter(isWaitingDraft);
  if (waiting.length === 0) return null;
  const tool = SOURCE_LABELS[item.source.system];
  const failed = waiting.filter((draft) => draft.state === "failed").length;
  if (failed > 0) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {tool} didn't take {failed === 1 ? (waiting.length === 1 ? "the draft" : "one of the drafts") : `${failed} of the drafts`}.{" "}
        <button type="button" className="underline underline-offset-2" onClick={onShowEach}>
          See why in Activity
        </button>
      </p>
    );
  }
  return canWrite(meta, item.source.system) ? null : <p className="text-xs text-muted-foreground">{NOT_WRITABLE(item.source.system)}</p>;
}
