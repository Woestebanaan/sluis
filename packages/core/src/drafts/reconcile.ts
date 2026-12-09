/**
 * After each sync, open drafts are checked against what the tools now hold (PLAN.md
 * section 11):
 * - the tool now matches the draft: applied, because someone did it by hand;
 * - the item changed in the tool where the draft changes it: out of date. Tags are the exception:
 *   a draft adds and removes tags on what the item has then (labels.ts), so someone else's tags
 *   don't put it out of date;
 * - the item is gone: out of date, with the reason.
 *
 * Drafts it can't judge stay as they are: new items, ranks, and this app's own links
 * and decisions. Applying them still checks the revision, so nothing is overwritten.
 */
import { SOURCE_LABELS, type Placement } from "../board";
import { labelsDone } from "../labels";
import type { Draft, EditableFields, Relation, Source, WorkItem } from "../schemas";
import { isLocalOp, systemOfOp } from "./apply";
import { openDrafts, relationKey } from "./overlay";

export interface ReconcileFacts {
  /** The snapshot, removed items included, for every item the drafts name. */
  items: ReadonlyMap<string, WorkItem>;
  /** Links from the tools touching those items. */
  relations: readonly Relation[];
  placements: readonly Placement[];
  /** Stored versions by item and revision (versionKey), for what an item looked like when it was drafted. */
  versions: ReadonlyMap<string, WorkItem>;
}

export interface ReconcileUpdate {
  draftId: string;
  state: "applied" | "out_of_date";
  /** In plain words: why. Stored as the draft's note. */
  note: string;
}

export const versionKey = (itemId: string, revision: string) => `${itemId}\n${revision}`;

const sameText = (a: string | undefined, b: string | undefined) => (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();

type FieldName = keyof EditableFields;

/** Whether the item already has the value a draft sets for one field. `base` is the item as it was when drafted, if known. */
function fieldMatches(name: FieldName, fields: EditableFields, item: WorkItem, base: WorkItem | undefined): boolean {
  switch (name) {
    case "title":
      return sameText(fields.title, item.title);
    case "description":
      return sameText(fields.description, item.description);
    case "type":
      return fields.type === item.source.type;
    case "state":
      return fields.state === item.source.state;
    case "assigneeId":
      return (fields.assigneeId ?? null) === (item.assignee?.id ?? null);
    case "priority":
      return fields.priority === item.priority;
    case "sprintId":
      return (fields.sprintId ?? null) === (item.sprint?.id ?? null);
    case "labels":
      return labelsDone(item.labels, base?.labels, fields.labels ?? []);
    case "points":
      return (fields.points ?? null) === (item.estimate?.points ?? null);
    case "parentId":
      return (fields.parentId ?? null) === (item.parentId ?? null);
    case "startDate":
      return (fields.startDate ?? null) === (item.startDate ?? null);
    case "endDate":
      return (fields.endDate ?? null) === (item.endDate ?? null);
  }
}

/** What a field holds on an item, comparable between two versions of it. */
function fieldValue(name: FieldName, item: WorkItem): string {
  switch (name) {
    case "title":
      return item.title;
    case "description":
      return (item.description ?? "").replace(/\s+/g, " ").trim();
    case "type":
      return item.source.type;
    case "state":
      return item.source.state;
    case "assigneeId":
      return item.assignee?.id ?? "";
    case "priority":
      return String(item.priority ?? "");
    case "sprintId":
      return item.sprint?.id ?? "";
    case "labels":
      return [...item.labels].sort().join("\n");
    case "points":
      return String(item.estimate?.points ?? "");
    case "parentId":
      return item.parentId ?? "";
    case "startDate":
      return item.startDate ?? "";
    case "endDate":
      return item.endDate ?? "";
  }
}

const FIELD_WORDS: Record<FieldName, string> = {
  title: "title",
  description: "description",
  type: "type",
  state: "state",
  assigneeId: "assignee",
  priority: "priority",
  sprintId: "sprint",
  labels: "labels",
  points: "story points",
  parentId: "parent",
  startDate: "start date",
  endDate: "end date",
};

function joinWords(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The item as it was when the draft was made, when the snapshot or a stored version has it. */
function baseOf(draft: Draft, item: WorkItem, facts: ReconcileFacts): WorkItem | undefined {
  if (!draft.baseRevision) return undefined;
  return draft.baseRevision === item.source.revision ? item : facts.versions.get(versionKey(item.id, draft.baseRevision));
}

/**
 * The fields a draft sets that someone changed in the tool since the draft was made. Undefined when
 * that can't be told. Tags never count when the base is known: they merge (labels.ts).
 */
function changedSince(draft: Draft, item: WorkItem, names: readonly FieldName[], facts: ReconcileFacts): FieldName[] | undefined {
  if (!draft.baseRevision || draft.baseRevision === item.source.revision) return [];
  const base = facts.versions.get(versionKey(item.id, draft.baseRevision));
  if (!base) return undefined;
  return names.filter((name) => name !== "labels" && fieldValue(name, base) !== fieldValue(name, item));
}

function judge(draft: Draft, facts: ReconcileFacts): ReconcileUpdate | null {
  const { op } = draft;
  if (isLocalOp(op) || op.kind === "create" || op.kind === "rank") return null;
  const system = systemOfOp(op);
  const tool = system === "app" ? "the tool" : SOURCE_LABELS[system as Source];
  const byHand = `Done in ${tool} by hand: the sync found it already matches this draft.`;
  const update = (state: ReconcileUpdate["state"], note: string): ReconcileUpdate => ({ draftId: draft.id, state, note });

  let itemId: string;
  switch (op.kind) {
    case "update":
    case "move":
    case "delete":
    case "add-attachment":
      itemId = op.itemId;
      break;
    case "add-link":
    case "remove-link":
      itemId = op.relation.from;
      break;
    default:
      return null;
  }
  const item = facts.items.get(itemId);
  // Not synced at all: nothing to compare with. Applying it will say so.
  if (!item) return null;

  if (item.status === "removed") {
    return op.kind === "delete" ? update("applied", `Deleted in ${tool} by hand: the sync found it gone.`) : update("out_of_date", `${itemId} is gone from ${tool}.`);
  }

  switch (op.kind) {
    case "update": {
      const names = Object.keys(op.fields) as FieldName[];
      const base = baseOf(draft, item, facts);
      if (names.length > 0 && names.every((name) => fieldMatches(name, op.fields, item, base))) return update("applied", byHand);
      // Fields already as drafted don't matter; the rest would overwrite someone's change.
      const pending = names.filter((name) => !fieldMatches(name, op.fields, item, base));
      const changed = changedSince(draft, item, pending, facts);
      if (changed && changed.length > 0) {
        return update("out_of_date", `Someone changed the ${joinWords(changed.map((name) => FIELD_WORDS[name]))} in ${tool} since this was drafted.`);
      }
      return null;
    }
    case "move": {
      const placed = facts.placements.find((p) => p.itemId === item.id && p.boardId === op.boardId);
      if (placed && placed.column === op.column) return update("applied", byHand);
      const changed = changedSince(draft, item, ["state"], facts);
      if (changed && changed.length > 0) return update("out_of_date", `Someone moved it in ${tool} since this was drafted: it's ${item.source.state} now.`);
      return null;
    }
    case "delete":
      return null;
    case "add-link":
    case "remove-link": {
      const key = relationKey(op.relation);
      const exists = facts.relations.some((relation) => relationKey(relation) === key);
      if (op.kind === "add-link" ? exists : !exists) return update("applied", byHand);
      const other = op.relation.to;
      const end = facts.items.get(other);
      if (op.kind === "add-link" && end?.status === "removed") return update("out_of_date", `${other} is gone from ${SOURCE_LABELS[end.source.system]}.`);
      return null;
    }
    default:
      return null;
  }
}

/**
 * Which open drafts the latest sync settled, and how. Only drafts that wait for me
 * (open, or failed and worth another try) are looked at.
 */
export function reconcileDrafts(drafts: readonly Draft[], facts: ReconcileFacts): ReconcileUpdate[] {
  const waiting = [...openDrafts(drafts), ...drafts.filter((d) => d.state === "failed")];
  return waiting.flatMap((draft) => judge(draft, facts) ?? []);
}

/** Items whose snapshot reconcile needs to read for these drafts. */
export function reconcileItemIds(drafts: readonly Draft[]): string[] {
  const ids = new Set<string>();
  for (const { op } of drafts) {
    if (op.kind === "update" || op.kind === "move" || op.kind === "delete" || op.kind === "add-attachment") ids.add(op.itemId);
    if (op.kind === "add-link" || op.kind === "remove-link") {
      ids.add(op.relation.from);
      if (op.relation.type !== "link") ids.add(op.relation.to);
    }
  }
  return [...ids];
}
