/**
 * Reverting an applied change creates a new draft that undoes it, for me to
 * apply (PLAN.md section 10). Applying a draft is the only way to change a tool,
 * so revert isn't special: it just writes the draft for you.
 */
import type { Placement } from "../board";
import { SOURCE_LABELS } from "../board";
import type { DraftOp, EditableFields, ItemAttachment, ItemComment, Relation, Source, WorkItem } from "../schemas";

/** What applied_changes holds about one applied draft. */
export interface AppliedChange {
  id: string;
  draftId: string;
  system: Source | "app";
  itemId: string;
  op: DraftOp;
  before: AppliedState;
  after: AppliedState;
}

/** The parts of an item's state that a revert may need. Each op records the ones it changed. */
export interface AppliedState {
  item?: WorkItem;
  placement?: Pick<Placement, "boardId" | "column">;
  /** The neighbors a card had before it was ranked. */
  rank?: { beforeId?: string; afterId?: string };
  relation?: Relation;
  decision?: "same" | "different";
  /** The comment a change posted, as the tool stored it. */
  comment?: ItemComment;
  /** The files a change attached, as the tool stored them. */
  attachments?: ItemAttachment[];
}

/**
 * The version of an item a change produced: the item, and the revision the re-sync after
 * the apply stored. None when the write left the revision as it was (the tool didn't count
 * it as one), when it removed the item, and for a change to this app's own tables.
 */
export function producedVersion(change: Pick<AppliedChange, "before" | "after">): { itemId: string; revision: string } | undefined {
  const produced = change.after.item;
  if (!produced || produced.source.revision === change.before.item?.source.revision) return undefined;
  return { itemId: produced.id, revision: produced.source.revision };
}

/**
 * Whether an item went from revision `from` to `to` only through changes applied from this
 * app, one after another. A draft made at `from` then doesn't conflict with what the tool has
 * now: nobody else changed the item, I applied another draft of it. That's what applying an
 * agent's draft and mine for one item, one after the other, does.
 */
export function onlyOwnChangesBetween(changes: readonly Pick<AppliedChange, "before" | "after">[], itemId: string, from: string, to: string): boolean {
  const next = new Map<string, string>();
  for (const change of changes) {
    const produced = producedVersion(change);
    const before = change.before.item?.source.revision;
    if (produced?.itemId === itemId && change.before.item?.id === itemId && before !== undefined) next.set(before, produced.revision);
  }
  const seen = new Set<string>();
  for (let at = from; at !== to; ) {
    const step = next.get(at);
    if (step === undefined || seen.has(at)) return false;
    seen.add(at);
    at = step;
  }
  return true;
}

/**
 * A revert draft's reason: "Revert: " and what the revert does ("Restores the earlier
 * values."). It describes the draft for its record; it isn't a reason anyone gave, so the
 * app doesn't show it as one.
 */
const REVERT_PREFIX = "Revert: ";
export const revertReason = (what: string): string => `${REVERT_PREFIX}${what}`;
export const isRevertReason = (reason: string): boolean => reason.startsWith(REVERT_PREFIX);

export type InverseResult =
  | {
      revertible: true;
      op: DraftOp;
      reason: string;
      /** Set when the change produced a revision, so a later edit shows up as a conflict. */
      baseRevision?: string;
    }
  | { revertible: false; reason: string };

/** The field values to go back to, for just the fields the change touched. */
function restoredFields(changed: EditableFields, before: WorkItem): EditableFields {
  const fields: EditableFields = {};
  if (changed.title !== undefined) fields.title = before.title;
  if (changed.description !== undefined) fields.description = before.description ?? "";
  if (changed.state !== undefined) fields.state = before.source.state;
  // The type's own state goes back with it: the earlier state may not be one of the new type's.
  if (changed.type !== undefined) {
    fields.type = before.source.type;
    fields.state = before.source.state;
  }
  if (changed.assigneeId !== undefined) fields.assigneeId = before.assignee?.id ?? null;
  if (changed.sprintId !== undefined) fields.sprintId = before.sprint?.id ?? null;
  if (changed.labels !== undefined) fields.labels = [...before.labels];
  if (changed.points !== undefined) fields.points = before.estimate?.points ?? null;
  if (changed.parentId !== undefined) fields.parentId = before.parentId ?? null;
  if (changed.startDate !== undefined) fields.startDate = before.startDate ?? null;
  if (changed.endDate !== undefined) fields.endDate = before.endDate ?? null;
  if (changed.priority !== undefined && before.priority !== undefined) fields.priority = before.priority;
  return fields;
}

/**
 * What a delete does in each tool: what reverting a create comes to, and why a delete can't be
 * reverted here. Null where sluis deletes nothing: a GitHub issue (PLAN.md M34, choice 5).
 */
const DELETE_DOES: Record<Source, string | null> = {
  jira: "Jira deletes are permanent.",
  "azure-devops": "It goes to the Azure DevOps Recycle Bin.",
  github: null,
};
const DELETED: Record<Source, string> = {
  jira: `${SOURCE_LABELS.jira} deletes are permanent, so this can't be reverted.`,
  "azure-devops": `The item is in the ${SOURCE_LABELS["azure-devops"]} Recycle Bin. Restore it there.`,
  github: `${SOURCE_LABELS.github} deletes are permanent, so this can't be reverted.`,
};

/** Works out the draft that undoes an applied change, or says why there can't be one. */
export function inverseOf(change: AppliedChange): InverseResult {
  const { op, before, after } = change;
  // A change to this app's own tables has no tool; none of those creates, deletes, comments or attaches.
  const tool = change.system === "app" ? undefined : change.system;
  const toolName = tool ? SOURCE_LABELS[tool] : "the tool";
  const baseRevision = after.item?.source.revision;
  const withBase = baseRevision !== undefined ? { baseRevision } : {};

  switch (op.kind) {
    case "update": {
      if (!before.item) return { revertible: false, reason: "The earlier values of this item weren't recorded, so there's nothing to restore." };
      const fields = restoredFields(op.fields, before.item);
      if (Object.keys(fields).length === 0) {
        return { revertible: false, reason: "This item had no priority before, and the tools can't clear one. Set the priority by hand." };
      }
      return { revertible: true, op: { kind: "update", itemId: op.itemId, fields }, reason: "Restores the earlier values.", ...withBase };
    }
    case "move": {
      if (!before.placement) return { revertible: false, reason: "The card's earlier column wasn't recorded, so it can't be put back." };
      const { boardId, column } = before.placement;
      return {
        revertible: true,
        op: { kind: "move", itemId: op.itemId, boardId, column },
        reason: `Moves the card back to ${column}.`,
        ...withBase,
      };
    }
    case "rank": {
      const { beforeId, afterId } = before.rank ?? {};
      if (beforeId === undefined && afterId === undefined) {
        return { revertible: false, reason: "The card's earlier neighbors weren't recorded, so it can't be put back in place." };
      }
      return {
        revertible: true,
        op: {
          kind: "rank",
          itemId: op.itemId,
          ...(beforeId !== undefined ? { beforeId } : {}),
          ...(afterId !== undefined ? { afterId } : {}),
        },
        reason: "Puts the card back in its earlier place.",
        ...withBase,
      };
    }
    case "create":
      if (tool && DELETE_DOES[tool] === null) {
        return { revertible: false, reason: `Reverting this would delete the item, and sluis deletes nothing in ${SOURCE_LABELS[tool]}. Close it, or delete it in ${SOURCE_LABELS[tool]} itself.` };
      }
      return {
        revertible: true,
        op: { kind: "delete", itemId: change.itemId },
        reason: `Deletes the item created by this change.${tool ? ` ${DELETE_DOES[tool]}` : ""}`,
        ...withBase,
      };
    case "delete":
      return { revertible: false, reason: tool ? DELETED[tool] : "A deleted item can't be brought back from here." };
    case "add-link":
    case "local-link":
      // The tool may have given the link an id when it was created. Removing it needs that id.
      return { revertible: true, op: { kind: "remove-link", relation: after.relation ?? op.relation }, reason: "Removes the link this change added." };
    case "remove-link":
      return { revertible: true, op: { kind: "add-link", relation: before.relation ?? op.relation }, reason: "Adds back the link this change removed." };
    case "duplicate-decision":
      return before.decision
        ? {
            revertible: true,
            op: { kind: "duplicate-decision", pairId: op.pairId, decision: before.decision },
            reason: "Goes back to the earlier decision.",
          }
        : { revertible: false, reason: "There was no earlier decision to go back to. Decide on the pair again if you changed your mind." };
    case "add-comment":
      return { revertible: false, reason: `This app doesn't delete comments. Edit or delete it in ${toolName} itself.` };
    case "add-attachment":
      return { revertible: false, reason: `This app doesn't remove attachments. Delete the file in ${toolName} itself.` };
  }
}
