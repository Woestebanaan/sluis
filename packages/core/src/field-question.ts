/**
 * A question from a field's agent, asked in the agent's sidebar (PLAN.md M30, "When it can't do
 * its task, it asks, in the sidebar, in a new conversation"): what that conversation is about, as
 * the page and the agent pass it on, and how the chat agent hands the field its value.
 *
 * The conversation opens with the question, as words the page writes from the press's answer
 * without a model call. They're kept in the conversation as a message of the page's own
 * (`FIELD_QUESTION_ACTIVITY`), which the chat never sends to the model. What the model is told
 * is a one-line note in front of each thing I say there, as it's told what's on screen
 * (chat.ts): the field, the item, what was asked, the field's task and what it keeps in mind.
 * Each message keeps the note it was sent with, so the conversation the model sees doesn't
 * change between requests.
 *
 * The chat agent then does that field's task with my answer and hands the value over with
 * `suggest_field`: for a field I choose or set a value the api checked, which shows at the
 * field with Use; for a field I write the text, which opens where the field is edited. It
 * drafts nothing. The tool is offered only in such a conversation.
 *
 * Pure: the item and the memory are given.
 */
import { exampleItemId, ITEM_ID_EXAMPLES } from "./ids";
import { z } from "zod";
import type { FieldName } from "./drafts/field-edit";
import { FIELD_AGENTS, FIELD_MEMORY_LIMITS, fieldNameSchema } from "./field-agents";
import { isSuggestedField } from "./field-suggestions";
import { editableFieldsSchema } from "./schemas";
import { IMPROVE_DESCRIPTION_LIMIT } from "./writing";

/** The kind of message the opening words are, in the chat's own terms: one the page shows and the model never gets. */
export const FIELD_QUESTION_ACTIVITY = "sluis.field-question";

/** How long a question may be, as a press's answer to one is too (fieldPressRequestSchema). */
const QUESTION_LIMIT = 600;

/**
 * What a question's conversation is about: the field, the item it was pressed at, what its agent
 * asked, and the field's memory as it was then, so the chat agent does the same task.
 */
export const fieldQuestionSchema = z.strictObject({
  field: fieldNameSchema,
  itemId: z.string().min(1).max(200),
  /** The item as the page names it: "SHOP-14", "#1207", or "New" for a draft item. */
  itemLabel: z.string().min(1).max(60),
  itemTitle: z.string().max(300),
  question: z.string().trim().min(1).max(QUESTION_LIMIT),
  task: z.string().min(1).max(FIELD_MEMORY_LIMITS.task),
  entries: z.array(z.string().min(1).max(FIELD_MEMORY_LIMITS.entry)).max(FIELD_MEMORY_LIMITS.entryCount),
});
export type FieldQuestion = z.infer<typeof fieldQuestionSchema>;

/** What the conversation is called, on its line in the sidebar and in the list of earlier ones. */
export const fieldQuestionTitle = (asked: Pick<FieldQuestion, "field" | "itemLabel">) => `${FIELD_AGENTS[asked.field].label} of ${asked.itemLabel}`;

/** How much of a task the note says. The chat agent does this task, so it gets more of it than a note on a memory has. */
const TASK_IN_NOTE = 1_200;

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const quoted = (text: string, max: number) => JSON.stringify(oneLine(text, max));

/** What the model reads: one line, so it can't be mistaken for what I said. */
export function fieldQuestionNote(asked: FieldQuestion): string {
  const { label } = FIELD_AGENTS[asked.field];
  const rules = asked.entries.length === 0 ? "" : ` It keeps in mind: ${asked.entries.map((text, index) => `${index + 1}. ${quoted(text, FIELD_MEMORY_LIMITS.entry)}`).join(" ")}`;
  return `[About a question from ${label}'s agent (field ${asked.field}) at item ${asked.itemId} ${quoted(asked.itemTitle, 200)}: it asked the person ${quoted(asked.question, QUESTION_LIMIT)} Its task: ${quoted(asked.task, TASK_IN_NOTE)}${rules}]`;
}

export function withFieldQuestionNote(said: string, asked: FieldQuestion): string {
  return `${fieldQuestionNote(asked)}\n\n${said}`;
}

/**
 * Said to the chat model after its own prompt, only in a conversation a field's agent started
 * with a question. Kept apart from that prompt so every other conversation sends what it sent.
 */
export const FIELD_QUESTION_PROMPT = `A field's question:
- This conversation was started by the agent of one field of one work item: its button was pressed, and it asked the person a question instead of guessing. Each message of the person starts with a note in square brackets, [About a question from …'s agent (field …) at item …: …], written by the app: the field, the item, what was asked, that field's task and the rules it keeps in mind.
- What the person says is their answer to that question. Do the field's task for that item with it, following the rules in the note. Read the item or other items first only when the task needs it.
- When you have the value, hand it to the field with suggest_field: the field and the item from the note, the value, and a reason of at most 15 words. It shows at the field for the person to use; nothing is drafted. Then say in one sentence what you suggested.
- Never draft the value yourself here: no propose_changes for it. The person decides at the field.
- When suggest_field says the value can't be used, give one the field takes, from what it says.
- When their answer still leaves you without a value, ask one more question, or say that you have nothing to suggest.`;

/** What the chat agent hands a field: its name, the item, and the value as text. */
export const suggestFieldInputSchema = z.strictObject({
  field: fieldNameSchema.describe("The field, as the note names it: field priority, field assigneeId, field title."),
  itemId: z.string().min(1).max(200).describe(`The item, as the note names it: ${ITEM_ID_EXAMPLES}, or new:… for a draft item.`),
  value: z
    .string()
    .min(1)
    .max(IMPROVE_DESCRIPTION_LIMIT * 2)
    .describe(
      `The value, as text. A priority by its word (Critical, High, Medium, Low); a type, a state or a sprint by its name; a person by name or id; a day as YYYY-MM-DD; points as a number; tags separated by commas; a parent by its id (${exampleItemId("jira")}); "none" or "nobody" to leave a field empty where it can be. For title and description: the text itself.`,
    ),
  reason: z.string().max(300).optional().describe("Why this value, in at most 15 words. Left out for title and description."),
});

/**
 * What `suggest_field` answers, which the page reads from the conversation to show it at the
 * field: a value Use would draft (`fields`, as the api checked it), a text for a field I write,
 * or that the field has the value already.
 */
export const fieldSuggestionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("value"), field: fieldNameSchema, itemId: z.string(), fields: editableFieldsSchema, shown: z.string().min(1), reason: z.string(), note: z.string() }),
  z.object({ kind: z.literal("text"), field: fieldNameSchema, itemId: z.string(), text: z.string().min(1), note: z.string() }),
  z.object({ kind: z.literal("same"), field: fieldNameSchema, itemId: z.string(), shown: z.string(), reason: z.string(), note: z.string() }),
]);
export type FieldSuggestion = z.infer<typeof fieldSuggestionSchema>;

/**
 * A value said as text, as the field's check takes it (suggestionOf): tags as a list, points as
 * a number, and everything else as it's said. Points that aren't a number stay text, for the
 * check to say what's wrong with them.
 */
export function fieldValueFromText(field: FieldName, text: string): unknown {
  const said = text.trim();
  if (!isSuggestedField(field)) return said;
  if (field === "labels") {
    return said
      .split(/[,\n]/)
      .map((tag) => tag.trim().replace(/^["'#]|["']$/g, ""))
      .filter(Boolean);
  }
  if (field === "points") {
    const points = Number(said.replace(",", "."));
    return said !== "" && Number.isFinite(points) ? points : said;
  }
  return said;
}
