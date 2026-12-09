/**
 * A draft item: the work item a create draft makes, before it's applied (PLAN.md section
 * 15). The details sidebar shows it the way it shows a synced item, from the same
 * ItemDetail: the item as drafted, under its parent. Until it's in the tool it has no
 * links, children, history, changes or possible duplicates.
 *
 * A draft item stands alone: no other draft can name it, as a parent, a link end or an item
 * to change (draftItemProblem). So discarding it leaves nothing behind, and its id is only
 * the api's to give, from its own draft's id (newItemId), which keeps every one apart.
 */
import type { Draft, DraftOp, DraftOpInput, WorkItem } from "../schemas";
import { overlayDrafts, sortDrafts, type OverlayContext, type OverlaidItem } from "./overlay";

/** The id a draft item goes by until its draft is applied: new:<the create draft's id>. */
export const newItemId = (draftId: string): string => `new:${draftId}`;

/** An op as it's stored: a create gets its draft item's id, whatever the request sent. */
export function withNewItemId(op: DraftOpInput, draftId: string): DraftOp {
  return op.kind === "create" ? { ...op, tempId: newItemId(draftId) } : op;
}

/**
 * Why a draft can't name a draft item: it isn't in the tool until its draft is applied, so
 * there's nothing to put under it, link or change yet. Said so the agent and I both know
 * what to do instead.
 */
export function draftItemProblem(id: string, as: "parent" | "item" = "item"): string {
  const what = as === "parent" ? "can't be a parent" : "can't be linked or changed by another draft";
  const own = /^new:(dft_[\w-]+)$/.exec(id)?.[1];
  // Its own fields, parent and type change in the draft that makes it.
  const instead = as === "item" && own ? ` To change its fields, parent or type, edit the draft that makes it, ${own}, instead.` : "";
  return `${id} is a draft item, and a draft item ${what}: it isn't in the tool until its draft is applied. Draft this once it's applied, with the new item's id.${instead}`;
}

/** Open, or failed and worth another try. Either way it needs Apply or Discard from me. */
export const isWaitingDraft = (draft: { state: string }): boolean => draft.state === "open" || draft.state === "failed";

/**
 * The create draft a tempId stands for, among the drafts that create an item with it. Since
 * newItemId there's one; drafts stored before it may share a tempId (the agent numbered
 * each turn's new items from new:1). Then the newest that waits wins, open before failed,
 * as views show the newest open one; else the newest of all, which says what became of it.
 */
export function createDraftFor(tempId: string, drafts: readonly Draft[]): Draft | undefined {
  const creates = sortDrafts(drafts.filter((draft) => draft.op.kind === "create" && draft.op.tempId === tempId)).reverse();
  const waiting = creates.filter(isWaitingDraft);
  return waiting.find((draft) => draft.state === "open") ?? waiting[0] ?? creates[0];
}

export interface DraftItemParts {
  /** The item as drafted, with its draft mark. */
  item: OverlaidItem;
  /** Its parent as the tool has it, without its description. */
  linked: WorkItem[];
  /** The items its draft names, for saying it in words. */
  items: ReadonlyMap<string, WorkItem>;
}

/**
 * The parts of a draft item's details. `synced` holds the synced items its draft names: its
 * parent. A create that failed still shows, as drafted, so it can be tried again or discarded.
 */
export function draftItemDetail(create: Draft, synced: ReadonlyMap<string, WorkItem>, context: OverlayContext = {}): DraftItemParts {
  if (create.op.kind !== "create") throw new Error(`Draft ${create.id} isn't a create draft.`);
  const { tempId } = create.op;
  const overlay = overlayDrafts({ items: [...synced.values()], relations: [] }, [{ ...create, state: "open" }], context);
  const item = overlay.items.find((other) => other.id === tempId);
  if (!item) throw new Error(`Draft ${create.id} didn't make ${tempId}.`);
  const parent = item.parentId ? synced.get(item.parentId) : undefined;
  const linked = parent ? [(({ description: _description, ...rest }) => rest)(parent)] : [];
  return { item, linked, items: new Map([...synced, [tempId, item]]) };
}
