/**
 * A press of a field's agent at a field I choose or set (PLAN.md M30, "The agent's button does
 * the field's task"), where the database is: the item as the details show it and what the field
 * takes for it, for the agent's process to say to the model, and the check of the value the
 * model answered with. That check is core's for the field (suggestionOf) and then the one a
 * draft gets (fieldEditProblem, or newItemProblem for an item that isn't in a tool yet), so a
 * suggestion I'm shown is one Use can draft.
 *
 * The item is one in a tool, a draft item (by the id its create draft gave it), or one the New
 * item dialog still holds, which comes as where it would go and what's typed so far.
 *
 * Also what the title's and the description's agent write from, for the chat's run of a field's
 * agent at many items (readWrittenFieldText).
 *
 * Reads only. Nothing is stored here and no draft is made: a suggestion becomes one at my click.
 */
import {
  idNow,
  FIELD_AGENTS,
  displayId,
  editedOp,
  fieldShownNow,
  fieldTakes,
  isTempId,
  itemSprintWords,
  newItemId,
  suggestionOf,
  type CompactItem,
  type DraftOp,
  type EditableFields,
  type FieldCheck,
  type FieldPressSubject,
  type FieldTakes,
  type ItemDetail,
  type SuggestedField,
  type SuggestionFacts,
  type WorkItem,
} from "@planner/core";
import { eq } from "drizzle-orm";
import { compactItemOf } from "./agent-reads";
import type { Db } from "./client";
import { fieldEditProblem, newItemProblem } from "./draft-store";
import { draftItemDetailOf, readDraftItemDetail, readItemDetail } from "./items";
import { rowToItem } from "./mapping";
import { readMeta } from "./meta";
import { selectItems } from "./query";
import { workItems } from "./schema";
import { readTags } from "./tags";

type Refused = { ok: false; status: 404 | 409; error: string };
type CreateOp = Extract<DraftOp, { kind: "create" }>;

/** What an unsaved item goes by while a press looks at it. Nothing is stored under it. */
const UNSAVED_ID = newItemId("unsaved");
/** A title for an item the New item dialog has no title for yet: the model reads it as that. */
const NO_TITLE = "(no title yet)";

interface Pressed {
  ok: true;
  detail: ItemDetail;
  facts: SuggestionFacts;
  /** For an item that isn't in a tool yet: the draft that makes it, stored or not. */
  create?: CreateOp;
}

/** The item a press is about, as stored and as the drafts that wait would leave it, with what the checks need. */
async function pressed(db: Db, field: SuggestedField, subject: FieldPressSubject): Promise<Pressed | Refused> {
  const label = FIELD_AGENTS[field].label;
  const [meta, tags] = await Promise.all([readMeta(db), readTags(db)]);

  // One the New item dialog still holds: as the draft it would be saved as.
  if ("newItem" in subject) {
    const { target, fields } = subject.newItem;
    const project = meta.projects.find((one) => one.source === target.system && one.key === target.project);
    if (!project?.types.some((type) => type.name === target.type)) {
      return { ok: false, status: 409, error: `There's no ${target.type} in ${target.project} to make this item as, so ${label}'s agent has nothing to go by. Sync, or choose another type.` };
    }
    const create: CreateOp = { kind: "create", tempId: UNSAVED_ID, target, fields: { ...fields, title: fields.title?.trim() || NO_TITLE } };
    // What's wrong with it apart from this field would be held against every value its agent comes to.
    const others: Record<string, unknown> = { ...create.fields };
    delete others[field];
    const problem = await newItemProblem(db, { ...create, fields: others as CreateOp["fields"] });
    if (problem) return { ok: false, status: 409, error: `${problem}\n${label}'s agent can suggest once that's put right.` };
    const detail = await draftItemDetailOf(db, { id: "unsaved", batchId: "unsaved", author: "me", createdAt: new Date(0).toISOString(), reason: "", op: create, state: "open" });
    return { ok: true, detail, facts: { item: detail.item, meta, tags, newItem: true }, create };
  }

  const { itemId } = subject;
  const detail = isTempId(itemId) ? await readDraftItemDetail(db, itemId) : await readItemDetail(db, itemId);
  if (!detail) {
    const gone = isTempId(itemId) ? "That draft item is gone: its draft was applied or discarded" : `There's no item ${itemId}`;
    return { ok: false, status: 404, error: `${gone}, so ${label}'s agent has nothing to look at. Open the item again.` };
  }
  if (detail.item.status === "removed") return { ok: false, status: 409, error: `${displayId(detail.item)} is gone from its tool, so there's nothing to suggest for it.` };
  // A draft item, while its draft waits. Once applied, its details are the item it became.
  const op = detail.item.id === itemId && isTempId(itemId) ? detail.drafts.find((draft) => draft.op?.kind === "create" && draft.op.tempId === itemId)?.op : undefined;
  const create = op?.kind === "create" ? op : undefined;
  return { ok: true, detail, facts: { item: detail.drafted ?? detail.item, meta, tags, ...(create ? { newItem: true } : {}) }, ...(create ? { create } : {}) };
}

/** What a press says to the model about the item: it, what the field has now, and what the field takes. */
export async function readFieldPress(
  db: Db,
  field: SuggestedField,
  subject: FieldPressSubject,
): Promise<{ ok: true; value: { item: CompactItem; takes: FieldTakes; now: string; sprint?: string; isNew?: boolean } } | Refused> {
  const press = await pressed(db, field, subject);
  if (!press.ok) return press;
  const sprint = itemSprintWords(press.facts);
  return {
    ok: true,
    value: {
      item: await compactItemOf(db, press.detail, press.facts.item),
      takes: fieldTakes(field, press.facts),
      now: fieldShownNow(field, press.facts),
      ...(sprint ? { sprint } : {}),
      ...(press.create ? { isNew: true } : {}),
    },
  };
}

/**
 * What the title's or the description's agent writes from, for an item named by its id: its title
 * and its whole description as the drafts that wait leave them, as the details hand their buttons.
 * For the chat's run of a field's agent at many items (core's field-runs.ts). Reads only.
 */
export async function readWrittenFieldText(db: Db, field: "title" | "description", itemId: string): Promise<{ ok: true; value: { title: string; description: string } } | Refused> {
  const label = FIELD_AGENTS[field].label;
  const detail = isTempId(itemId) ? await readDraftItemDetail(db, itemId) : await readItemDetail(db, itemId);
  if (!detail) {
    const gone = isTempId(itemId) ? "That draft item is gone: its draft was applied or discarded" : `There's no item ${itemId}`;
    return { ok: false, status: 404, error: `${gone}, so ${label}'s agent has nothing to write from.` };
  }
  if (detail.item.status === "removed") return { ok: false, status: 409, error: `${displayId(detail.item)} is gone from its tool, so there's nothing to write for it.` };
  const item = detail.drafted ?? detail.item;
  return { ok: true, value: { title: item.title, description: item.description ?? "" } };
}

async function itemById(db: Db, id: string): Promise<WorkItem | null> {
  const [row] = await selectItems(db, { omitDescription: true }).where(eq(workItems.id, id));
  return row ? rowToItem(row) : null;
}

/**
 * What's wrong with the value as the item's draft would hold it, or null. For an item in a tool:
 * a field edit's plan and checks. For one that isn't: its create draft with the value in it
 * (core's editedOp, as the agent's own edit of a draft goes), checked as a draft is when it's
 * stored. A new item's type is where its draft makes it, and moving it there is the page's, which
 * leaves out what doesn't fit: that the project has the type is all there is to check.
 */
async function draftProblem(db: Db, field: SuggestedField, press: Pressed, fields: EditableFields): Promise<string | null> {
  if (!press.create) return fieldEditProblem(db, press.detail.item, fields);
  if (field === "type") return null;
  const edited = editedOp(press.create, { fields });
  return "problem" in edited ? edited.problem : newItemProblem(db, edited.op);
}

/** Whether the field takes the value its agent answered with, and what Use would draft. */
export async function checkFieldValue(db: Db, field: SuggestedField, subject: FieldPressSubject, value: unknown): Promise<{ ok: true; value: FieldCheck } | Refused> {
  const press = await pressed(db, field, subject);
  if (!press.ok) return press;
  const parent = field === "parentId" && typeof value === "string" && !isTempId(value.trim()) ? await itemById(db, idNow(value.trim())) : null;
  const suggestion = suggestionOf(field, value, { ...press.facts, parent });
  if (!suggestion.ok || suggestion.same) return { ok: true, value: suggestion };
  const problem = await draftProblem(db, field, press, suggestion.fields);
  return { ok: true, value: problem ? { ok: false, problem } : suggestion };
}
