/**
 * Apply and Discard for one draft that waits, wherever it shows: a draft item's details, an
 * item's activity and the activity page. Applying is my explicit action (CLAUDE.md, hard rule 1): it goes
 * through the changes flow, which shows the conflict dialog when a tool changed since the
 * draft was made, and a toast for how it went.
 *
 * A draft has no form of its own (it had one, behind an Edit button, until v0.49.3). What it
 * does changes where its item shows: the fields, the description and the parent in the
 * details, which go into the item's waiting drafts, and a draft item in its own details. A
 * draft that went out of date can't be changed there, so it's discarded and made again.
 */
import type { DraftRow } from "@planner/core";
import { useChange } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { useChanges, type ChangeOutcome } from "@/lib/changes";
import { useSelectItem } from "@/lib/details";
import { dateTime } from "@/lib/format";

export interface DraftButtonsProps {
  draft: { id: string; summary: string; state: string };
  onDone?: (outcome: ChangeOutcome) => void;
  /** "xs" in a draft item's details, where they sit in a compact group. */
  size?: "sm" | "xs";
}

export function DraftButtons({ draft, onDone, size = "sm" }: DraftButtonsProps) {
  const { applyDraft, discard } = useChanges();
  const change = useChange();
  const outOfDate = draft.state === "out_of_date";
  // Not `onDone?.(await change.run(task))`: without onDone, that skips the change itself.
  const run = async (task: () => Promise<ChangeOutcome>) => {
    const outcome = await change.run(task);
    onDone?.(outcome);
  };
  return (
    <>
      <Button
        size={size}
        disabled={change.off || outOfDate}
        title={(outOfDate ? "Out of date, so it can't be applied. Discard it and make the change again." : undefined)}
        onClick={() => void run(() => applyDraft(draft.id))}
      >
        Apply
      </Button>
      <Button size={size} variant="outline" disabled={change.off} onClick={() => void run(() => discard(draft))}>
        Discard
      </Button>
    </>
  );
}

/**
 * What a draft item's details offer where a synced item's have Edit, Close and Delete:
 * who drafted it and why, and Apply, which creates it in the tool, or Discard. Once it's
 * applied the details show the new item, since the api answers its tempId with it. Once
 * it's discarded, nothing is selected.
 */
export function DraftItemActions({ draft, tool }: { draft: DraftRow; tool: string }) {
  const select = useSelectItem();
  const why = draft.reason.trim();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        A draft: it isn't in {tool} until you apply it. {draft.author === "agent" ? "Drafted by the agent" : "Drafted here"},{" "}
        <time dateTime={draft.createdAt} title={dateTime(draft.createdAt)}>
          {dateTime(draft.createdAt)}
        </time>
        .
      </p>
      {why && <p className="text-xs">Why: {why}</p>}
      {draft.state === "failed" && draft.error && (
        <p role="alert" className="text-xs text-destructive">
          {tool} didn't take it: {draft.error}
        </p>
      )}
      <ButtonGroup aria-label="Actions" className="self-end">
        <DraftButtons
          draft={draft}
          size="xs"
          onDone={(outcome) => {
            if (outcome.status === "discarded") select(null);
          }}
        />
      </ButtonGroup>
    </div>
  );
}
