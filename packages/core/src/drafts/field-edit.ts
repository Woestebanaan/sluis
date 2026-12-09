/**
 * Editing an item's fields in its details, draft first (PLAN.md, M14). Nothing reaches the
 * tool: every value goes into a draft that waits, and the details apply them.
 *
 * - A field that a waiting draft sets changes in that draft, whoever drafted it: the newest
 *   one that sets it. Older drafts that set it too lose it, since the newest value is the one
 *   the item ends up with anyway.
 * - Any other field goes into my draft for the item (the newest update of mine that waits),
 *   or into a new one when there's none, so my edits to one item are one draft.
 * - A field set back to what the tool has leaves every draft that sets it, and so does a field
 *   I keep. A draft with nothing left to change is discarded.
 * - A new type and the state sent with it go into the same draft, since the state has to be one
 *   of the new type's: applied apart, either could fail.
 */
import { z } from "zod";
import { editableFieldsSchema, type DraftOp, type EditableFields, type WorkItem } from "../schemas";
import { sortDrafts } from "./overlay";
import { draftEntrySchema } from "./panel";

// The type before the state: a state sent with a new type follows it into its draft.
export const FIELD_NAMES = ["title", "description", "type", "state", "assigneeId", "priority", "sprintId", "labels", "points", "parentId", "startDate", "endDate"] as const satisfies readonly (keyof EditableFields)[];
export type FieldName = (typeof FIELD_NAMES)[number];

/** POST /api/items/:id/draft. */
export const fieldEditRequestSchema = z
  .strictObject({
    /** The values the item should have once the drafts are applied. */
    fields: editableFieldsSchema.optional(),
    /** Fields to take out of every draft that waits, so the item keeps what the tool has. */
    keep: z.array(z.enum(FIELD_NAMES)).max(FIELD_NAMES.length).optional(),
    /** The revision the details showed, for a new draft. Default: what the item is now. */
    baseRevision: z.string().min(1).optional(),
    /** Why, for my draft when this changes or makes it. */
    reason: z.string().max(2_000).optional(),
  })
  .refine((body) => Object.keys(body.fields ?? {}).length > 0 || (body.keep?.length ?? 0) > 0, { error: "Send a field to change or a field to keep." });
export type FieldEditRequest = z.infer<typeof fieldEditRequestSchema>;

/** Its answer: the drafts it made or changed, and the ones it discarded. */
export const fieldEditResponseSchema = z.object({ drafts: z.array(draftEntrySchema), discarded: z.array(z.string()) });
export type FieldEditResponse = z.infer<typeof fieldEditResponseSchema>;

/** What the tool has for a field, in the form a draft sets it. */
export function toolValue(item: WorkItem, field: FieldName): unknown {
  switch (field) {
    case "title":
      return item.title;
    case "description":
      return item.description ?? "";
    case "type":
      return item.source.type;
    case "state":
      return item.source.state;
    case "assigneeId":
      return item.assignee?.id ?? null;
    case "priority":
      return item.priority ?? null;
    case "sprintId":
      return item.sprint?.id ?? null;
    case "labels":
      return item.labels;
    case "points":
      return item.estimate?.points ?? null;
    case "parentId":
      return item.parentId ?? null;
    case "startDate":
      return item.startDate ?? null;
    case "endDate":
      return item.endDate ?? null;
  }
}

/** Whether two values of a field are the same: labels by their list, the rest as they are. */
export function sameFieldValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, index) => value === b[index]);
  return (a ?? null) === (b ?? null);
}

export interface FieldEditPlan {
  /** Drafts whose fields change, with all the fields each sets afterwards. Oldest first. */
  updates: { draftId: string; fields: EditableFields }[];
  /** Drafts with nothing left to change. */
  discards: string[];
  /** Fields for a new draft of mine, when no draft of mine waits for this item. */
  create?: EditableFields;
  /** My draft for the item, when there is one: the reason goes there. */
  mineId?: string;
}

type FieldMap = Record<string, unknown>;

/** What these rules need of a draft: a stored one, or a row of an item's details that carries its op. */
export interface FieldDraft {
  id: string;
  createdAt: string;
  state: string;
  author: string;
  op: DraftOp;
}

/** The update drafts of this item that wait, oldest first. Other drafts are left out. */
const updatesOf = <T extends FieldDraft>(item: WorkItem, waiting: readonly T[]): T[] =>
  sortDrafts(waiting.filter((draft) => (draft.state === "open" || draft.state === "failed") && draft.op.kind === "update" && draft.op.itemId === item.id));

export function planFieldEdit(item: WorkItem, waiting: readonly FieldDraft[], edit: Pick<FieldEditRequest, "fields" | "keep">): FieldEditPlan {
  const drafts = updatesOf(item, waiting);
  const fieldsOf = new Map<string, FieldMap>(drafts.map((draft) => [draft.id, { ...(draft.op.kind === "update" ? draft.op.fields : {}) }]));
  const touched = new Set<string>();
  const mine = drafts.findLast((draft) => draft.author === "me");
  let create: FieldMap | undefined;

  const setters = (field: FieldName) => drafts.filter((draft) => field in fieldsOf.get(draft.id)!);
  const drop = (draftId: string, field: FieldName) => {
    delete fieldsOf.get(draftId)![field];
    touched.add(draftId);
  };

  for (const field of edit.keep ?? []) for (const draft of setters(field)) drop(draft.id, field);

  // Where this edit's new type went: its state goes there too. Null for a new draft of mine.
  let typeWent: FieldDraft | null | undefined;
  for (const field of FIELD_NAMES) {
    if (!edit.fields || !(field in edit.fields)) continue;
    const value = edit.fields[field];
    if (value === undefined) continue;
    const setBy = setters(field);
    if (sameFieldValue(value, toolValue(item, field))) {
      for (const draft of setBy) drop(draft.id, field);
      continue;
    }
    const target = field === "state" && typeWent !== undefined ? typeWent : (setBy.at(-1) ?? mine ?? null);
    for (const draft of setBy) if (draft !== target) drop(draft.id, field);
    if (field === "type") typeWent = target;
    if (target) {
      fieldsOf.get(target.id)![field] = value;
      touched.add(target.id);
    } else {
      (create ??= {})[field] = value;
    }
  }

  const changed = drafts.filter((draft) => touched.has(draft.id));
  const left = (draftId: string) => Object.keys(fieldsOf.get(draftId)!).length > 0;
  return {
    updates: changed.filter((draft) => left(draft.id)).map((draft) => ({ draftId: draft.id, fields: fieldsOf.get(draft.id) as EditableFields })),
    discards: changed.filter((draft) => !left(draft.id)).map((draft) => draft.id),
    ...(create ? { create: create as EditableFields } : {}),
    ...(mine ? { mineId: mine.id } : {}),
  };
}

/** For each field a waiting draft sets, the draft whose value the item ends up with: the newest. */
export function draftedFields<T extends FieldDraft>(item: WorkItem, waiting: readonly T[]): Map<FieldName, T> {
  const result = new Map<FieldName, T>();
  for (const draft of updatesOf(item, waiting)) {
    if (draft.op.kind !== "update") continue;
    for (const field of FIELD_NAMES) if (field in draft.op.fields) result.set(field, draft);
  }
  return result;
}
