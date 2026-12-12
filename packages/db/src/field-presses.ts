/**
 * A press of a field's agent at a field I choose or set (PLAN.md M30, "The agent's button does
 * the field's task"), where the database is: the item as the details show it and what the field
 * takes for it, for the agent's process to say to the model, and the check of the value the
 * model answered with. That check is core's for the field (suggestionOf) and then the one a
 * draft gets (fieldEditProblem), so a suggestion I'm shown is one Use can draft.
 *
 * Reads only. Nothing is stored here and no draft is made: a suggestion becomes one at my click.
 */
import {
  FIELD_AGENTS,
  displayId,
  fieldShownNow,
  fieldTakes,
  isTempId,
  itemSprintWords,
  suggestionOf,
  type CompactItem,
  type FieldCheck,
  type FieldTakes,
  type ItemDetail,
  type SuggestedField,
  type SuggestionFacts,
  type WorkItem,
} from "@planner/core";
import { eq } from "drizzle-orm";
import { compactItemOf } from "./agent-reads";
import type { Db } from "./client";
import { fieldEditProblem } from "./draft-store";
import { readItemDetail } from "./items";
import { rowToItem } from "./mapping";
import { readMeta } from "./meta";
import { selectItems } from "./query";
import { workItems } from "./schema";
import { readTags } from "./tags";

type Refused = { ok: false; status: 404 | 409; error: string };

/** The item a press is about, as stored and as the drafts that wait would leave it, with what the checks need. */
async function pressed(db: Db, field: SuggestedField, itemId: string): Promise<{ ok: true; detail: ItemDetail; facts: SuggestionFacts } | Refused> {
  const label = FIELD_AGENTS[field].label;
  if (isTempId(itemId)) return { ok: false, status: 409, error: `That's a draft item, which isn't in a tool yet. ${label}'s agent suggests for items that are: apply its draft first.` };
  const detail = await readItemDetail(db, itemId);
  if (!detail) return { ok: false, status: 404, error: `There's no item ${itemId}, so ${label}'s agent has nothing to look at. Open the item again.` };
  if (detail.item.status === "removed") return { ok: false, status: 409, error: `${displayId(detail.item)} is gone from its tool, so there's nothing to suggest for it.` };
  const [meta, tags] = await Promise.all([readMeta(db), readTags(db)]);
  return { ok: true, detail, facts: { item: detail.drafted ?? detail.item, meta, tags } };
}

/** What a press says to the model about the item: it, what the field has now, and what the field takes. */
export async function readFieldPress(
  db: Db,
  field: SuggestedField,
  itemId: string,
): Promise<{ ok: true; value: { item: CompactItem; takes: FieldTakes; now: string; sprint?: string } } | Refused> {
  const press = await pressed(db, field, itemId);
  if (!press.ok) return press;
  const sprint = itemSprintWords(press.facts);
  return { ok: true, value: { item: await compactItemOf(db, press.detail, press.facts.item), takes: fieldTakes(field, press.facts), now: fieldShownNow(field, press.facts), ...(sprint ? { sprint } : {}) } };
}

async function itemById(db: Db, id: string): Promise<WorkItem | null> {
  const [row] = await selectItems(db, { omitDescription: true }).where(eq(workItems.id, id));
  return row ? rowToItem(row) : null;
}

/** Whether the field takes the value its agent answered with, and what Use would draft. */
export async function checkFieldValue(db: Db, field: SuggestedField, itemId: string, value: unknown): Promise<{ ok: true; value: FieldCheck } | Refused> {
  const press = await pressed(db, field, itemId);
  if (!press.ok) return press;
  const parent = field === "parentId" && typeof value === "string" && !isTempId(value.trim()) ? await itemById(db, value.trim()) : null;
  const suggestion = suggestionOf(field, value, { ...press.facts, parent });
  if (!suggestion.ok || suggestion.same) return { ok: true, value: suggestion };
  const problem = await fieldEditProblem(db, press.detail.item, suggestion.fields);
  return { ok: true, value: problem ? { ok: false, problem } : suggestion };
}
