/**
 * The shapes of applying drafts (PLAN.md section 10), and the decisions about it
 * that need no I/O: which item an op is about, which tool it goes to, what a new
 * item's temporary id becomes, and how a draft compares with what the tool has now.
 */
import { z } from "zod";
import { dayText, END_DATE_LABELS, START_DATE_LABEL } from "../dates";
import { displayIdOf, PRIORITY_LABELS, SOURCE_LABELS } from "../board";
import { DUPLICATE_PAIR_SEPARATOR } from "../duplicates";
import { acrossConnections, connectionOfId, idNow, type IdConnection } from "../ids";
import {
  draftOpInputSchema,
  draftSchema,
  type DraftOp,
  type DraftOpInput,
  type EditableFields,
  type Source,
  sourceSchema,
  systemOfItemId,
  type WorkItem,
  workItemSchema,
} from "../schemas";
import type { WorkflowState } from "../sync";
import { draftItemProblem } from "./draft-item";
import { fieldChangeSchema } from "../views";

// ---------------------------------------------------------------------------
// Requests and results
// ---------------------------------------------------------------------------

/** POST /api/edits: one change from the UI, drafted and applied in the same request. */
export const editRequestSchema = z.strictObject({
  /** A create's tempId is the api's to give (newItemId). */
  op: draftOpInputSchema,
  /** Why. Optional for a direct edit: the change speaks for itself. */
  reason: z.string().max(2_000).optional(),
  /** The item's revision when the form was opened, so a change made since then shows as a conflict. */
  baseRevision: z.string().min(1).optional(),
});
export type EditRequest = z.infer<typeof editRequestSchema>;

/** POST /api/drafts/apply. */
export const applyRequestSchema = z.strictObject({
  draftIds: z.array(z.string().min(1)).min(1).max(200),
  /** Drafts whose conflict I've seen and want to apply over anyway. Their base revision is refreshed first. */
  applyAnyway: z.array(z.string().min(1)).optional(),
});
export type ApplyRequest = z.infer<typeof applyRequestSchema>;

/** One row of the conflict dialog: what the tool has now next to what the draft wants. */
const conflictRowSchema = z.object({ label: z.string(), current: z.string(), draft: z.string() });
export type ConflictRow = z.infer<typeof conflictRowSchema>;

/**
 * What every result says about its change, for the toast that reports it: the change in
 * words, the way the activity says it, and the tool it went to ("app" for a link stored here).
 */
const aboutTheChange = {
  summary: z.string().optional(),
  system: z.enum([...sourceSchema.options, "app"]).optional(),
  /** The work item the toast opens in the details (itemToFocus). Left out when there's none to open. */
  focusId: z.string().optional(),
};

const applyResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("applied"),
    draftId: z.string(),
    /** The item the change landed on. For a create, the new item's id. */
    itemId: z.string().optional(),
    changeId: z.string(),
    /** Set when part of it didn't work, such as a new item whose status couldn't be set. */
    note: z.string().optional(),
    ...aboutTheChange,
  }),
  z.object({
    status: z.literal("conflict"),
    draftId: z.string(),
    /** The item as the tool has it now. */
    current: workItemSchema,
    draft: draftSchema,
    rows: z.array(conflictRowSchema),
    /** What changed in the tool since the draft was made, when the stored versions can tell. */
    changes: z.array(fieldChangeSchema),
    ...aboutTheChange,
  }),
  z.object({ status: z.literal("failed"), draftId: z.string(), error: z.string(), ...aboutTheChange }),
  z.object({ status: z.literal("skipped"), draftId: z.string(), reason: z.string(), ...aboutTheChange }),
]);
export type ApplyResult = z.infer<typeof applyResultSchema>;

export const applyResponseSchema = z.object({ results: z.array(applyResultSchema) });

/**
 * POST /api/duplicates/:pairId/decision: what was applied here (the decision, and a link this
 * app keeps when the tools can't hold it), and for a pair in one tool the tool's own link,
 * drafted for me to apply.
 */
export const duplicateDecisionResponseSchema = z.object({
  results: z.array(applyResultSchema),
  drafted: z.object({ draftId: z.string(), ...aboutTheChange }).optional(),
});
export type DuplicateDecisionResponse = z.infer<typeof duplicateDecisionResponseSchema>;

/** POST /api/edits answers with the one result. */
export const editResponseSchema = z.object({ result: applyResultSchema });

/** POST /api/changes/:id/revert: the draft that would undo the change, for me to apply. */
export const revertResponseSchema = z.object({ draft: draftSchema, summary: z.string() });
export type RevertResponse = z.infer<typeof revertResponseSchema>;

// ---------------------------------------------------------------------------
// What an op is about
// ---------------------------------------------------------------------------

/** Ops that only change this app's own tables, never a tool. */
export function isLocalOp(op: DraftOp): boolean {
  return op.kind === "local-link" || op.kind === "duplicate-decision" || ((op.kind === "remove-link" || op.kind === "add-link") && op.relation.source.system === "app");
}

/**
 * The existing item an op changes in a tool: the one that's read for the conflict
 * check and written to. A link lives on its `from` end. Null for a create and for
 * local ops.
 */
export function targetItemId(op: DraftOp): string | null {
  switch (op.kind) {
    case "update":
    case "move":
    case "rank":
    case "delete":
    case "add-comment":
    case "add-attachment":
      return op.itemId;
    case "add-link":
    case "remove-link":
      return op.relation.source.system === "app" ? null : op.relation.from;
    case "create":
    case "local-link":
    case "duplicate-decision":
      return null;
  }
}

/**
 * The work item to open from a result's toast: the one the change is about (a link is
 * about its `from` end), or for a create, the new item once it's there. Undefined when an
 * applied change deleted the item, or the change names no item (a duplicate decision):
 * then the toast opens the change's entry on the activity page instead.
 */
export function itemToFocus(op: DraftOp, result: { status: ApplyResult["status"]; itemId?: string | undefined }): string | undefined {
  switch (op.kind) {
    case "create":
      return result.status === "applied" ? result.itemId : undefined;
    case "delete":
      return result.status === "applied" ? undefined : op.itemId;
    case "update":
    case "move":
    case "rank":
    case "add-comment":
    case "add-attachment":
      return op.itemId;
    case "add-link":
    case "remove-link":
    case "local-link":
      return op.relation.from;
    case "duplicate-decision":
      return undefined;
  }
}

/** The tool an op writes to, or "app" for this app's own tables. */
export function systemOfOp(op: DraftOpInput): Source | "app" {
  if (op.kind === "create") return op.target.system;
  const itemId = targetItemId(op);
  return itemId ? (systemOfItemId(itemId) ?? "app") : "app";
}

/** Every item id an op names, apart from URLs. */
function idsIn(op: DraftOp): string[] {
  switch (op.kind) {
    case "update":
      return [op.itemId, ...(op.fields.parentId ? [op.fields.parentId] : [])];
    case "move":
    case "delete":
    case "add-comment":
    case "add-attachment":
      return [op.itemId];
    case "rank":
      return [op.itemId, ...(op.beforeId ? [op.beforeId] : []), ...(op.afterId ? [op.afterId] : [])];
    case "create":
      return op.fields.parentId ? [op.fields.parentId] : [];
    case "add-link":
    case "remove-link":
    case "local-link":
      return [op.relation.from, op.relation.to];
    case "duplicate-decision":
      return [];
  }
}

/**
 * The item a draft is about, the one to name it by and link to: a link's `from` end, a
 * duplicate pair's first item. Null for a create, whose item doesn't exist until it's applied.
 */
export function draftSubject(op: DraftOp): string | null {
  switch (op.kind) {
    case "update":
    case "move":
    case "rank":
    case "delete":
    case "add-comment":
    case "add-attachment":
      return op.itemId;
    case "add-link":
    case "remove-link":
    case "local-link":
      return op.relation.from;
    case "duplicate-decision":
      return op.pairId.split(DUPLICATE_PAIR_SEPARATOR)[0] ?? null;
    case "create":
      return null;
  }
}

/** Every item an op names, for looking up their ids and titles to describe it. */
export function namedItemIds(op: DraftOp): string[] {
  return op.kind === "duplicate-decision" ? op.pairId.split(DUPLICATE_PAIR_SEPARATOR) : idsIn(op);
}

/** Whether an op mentions a new item's temporary id, so it has to wait until that item exists. */
export function mentionsTempId(op: DraftOp, tempId: string): boolean {
  return idsIn(op).includes(tempId);
}

/** An op with every id in it passed through `swap`: its item, a parent, a sprint, a board, the items a rank or a link names, and both of a pair. */
export function withIds<T extends DraftOp | DraftOpInput>(op: T, swap: (id: string) => string): T;
export function withIds(op: DraftOp | DraftOpInput, swap: (id: string) => string): DraftOp | DraftOpInput {
  const fieldsOf = <F extends { parentId?: string | null | undefined; sprintId?: string | null | undefined }>(fields: F): F => ({
    ...fields,
    ...(fields.parentId ? { parentId: swap(fields.parentId) } : {}),
    ...(fields.sprintId ? { sprintId: swap(fields.sprintId) } : {}),
  });
  switch (op.kind) {
    case "update":
      return { ...op, itemId: swap(op.itemId), fields: fieldsOf(op.fields) };
    case "move":
      return { ...op, itemId: swap(op.itemId), boardId: swap(op.boardId) };
    case "delete":
    case "add-comment":
    case "add-attachment":
      return { ...op, itemId: swap(op.itemId) };
    case "rank":
      return {
        ...op,
        itemId: swap(op.itemId),
        ...(op.beforeId ? { beforeId: swap(op.beforeId) } : {}),
        ...(op.afterId ? { afterId: swap(op.afterId) } : {}),
      };
    case "create":
      return { ...op, fields: fieldsOf(op.fields) };
    case "add-link":
    case "remove-link":
    case "local-link":
      return { ...op, relation: { ...op.relation, from: swap(op.relation.from), to: swap(op.relation.to) } };
    case "duplicate-decision":
      return { ...op, pairId: op.pairId.split(DUPLICATE_PAIR_SEPARATOR).map(swap).join(DUPLICATE_PAIR_SEPARATOR) };
  }
}

/**
 * Once a new item exists, every later draft in its batch that named its temporary id
 * names the real one instead (PLAN.md section 10, step 4).
 */
export function replaceTempId(op: DraftOp, tempId: string, itemId: string): DraftOp {
  return withIds(op, (id) => (id === tempId ? itemId : id));
}

/**
 * An op with its ids as they're written now (ids.ts's idNow): a draft that names an item the
 * short way, as an agent that read it in an old conversation may, means the same item.
 */
export function opWithIdsNow<T extends DraftOp | DraftOpInput>(op: T, connections: readonly IdConnection[] = []): T {
  return withIds(op, (id) => idNow(id, connections));
}

/** An id that hasn't been created yet: neither tool's prefix. */
export const isTempId = (id: string) => systemOfItemId(id) === undefined && !/^[a-z][a-z0-9+.-]*:\/\//i.test(id);

/**
 * Why an op can't be sent as it is, before anything reaches a tool. Covers what the
 * schema can't: links and parents within one tool, ranks within one tool, and draft
 * items, which no other draft can name (draftItemProblem).
 */
export function opProblem(op: DraftOp): string | null {
  const parentId = op.kind === "update" || op.kind === "create" ? op.fields.parentId : undefined;
  if (parentId && isTempId(parentId)) return draftItemProblem(parentId, "parent");
  if (op.kind === "add-attachment" && isTempId(op.itemId)) {
    return `${op.itemId} is a draft item, so its files go in the draft that makes it, and are attached when it's created. Add them in its details.`;
  }
  const named = idsIn(op).find(isTempId);
  if (named) return draftItemProblem(named);
  const own = targetItemId(op);
  const system = op.kind === "create" ? op.target.system : own ? systemOfItemId(own) : undefined;
  if (system && parentId && systemOfItemId(parentId) !== system) {
    return `A parent has to be in the same tool. Link the items instead: ${SOURCE_LABELS[system]} can't hold a parent from another tool.`;
  }
  // Two connections of a tool are two sites: for a new item, the one its target names.
  const ownConnection = op.kind === "create" ? op.target.connection : own ? connectionOfId(own) : undefined;
  const parentConnection = parentId ? connectionOfId(parentId) : undefined;
  if (system && ownConnection !== undefined && parentConnection !== undefined && ownConnection !== parentConnection) {
    return `A parent has to be in the item's own connection of ${SOURCE_LABELS[system]}, and ${displayIdOf(parentId ?? "")} is in another one. Link the two in this app instead.`;
  }
  if (op.kind === "rank") {
    for (const other of [op.beforeId, op.afterId]) {
      if (other && systemOfItemId(other) !== systemOfItemId(op.itemId)) {
        return "Cards can only be ordered against cards from the same tool. Each tool keeps its own order.";
      }
      if (other && acrossConnections(other, op.itemId)) {
        return `Cards can only be ordered against cards of the same connection. Each connection of ${SOURCE_LABELS[systemOfItemId(op.itemId)!]} keeps its own order.`;
      }
    }
  }
  if ((op.kind === "add-link" || op.kind === "remove-link") && op.relation.source.system !== "app" && op.relation.type !== "link") {
    const from = systemOfItemId(op.relation.from);
    const to = systemOfItemId(op.relation.to);
    if (from && to && from !== to) {
      return `${SOURCE_LABELS[from]} and ${SOURCE_LABELS[to]} can't link to each other's items. Link them in this app, or add a web link to the other item.`;
    }
    if (from && acrossConnections(op.relation.from, op.relation.to)) {
      return `Two connections of ${SOURCE_LABELS[from]} can't link to each other's items. Link them in this app, or add a web link to the other item.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Closing and the conflict dialog
// ---------------------------------------------------------------------------

/** States that close an item, done first, then removed. The default action offers these before Delete. */
export function closeStates(states: readonly WorkflowState[]): WorkflowState[] {
  return [...states.filter((s) => s.category === "done"), ...states.filter((s) => s.category === "removed")];
}

export interface ConflictContext {
  personName?: (id: string) => string | undefined;
  sprintName?: (id: string) => string | undefined;
}

const NONE = "None";
const show = (value: string | number | undefined | null) => (value === undefined || value === null || value === "" ? NONE : String(value));

function fieldRows(fields: EditableFields, item: WorkItem, context: ConflictContext): ConflictRow[] {
  const rows: ConflictRow[] = [];
  const name = (id: string | null | undefined, lookup?: (id: string) => string | undefined) => (id ? (lookup?.(id) ?? id) : NONE);
  if (fields.title !== undefined) rows.push({ label: "Title", current: item.title, draft: fields.title });
  if (fields.description !== undefined) rows.push({ label: "Description", current: show(item.description), draft: show(fields.description) });
  if (fields.type !== undefined) rows.push({ label: "Type", current: item.source.type, draft: fields.type });
  if (fields.state !== undefined) rows.push({ label: "State", current: item.source.state, draft: fields.state });
  if (fields.assigneeId !== undefined) {
    rows.push({ label: "Assignee", current: item.assignee?.name ?? NONE, draft: name(fields.assigneeId, context.personName) });
  }
  if (fields.priority !== undefined) {
    rows.push({ label: "Priority", current: item.priority ? PRIORITY_LABELS[item.priority] : NONE, draft: PRIORITY_LABELS[fields.priority] });
  }
  if (fields.sprintId !== undefined) rows.push({ label: "Sprint", current: item.sprint?.name ?? NONE, draft: name(fields.sprintId, context.sprintName) });
  if (fields.labels !== undefined) rows.push({ label: "Labels", current: item.labels.join(", ") || NONE, draft: fields.labels.join(", ") || NONE });
  if (fields.points !== undefined) rows.push({ label: "Points", current: show(item.estimate?.points), draft: show(fields.points) });
  if (fields.parentId !== undefined) rows.push({ label: "Parent", current: show(item.parentId), draft: show(fields.parentId) });
  const day = (value: string | null | undefined) => (value ? dayText(value) : NONE);
  if (fields.startDate !== undefined) rows.push({ label: START_DATE_LABEL, current: day(item.startDate), draft: day(fields.startDate) });
  if (fields.endDate !== undefined) rows.push({ label: END_DATE_LABELS[item.source.system], current: day(item.endDate), draft: day(fields.endDate) });
  return rows;
}

/** The conflict dialog's rows: each value the draft sets, next to what the tool has now. */
export function conflictRows(op: DraftOp, current: WorkItem, context: ConflictContext = {}): ConflictRow[] {
  switch (op.kind) {
    case "update":
      return fieldRows(op.fields, current, context);
    case "move":
      return [{ label: "Column", current: current.source.state, draft: op.column }];
    case "delete":
      return [{ label: "Item", current: current.title, draft: "Deleted" }];
    case "rank":
    case "add-link":
    case "remove-link":
      return [{ label: "Last changed", current: current.updatedAt, draft: "Before that" }];
    // A comment or a file doesn't depend on what the item looks like, so it never conflicts.
    case "create":
    case "local-link":
    case "duplicate-decision":
    case "add-comment":
    case "add-attachment":
      return [];
  }
}

