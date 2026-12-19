/**
 * What can be done to an item from its details' header: apply the drafts that wait for it
 * (apply-drafts.tsx), where "Close as …" used to be and in one group with Delete, or delete it (behind an in-page
 * confirmation, straight to the tool). Everything else is edited in place, in its category,
 * draft first (item-fields.tsx, item-links.tsx): closing it is its Status or State in Fields.
 * Reverting, and each draft on its own, are in the activity (activity-feed.tsx).
 *
 * Open a terminal, while terminals are switched on (PLAN.md M31): it goes to the Terminals page
 * with New terminal open on this item as its task. Nothing starts before my Start there. A button
 * of its own at the left, apart from the group that changes the item (2026-12-18).
 */
import { closeStates, displayId, SOURCE_LABELS, type Source, type WorkItem } from "@planner/core";
import { Link } from "@tanstack/react-router";
import { SquareTerminal, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { useChanges, type ChangeOutcome } from "@/lib/changes";
import { canWrite, statesOf } from "@/lib/editing";
import { useMeta, useSetting } from "@/lib/queries";
import { stateLabel } from "@/lib/tools";

/** What a delete does in each tool, and what its button says. Null where sluis offers none: a GitHub issue is deleted on GitHub (PLAN.md M34, choice 5). */
const DELETE_MEANS: Record<Source, string | null> = {
  jira: "Jira deletes are permanent. It can't be undone, from here or in Jira, and its comments and history go with it.",
  "azure-devops": "It goes to the Azure DevOps Recycle Bin, where it can be restored. This app can't restore it for you.",
  github: null,
};
const DELETE_BUTTON: Record<Source, string | null> = { jira: "Delete from Jira for good", "azure-devops": "Delete from Azure DevOps", github: null };

export function Problem({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {text}
    </p>
  );
}

/**
 * Runs one change, keeping the button busy while it goes. How it went is a toast, from the
 * changes flow; `problem` is for what's wrong before it starts, such as a link to nothing.
 * `off`: busy.
 */
export function useChange() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async <T = ChangeOutcome,>(task: () => Promise<T>): Promise<T> => {
    setBusy(true);
    setProblem(null);
    try {
      return await task();
    } finally {
      setBusy(false);
    }
  };
  return { busy, off: busy, problem, setProblem, run };
}

// ---------------------------------------------------------------------------
// Close and delete
// ---------------------------------------------------------------------------

/** `apply`: Apply and Discard, while drafts wait. */
export function ItemActions({
  item,
  type = item.source.type,
  apply,
}: {
  item: WorkItem;
  /** The type its drafts give it, whose closed state the delete confirmation suggests instead (M19). */
  type?: string;
  apply?: ReactNode;
}) {
  const { data: meta } = useMeta();
  const { submit } = useChanges();
  const change = useChange();
  const [confirming, setConfirming] = useState(false);
  const system = item.source.system;
  const tool = SOURCE_LABELS[system];
  const writable = canWrite(meta, system);
  const closeTo = item.status === "done" ? undefined : closeStates(statesOf(meta, system, item.source.project, type)).find((s) => s.name !== item.source.state)?.name;

  const terminals = useSetting("terminals.enabled").value;
  const deletes = DELETE_MEANS[system] !== null;

  if (item.status === "removed" || (!apply && !writable && !terminals)) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Apart from what changes the item: it changes nothing. */}
        {terminals && (
          <Button size="xs" variant="outline" asChild>
            <Link to="/terminals" search={{ for: item.id }}>
              <SquareTerminal />
              Open a terminal
            </Link>
          </Button>
        )}
        {/* Apply and Discard, then Delete, as one group. */}
        {(apply || writable) && (
          <ButtonGroup aria-label="Actions" className="ml-auto">
            {apply}
            {writable && deletes && (
              <Button size="xs" variant="outline" className="text-destructive hover:text-destructive" aria-expanded={confirming} onClick={() => setConfirming(true)}>
                <Trash2 />
                Delete…
              </Button>
            )}
          </ButtonGroup>
        )}
      </div>

      {confirming && (
        <section role="alertdialog" aria-labelledby="delete-title" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <h2 id="delete-title" className="font-medium">
            Delete {displayId(item)} from {tool}?
          </h2>
          <p>
            {DELETE_MEANS[system]} {closeTo ? `Setting its ${stateLabel(system)} to ${closeTo} keeps everything and is usually enough.` : ""}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={change.off}
             
              onClick={() =>
                void change.run(async () => {
                  const outcome = await submit({ kind: "delete", itemId: item.id }, { baseRevision: item.source.revision });
                  if (outcome.status === "applied" || outcome.status === "discarded") setConfirming(false);
                  return outcome;
                })
              }
            >
              {DELETE_BUTTON[system]}
            </Button>
            <Button size="sm" variant="outline" disabled={change.busy} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
