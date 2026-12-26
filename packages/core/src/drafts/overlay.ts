/**
 * Views with drafts on show the snapshot plus open drafts, in order
 * (PLAN.md section 11). Nothing here changes the snapshot: it returns new
 * objects with each draft's effect on them, marked so views can draw ghosts.
 */
import { connectionOfItem } from "../ids";
import type { Placement } from "../board";
import { DUPLICATE_PAIR_SEPARATOR } from "../duplicates";
import type {
  Draft,
  DraftTarget,
  EdgeType,
  EditableFields,
  Kind,
  Person,
  Relation,
  SprintRef,
  StatusCategory,
  WorkItem,
} from "../schemas";

/** Types whose two ends have no direction. They store sorted ends. */
const UNDIRECTED: ReadonlySet<Relation["type"]> = new Set(["relates"]);

/** A relation in its stored form: undirected types get sorted ends. */
export function normalizeRelation(relation: Relation): Relation {
  if (!UNDIRECTED.has(relation.type) || relation.from <= relation.to) return relation;
  return { ...relation, from: relation.to, to: relation.from };
}

/** Identifies one link. Two relations with the same key are the same link. */
export function relationKey(relation: Relation): string {
  const { from, to, type } = normalizeRelation(relation);
  return `${from}|${type}|${to}`;
}

/** Drafts that count: open ones, oldest first. Ids break ties within one timestamp. */
export function openDrafts(drafts: readonly Draft[]): Draft[] {
  return sortDrafts(drafts.filter((d) => d.state === "open"));
}

/** Creation order: by timestamp, then id, so draft ids must sort in creation order. */
export function sortDrafts<T extends Pick<Draft, "createdAt" | "id">>(drafts: readonly T[]): T[] {
  return [...drafts].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// ---------------------------------------------------------------------------
// The overlay
// ---------------------------------------------------------------------------

export interface OverlayContext {
  /** Names for assigneeId values. An unknown id shows as the id itself. */
  people?: ReadonlyMap<string, Person>;
  /** Names for sprintId values. An unknown id shows as the id itself. */
  sprints?: ReadonlyMap<string, SprintRef>;
  /** The category of a state name. When unknown, a draft's state change leaves the status as it is. */
  statusOfState?: (target: DraftTarget, state: string) => StatusCategory | undefined;
  /** The kind for a new item's type. Falls back to matching the type's name. */
  kindOfType?: (target: DraftTarget) => Kind | undefined;
}

/** How drafts changed an item. */
export interface DraftMark {
  /** Every draft that touched this item, oldest first. */
  draftIds: string[];
  /** The fields those drafts changed. */
  changed: (keyof EditableFields | "column" | "rank")[];
  /** A draft item: it doesn't exist in the tool yet. */
  isNew: boolean;
  /** A draft wants this item deleted. It stays in the result so views can show that. */
  pendingDelete: boolean;
}

export type OverlaidItem = WorkItem & { draft?: DraftMark };
export type OverlaidRelation = Relation & { draft?: { draftId: string; change: "added" | "removed" } };
export type OverlaidPlacement = Placement & { draftId?: string };

export interface OverlayInput {
  items: readonly WorkItem[];
  relations: readonly Relation[];
  placements?: readonly Placement[];
}

export interface OverlayResult {
  items: OverlaidItem[];
  relations: OverlaidRelation[];
  placements: OverlaidPlacement[];
  /** Ranks are opaque, so a rank draft can't compute one. Views place the card next to its neighbor. */
  ranks: { itemId: string; beforeId?: string; afterId?: string; draftId: string }[];
  decisions: { pairId: string; decision: "same" | "different"; draftId: string }[];
  /** Drafts about an item that isn't in the input. They had no effect here. */
  skipped: { draftId: string; itemId: string }[];
}

/** The type names both tools use, for when the context has no better answer. */
function kindFromTypeName(type: string): Kind {
  const name = type.toLowerCase();
  if (name.includes("epic")) return "epic";
  if (name.includes("feature")) return "feature";
  if (name.includes("bug")) return "bug";
  if (name.includes("story") || name.includes("requirement")) return "story";
  return "task";
}

const BLANK_MARK: DraftMark = { draftIds: [], changed: [], isNew: false, pendingDelete: false };

function targetOf(item: WorkItem): DraftTarget {
  const connection = connectionOfItem(item);
  return { system: item.source.system, ...(connection !== undefined ? { connection } : {}), project: item.source.project, type: item.source.type };
}

function applyFields(item: OverlaidItem, fields: EditableFields, context: OverlayContext): OverlaidItem {
  const next: OverlaidItem = { ...item, source: { ...item.source } };
  if (fields.title !== undefined) next.title = fields.title;
  if (fields.description !== undefined) next.description = fields.description;
  if (fields.priority !== undefined) next.priority = fields.priority;
  if (fields.labels !== undefined) next.labels = [...fields.labels];
  // The type first: a state drafted with it is one of the new type's.
  if (fields.type !== undefined && fields.type !== item.source.type) {
    next.source.type = fields.type;
    next.kind = context.kindOfType?.(targetOf(next)) ?? kindFromTypeName(fields.type);
  }
  if (fields.state !== undefined) {
    next.source.state = fields.state;
    const status = context.statusOfState?.(targetOf(next), fields.state);
    if (status) next.status = status;
  }
  if (fields.assigneeId === null) delete next.assignee;
  else if (fields.assigneeId !== undefined) {
    next.assignee = context.people?.get(fields.assigneeId) ?? { id: fields.assigneeId, name: fields.assigneeId };
  }
  if (fields.sprintId === null) delete next.sprint;
  else if (fields.sprintId !== undefined) {
    next.sprint = context.sprints?.get(fields.sprintId) ?? { id: fields.sprintId, name: fields.sprintId };
  }
  if (fields.parentId === null) delete next.parentId;
  else if (fields.parentId !== undefined) next.parentId = fields.parentId;
  if (fields.startDate === null) delete next.startDate;
  else if (fields.startDate !== undefined) next.startDate = fields.startDate;
  if (fields.endDate === null) delete next.endDate;
  else if (fields.endDate !== undefined) next.endDate = fields.endDate;
  if (fields.points !== undefined) {
    const { points: _points, ...rest } = next.estimate ?? {};
    next.estimate = fields.points === null ? rest : { ...rest, points: fields.points };
  }
  return next;
}

function draftItem(draft: Draft, context: OverlayContext): OverlaidItem {
  if (draft.op.kind !== "create") throw new Error(`Draft ${draft.id} isn't a create draft.`);
  const { tempId, target, fields } = draft.op;
  const blank: OverlaidItem = {
    id: tempId,
    kind: context.kindOfType?.(target) ?? kindFromTypeName(target.type),
    title: fields.title,
    status: "todo",
    labels: [],
    createdAt: draft.createdAt,
    updatedAt: draft.createdAt,
    source: {
      system: target.system,
      ...(target.connection !== undefined ? { connection: target.connection } : {}),
      project: target.project,
      externalId: tempId,
      url: "",
      type: target.type,
      state: fields.state ?? "",
      revision: "",
    },
  };
  return applyFields(blank, fields, context);
}

/** Applies open drafts to a snapshot, oldest first. Other drafts are ignored. */
export function overlayDrafts(input: OverlayInput, drafts: readonly Draft[], context: OverlayContext = {}): OverlayResult {
  const items = new Map<string, OverlaidItem>(input.items.map((item) => [item.id, item]));
  const relations = new Map<string, OverlaidRelation>(input.relations.map((r) => [relationKey(r), r]));
  const placements: OverlaidPlacement[] = [...(input.placements ?? [])];
  const result: Pick<OverlayResult, "ranks" | "decisions" | "skipped"> = { ranks: [], decisions: [], skipped: [] };

  /** Runs a change on an item and records which draft did what. */
  const touch = (
    draft: Draft,
    itemId: string,
    changed: DraftMark["changed"],
    change: (item: OverlaidItem) => OverlaidItem = (item) => item,
  ) => {
    const item = items.get(itemId);
    if (!item) {
      result.skipped.push({ draftId: draft.id, itemId });
      return;
    }
    const next = change(item);
    const mark = next.draft ?? BLANK_MARK;
    items.set(itemId, {
      ...next,
      draft: {
        ...mark,
        draftIds: [...mark.draftIds, draft.id],
        changed: [...new Set([...mark.changed, ...changed])],
      },
    });
  };

  const addLink = (draft: Draft, relation: Relation) => {
    const stored = normalizeRelation(relation);
    const key = relationKey(stored);
    const existing = relations.get(key);
    // Adding back a link an earlier draft removed just cancels that removal.
    if (existing?.draft?.change === "removed") {
      const { draft: _removed, ...restored } = existing;
      relations.set(key, restored);
    } else if (!existing) {
      relations.set(key, { ...stored, draft: { draftId: draft.id, change: "added" } });
    }
  };

  const removeLink = (draft: Draft, relation: Relation) => {
    const key = relationKey(relation);
    const existing = relations.get(key);
    if (!existing) return;
    // Removing a link an earlier draft added leaves nothing to show.
    if (existing.draft?.change === "added") relations.delete(key);
    else relations.set(key, { ...existing, draft: { draftId: draft.id, change: "removed" } });
  };

  for (const draft of openDrafts(drafts)) {
    const { op } = draft;
    switch (op.kind) {
      case "update":
        touch(draft, op.itemId, Object.keys(op.fields) as (keyof EditableFields)[], (item) =>
          applyFields(item, op.fields, context),
        );
        break;
      case "move": {
        const moved: OverlaidPlacement = {
          itemId: op.itemId,
          boardId: op.boardId,
          column: op.column,
          draftId: draft.id,
        };
        const index = placements.findIndex((p) => p.itemId === op.itemId && p.boardId === op.boardId);
        const current = placements[index];
        if (current) placements[index] = { ...current, ...moved };
        else placements.push(moved);
        touch(draft, op.itemId, ["column"]);
        break;
      }
      case "rank":
        result.ranks.push({
          itemId: op.itemId,
          ...(op.beforeId !== undefined ? { beforeId: op.beforeId } : {}),
          ...(op.afterId !== undefined ? { afterId: op.afterId } : {}),
          draftId: draft.id,
        });
        touch(draft, op.itemId, ["rank"]);
        break;
      case "create":
        items.set(op.tempId, {
          ...draftItem(draft, context),
          draft: {
            draftIds: [draft.id],
            changed: Object.keys(op.fields) as (keyof EditableFields)[],
            isNew: true,
            pendingDelete: false,
          },
        });
        break;
      case "delete":
        touch(draft, op.itemId, [], (item) => ({ ...item, draft: { ...(item.draft ?? BLANK_MARK), pendingDelete: true } }));
        break;
      case "add-link":
      case "local-link":
        addLink(draft, op.relation);
        break;
      case "remove-link":
        removeLink(draft, op.relation);
        break;
      case "duplicate-decision":
        result.decisions.push({ pairId: op.pairId, decision: op.decision, draftId: draft.id });
        break;
    }
  }

  return { items: [...items.values()], relations: [...relations.values()], placements, ...result };
}

// ---------------------------------------------------------------------------
// What the database needs to know about drafts
// ---------------------------------------------------------------------------

const isItemId = (id: string) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(id);

/** Items that open drafts refer to. A query has to load these even if they don't match yet. */
export function draftedItemIds(drafts: readonly Draft[]): Set<string> {
  const ids = new Set<string>();
  for (const { op } of openDrafts(drafts)) {
    switch (op.kind) {
      case "update":
      case "move":
      case "rank":
      case "delete":
        ids.add(op.itemId);
        break;
      case "add-link":
      case "remove-link":
      case "local-link":
        for (const id of [op.relation.from, op.relation.to]) if (isItemId(id)) ids.add(id);
        break;
      case "create":
      case "duplicate-decision":
        break;
    }
  }
  return ids;
}

interface DraftEdge {
  a: string;
  b: string;
  type: EdgeType;
}

/** How open drafts change the links a traversal can follow. */
export interface DraftEdgeChanges {
  added: DraftEdge[];
  removed: DraftEdge[];
  /** Items whose stored parent doesn't count any more, because a draft changed or cleared it. */
  reparented: string[];
}

/** The links drafts add and remove, for following them in a neighborhood traversal. */
export function draftEdgeChanges(drafts: readonly Draft[]): DraftEdgeChanges {
  const added = new Map<string, DraftEdge>();
  const removed = new Map<string, DraftEdge>();
  const reparented = new Set<string>();
  const parents = new Map<string, string>();
  const key = (edge: DraftEdge) => `${edge.a}|${edge.type}|${edge.b}`;

  const add = (edge: DraftEdge) => {
    if (!removed.delete(key(edge))) added.set(key(edge), edge);
  };
  const remove = (edge: DraftEdge) => {
    if (!added.delete(key(edge))) removed.set(key(edge), edge);
  };

  for (const { op } of openDrafts(drafts)) {
    switch (op.kind) {
      case "update":
        if (op.fields.parentId !== undefined) {
          reparented.add(op.itemId);
          parents.delete(op.itemId);
          if (op.fields.parentId !== null) parents.set(op.itemId, op.fields.parentId);
        }
        break;
      case "create":
        if (op.fields.parentId) parents.set(op.tempId, op.fields.parentId);
        break;
      case "add-link":
      case "local-link":
      case "remove-link": {
        const { from, to, type } = normalizeRelation(op.relation);
        if (type === "link") break;
        (op.kind === "remove-link" ? remove : add)({ a: from, b: to, type });
        break;
      }
      case "duplicate-decision": {
        const [a, b] = op.pairId.split(DUPLICATE_PAIR_SEPARATOR);
        if (op.decision === "different" && a && b) remove({ a, b, type: "possible-duplicate" });
        break;
      }
      case "move":
      case "rank":
      case "delete":
        break;
    }
  }

  const parentEdges = [...parents].map(([child, parent]): DraftEdge => ({ a: parent, b: child, type: "parent" }));
  return { added: [...added.values(), ...parentEdges], removed: [...removed.values()], reparented: [...reparented] };
}
