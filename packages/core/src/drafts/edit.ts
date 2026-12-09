/**
 * A change to a draft that waits, the way the agent asks for one (POST /internal/drafts/:id/edit,
 * the edit_draft tool): fields to set or take out, the type, the reason. A new item's type is its
 * draft's target; an item in a tool gets it as a field, like the state that goes with it. It edits the
 * draft instead of drafting another change beside it, which is also the only way to change a
 * draft item: no other draft can name one (draftItemProblem). Like any draft, the edited one
 * changes nothing until I apply it.
 */
import { z } from "zod";
import { editableFieldsSchema, type DraftOp, type EditableFields, type NewItemFields, type WorkItem } from "../schemas";
import { FIELD_NAMES, sameFieldValue, toolValue, type FieldName } from "./field-edit";

export const draftEditSchema = z
  .strictObject({
    fields: editableFieldsSchema.optional(),
    remove: z.array(z.enum(FIELD_NAMES)).optional(),
    type: z.string().min(1).optional(),
    reason: z.string().max(2_000).optional(),
  })
  .refine((edit) => Object.keys(edit.fields ?? {}).length > 0 || (edit.remove?.length ?? 0) > 0 || edit.type !== undefined || edit.reason !== undefined, {
    error: "Say what to change: fields to set, fields to remove, the type or the reason.",
  });
export type DraftEdit = z.infer<typeof draftEditSchema>;

/** The draft's op with the edit in it, or what's wrong with the edit. Checking the result against the tools is checkDrafts'. */
export function editedOp(op: DraftOp, edit: DraftEdit): { op: DraftOp } | { problem: string } {
  if (op.kind !== "update" && op.kind !== "create") {
    if (Object.keys(edit.fields ?? {}).length === 0 && !edit.remove?.length && edit.type === undefined) return { op };
    return { problem: "Only a draft that changes an item's fields, or one that makes a new item, can be edited. Draft the change you want instead; the person can discard this one in the app." };
  }
  // The type comes on its own or among the fields; for a new item it's where the draft makes it.
  const { type: fieldType, ...given } = edit.fields ?? {};
  const type = edit.type ?? fieldType;

  const fields: Record<string, unknown> = { ...op.fields };
  if (type !== undefined && op.kind === "update") fields.type = type;
  for (const [key, value] of Object.entries(given)) {
    // A new item starts empty, so clearing a field means leaving it out.
    const empty = value === null || value === "" || (Array.isArray(value) && value.length === 0);
    if (op.kind === "create" && empty) delete fields[key];
    else fields[key] = value;
  }
  // A field the edit sets stays set, also when `remove` names it: a model that fills in every
  // field of the tool lists them all there (docs/notes/agent-evals.md, 2026-12-05).
  const set = new Set(Object.entries(given).flatMap(([key, value]) => (value === null || value === undefined ? [] : [key])));
  for (const key of edit.remove ?? []) if (!set.has(key)) delete fields[key];

  if (op.kind === "create") {
    if (typeof fields.title !== "string" || !fields.title.trim()) return { problem: "A new item needs a title. Give it one instead of taking it out." };
    return { op: { ...op, ...(type ? { target: { ...op.target, type } } : {}), fields: fields as NewItemFields } };
  }
  if (Object.keys(fields).length === 0) return { problem: "That leaves the draft changing nothing. Ask the person to discard it in the app instead." };
  return { op: { ...op, fields: fields as EditableFields } };
}

const words = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Whether a description is the shortened copy of another that get_work_item gives the agent
 * (cut off and ended with "…", AGENT_DESCRIPTION_LIMIT). Drafting it would cut the real one short.
 */
export function isTrimmedCopy(text: string, original: string | undefined): boolean {
  const body = text.trimEnd();
  if (!body.endsWith("…") || !original) return false;
  const start = words(body.slice(0, -1));
  const whole = words(original);
  return start.length > 0 && whole !== words(body) && whole.length > start.length && whole.startsWith(start);
}

/**
 * The fields of the agent's change that change something. The model tends to fill in every field
 * a tool takes, with what the item already has: those are left out, rather than read as "set it
 * back", so filling them in can't undo a drafted change (taking a field out is `remove`'s). So is
 * a description that's the trimmed copy it was given. `current` is what each field is now: the
 * item as its tool has it, or for a new item, its draft's fields.
 */
export function agentChangingFields(fields: EditableFields, current: WorkItem | EditableFields): EditableFields {
  const kept: Record<string, unknown> = {};
  const isItem = "source" in current;
  for (const [key, value] of Object.entries(fields)) {
    const field = key as FieldName;
    const now = isItem ? toolValue(current, field) : (current as Record<string, unknown>)[field];
    if (field === "description" && typeof value === "string" && isTrimmedCopy(value, typeof now === "string" ? now : undefined)) continue;
    const same =
      field === "title" || field === "description"
        ? typeof value === "string" && typeof now === "string" && words(value) === words(now)
        : field === "labels"
          ? Array.isArray(value) && Array.isArray(now) && sameFieldValue([...value].sort(), [...now].sort())
          : sameFieldValue(value, now);
    if (!same) kept[field] = value;
  }
  return kept as EditableFields;
}
