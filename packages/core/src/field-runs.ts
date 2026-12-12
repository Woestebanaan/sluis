/**
 * A field's agent run at many items from the chat (PLAN.md M30, "A field's agent at many items"):
 * the chat agent's tool `run_field_agent` presses one field's agent at each item, one after
 * another, as that field's button would, and drafts what it gives. A draft is the most it does
 * (CLAUDE.md, hard rule 3): nothing changes before I apply it.
 *
 * Here: how many items a run takes, what the api hands the agent of a field I write for an item,
 * what a run answers, the reason each draft gets, and the progress the page shows while it runs.
 *
 * Pure.
 */
import { z } from "zod";
import type { FieldName } from "./drafts/field-edit";
import { FIELD_AGENTS, fieldAgentPressSchema, fieldNameSchema } from "./field-agents";

/** The most items one run takes: as many as a search returns at most. */
export const FIELD_RUN_LIMIT = 50;

/** The description's agent writes a whole text for each item, which can take a minute or more on one GPU: fewer at once. */
export const FIELD_RUN_DESCRIPTION_LIMIT = 10;

/** How many items one run of this field's agent takes. */
export const fieldRunLimit = (field: FieldName): number => (field === "description" ? FIELD_RUN_DESCRIPTION_LIMIT : FIELD_RUN_LIMIT);

/** A run gives up after this many items in a row failed: the model is likely away, and each would wait for it. */
export const FIELD_RUN_FAILURES_IN_A_ROW = 2;

/** What POST /internal/field-agents/:field/text is asked: an item by its id, in a tool or a draft item. */
export const fieldTextRequestSchema = z.strictObject({ itemId: z.string().min(1).max(200) });

/**
 * POST /internal/field-agents/:field/text: the field's agent, and an item's title and description
 * whole, as the drafts that wait leave them. For the title's and the description's agent, which
 * write from the description as their buttons in the details do.
 */
export const fieldTextSchema = z.object({ agent: fieldAgentPressSchema, title: z.string(), description: z.string() });
export type FieldText = z.infer<typeof fieldTextSchema>;

/** What a run answers, for the model and for the page's step in the conversation. */
export const fieldRunSchema = z.object({
  field: fieldNameSchema,
  label: z.string(),
  /** How many items it was given. */
  total: z.number().int().min(0),
  /** Each draft it made: the item, the value in words, and the draft's id. */
  drafted: z.array(z.object({ itemId: z.string(), shown: z.string(), draftId: z.string() })),
  /** What the field's agent asked in place of a value: the person answers, nothing is drafted for it. */
  asked: z.array(z.object({ itemId: z.string(), question: z.string() })),
  /** Where it had nothing to suggest, with why: also where what's there fits. */
  nothing: z.array(z.object({ itemId: z.string(), why: z.string() })),
  failed: z.array(z.object({ itemId: z.string(), error: z.string() })),
  /** The items it didn't get to: the person stopped it, or it gave up after failures in a row. */
  notRun: z.array(z.string()),
  note: z.string(),
});
export type FieldRun = z.infer<typeof fieldRunSchema>;

/** The event a run sends after each item, as TanStack AI's custom event, which the page shows in its step. */
export const FIELD_RUN_PROGRESS = "sluis.field-run-progress";
export const fieldRunProgressSchema = z.object({ done: z.number().int().min(0), total: z.number().int().min(1) });
export type FieldRunProgress = z.infer<typeof fieldRunProgressSchema>;

/** A draft's reason, from what the field's agent gave: the reason it said for a value. */
export function fieldRunReason(field: FieldName, reason: string): string {
  const { label } = FIELD_AGENTS[field];
  if (field === "title") return `${label}'s agent wrote it from the description.`;
  if (field === "description") return `${label}'s agent improved its wording.`;
  const said = reason.trim();
  return said ? `${label}'s agent: ${said}` : `${label}'s agent suggested it.`;
}
