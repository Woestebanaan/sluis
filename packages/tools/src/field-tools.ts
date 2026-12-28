/**
 * The chat's two tools about the fields' agents (PLAN.md M30). `suggest_field` hands a field of
 * an item a value to show there as a suggestion, which becomes a draft only at my click on Use:
 * the chat has it only in a conversation a field's agent started with a question.
 * `run_field_agent` presses one field's agent at many items, one after another, and drafts what
 * it gives: as any agent, it does no more than draft (CLAUDE.md, hard rule 3). The presses are
 * the agent process's, which has the model (a FieldAgentRunner). The MCP endpoint has neither.
 */
import { ANY_TOOL, cleanDescription, cleanTitle, FIELD_AGENTS, FIELD_RUN_DESCRIPTION_LIMIT, FIELD_RUN_FAILURES_IN_A_ROW, FIELD_RUN_LIMIT, FIELD_RUN_PROGRESS, fieldNameSchema, fieldRunLimit, fieldRunReason, fieldRunSchema, fieldSuggestionSchema, fieldTakesWords, fieldValueFromText, isSuggestedField, shortReason, suggestFieldInputSchema, type EditableFields, type FieldAnswer, type FieldName, type FieldRun } from "@planner/core";
import { toolDefinition } from "@tanstack/ai";
import { z } from "zod";
import type { ApiProblem, InternalApi } from "./internal-api";
import { fieldNamed, isProblem, itemId, orProblem, type AgentTurn } from "./tool-parts";

// ---------------------------------------------------------------------------
// suggest_field: a value handed to a field, for the person to use
// ---------------------------------------------------------------------------

export const suggestFieldDef = toolDefinition({
  name: "suggest_field",
  description:
    "Hands a field of a work item a value to show there as a suggestion: the person sees it at the field and uses it with one click, or doesn't. It drafts nothing and changes nothing. Use it in a conversation that a field's agent started with a question, once the person's answer gives you the value. A value the field doesn't take comes back as an error that says what it takes: give one it takes.",
  inputSchema: suggestFieldInputSchema,
  outputSchema: orProblem(fieldSuggestionSchema),
});

const SUGGESTED_NOTE = "Shown at the field for the person to use. Nothing is drafted, and you don't draft it: say in one sentence what you suggested.";
const WRITTEN_NOTE = "The text opens where the field is edited, for the person to change and keep or to drop. Nothing is drafted: say in one sentence that it's there.";

/**
 * `suggest_field`, bound to the internal api. A value for a field I choose or set is checked
 * there by the check a draft gets, as a press's is (field-presses.ts), and nothing is drafted.
 * A text for a field I write is cleaned as the writing buttons clean theirs. Not among
 * serverTools: the chat offers it in a field's question alone (apps/agent/src/app.ts).
 */
export function suggestFieldTool(api: InternalApi) {
  return suggestFieldDef.server(async ({ field, itemId, value, reason }) => {
    const { label } = FIELD_AGENTS[field];
    if (!isSuggestedField(field)) {
      const text = field === "title" ? cleanTitle(value) : cleanDescription(value);
      if (!text) return { error: `That leaves ${label} without words. Give the text itself in value.` };
      return { kind: "text" as const, field, itemId, text, note: WRITTEN_NOTE };
    }
    const checked = await api.checkFieldValue(field, { itemId }, fieldValueFromText(field, value));
    if (!("value" in checked)) return { error: checked.error };
    if (!checked.value.ok) {
      // What the field takes for this item, which a press is told up front: here only once a value was refused.
      const press = await api.fieldPress(field, { itemId });
      return { error: `That value can't be used: ${checked.value.problem}${"value" in press ? `\n${fieldTakesWords(field, press.value.takes)}` : ""}` };
    }
    const why = shortReason(reason ?? "");
    if (checked.value.same) return { kind: "same" as const, field, itemId, shown: checked.value.shown, reason: why, note: `${label} is ${checked.value.shown} already. Tell the person that what's there fits.` };
    return { kind: "value" as const, field, itemId, fields: checked.value.fields, shown: checked.value.shown, reason: why, note: SUGGESTED_NOTE };
  });
}

// ---------------------------------------------------------------------------
// run_field_agent: a field's agent at many items, and what it gives drafted
// ---------------------------------------------------------------------------

/** What one press of a field's agent gave at one item, or why it couldn't. `away`: the model or the api didn't answer in time, which the next item would wait for too. */
export type FieldRunAnswer = FieldAnswer | { kind: "failed"; error: string; away?: boolean };

/** A field's agent, ready to be pressed at item after item. */
interface ReadyFieldAgent {
  press(itemId: string, signal?: AbortSignal): Promise<FieldRunAnswer>;
}

/**
 * Makes a field's agent ready to run, or says in words why it can't: AI is off, field agents are,
 * or the field has no agent or it's switched off. The agent's process gives it, since the model
 * calls are there (apps/agent/src/field-runs.ts): each press is the one that field's button makes.
 */
export type FieldAgentRunner = (field: FieldName) => Promise<ReadyFieldAgent | ApiProblem>;

/** A field's name that has to be given, as the model may say it. */
const fieldRequired = (description: string) => z.preprocess(fieldNamed, fieldNameSchema.describe(description)) as unknown as typeof fieldNameSchema;

export const runFieldAgentDef = toolDefinition({
  name: "run_field_agent",
  description: `Runs a field's agent at work items, one item after another, as if the person pressed that field's agent button at each: the title's agent writes a title from the description, the description's improves its wording, and another field's agent (priority, assignee, points, …) suggests a value, each by its own task and memory. Every value it gives is drafted, for the person to review and apply; nothing changes in ${ANY_TOOL}. It answers with what it drafted, what the field's agent asked instead, and where it had nothing to suggest. Use it when the person asks to run or use a field's agent at items ("run the title agent on these"). At most ${FIELD_RUN_LIMIT} items a call, ${FIELD_RUN_DESCRIPTION_LIMIT} for the description; it takes a few seconds an item.`,
  inputSchema: z.strictObject({
    field: fieldRequired("The field whose agent to run: title, description, type, state, assigneeId, priority, sprintId, labels, points, parentId, startDate or endDate. Status is state, assignee assigneeId, sprint sprintId, parent parentId, tags labels."),
    itemIds: z.array(itemId).min(1).max(FIELD_RUN_LIMIT).describe("The items, by the ids a tool returned. For the items on screen, search with the filters on screen first and pass the ids it found."),
  }),
  outputSchema: orProblem(fieldRunSchema),
});

/** A draft item's own draft, which its fields change in: new:dft_… is dft_…. */
const ownDraftOf = (itemId: string) => /^new:(dft_[\w-]+)$/.exec(itemId)?.[1];

/** What a run tells the model to do with its answer. */
function fieldRunNote(run: FieldRun, stopped: boolean): string {
  const notes: string[] = [];
  if (run.drafted.length > 0) notes.push(`Drafted ${run.drafted.length}: they change nothing until the person applies them in the app. Say how many, name a few at most, and that they wait in the drafts.`);
  else notes.push("Nothing was drafted.");
  if (run.asked.length > 0) notes.push(`${run.label}'s agent asked instead of answering at ${run.asked.length}: give the person each question with its item, and say nothing was drafted for those. With their answer, draft the value with propose_changes.`);
  if (run.nothing.length > 0) notes.push(`At ${run.nothing.length} it had nothing to suggest: say so, with why where it helps.`);
  if (run.failed.length > 0) notes.push(`At ${run.failed.length} it failed: say at which, and why.`);
  if (run.notRun.length > 0) notes.push(stopped ? `The person stopped it before ${run.notRun.length} items: those weren't run.` : `It gave up after ${FIELD_RUN_FAILURES_IN_A_ROW} items in a row didn't get an answer in time, and didn't run the other ${run.notRun.length}: say so, and that they can ask again in a minute.`);
  return notes.join(" ");
}

/**
 * `run_field_agent`, bound to the internal api, this turn's batch and the agent process's presses.
 * Each value is drafted as the agent's, in this turn's batch, as propose_changes drafts: an item
 * in a tool gets an update, and a draft item gets the draft that makes it changed, as Use changes
 * it. Not among serverTools: the MCP endpoint doesn't offer it.
 */
export function runFieldAgentTool(api: InternalApi, turn: AgentTurn, runner: FieldAgentRunner) {
  /** One value drafted: the draft's id, none when the item has it already, or what the draft said was wrong. */
  const draft = async (field: FieldName, itemId: string, fields: EditableFields, reason: string): Promise<{ draftId?: string } | ApiProblem> => {
    const own = ownDraftOf(itemId);
    if (own) {
      const { type, ...rest } = fields;
      const edited = await api.editDraft(own, { ...(Object.keys(rest).length > 0 ? { fields: rest } : {}), ...(type ? { type } : {}) });
      return isProblem(edited) ? edited : { draftId: edited.draft.id };
    }
    const result = await api.proposeDrafts({
      batchId: turn.batchId,
      reason: fieldRunReason(field, reason),
      ops: [{ kind: "update", itemId, fields }],
      ...(turn.threadId ? { threadId: turn.threadId } : {}),
      ...(turn.summary ? { summary: turn.summary } : {}),
    });
    if (isProblem(result)) return result;
    if (!result.ok) return { error: result.problems.map((problem) => problem.message).join(" ") };
    const [made] = result.drafts;
    return made ? { draftId: made.id } : {};
  };

  return runFieldAgentDef.server(async ({ field, itemIds }, context) => {
    const { label } = FIELD_AGENTS[field];
    const ids = [...new Set(itemIds.map((id) => id.trim()).filter(Boolean))];
    const limit = fieldRunLimit(field);
    if (ids.length > limit) return { error: `${label}'s agent runs at ${limit} items at most in one call; these are ${ids.length}. Run it at the first ${limit}, then at the rest.` };
    const ready = await runner(field);
    if (isProblem(ready)) return ready;

    const signal = context?.abortSignal;
    const run: FieldRun = { field, label, total: ids.length, drafted: [], asked: [], nothing: [], failed: [], notRun: [], note: "" };
    let awayInARow = 0;
    for (const [index, itemId] of ids.entries()) {
      if (signal?.aborted || awayInARow >= FIELD_RUN_FAILURES_IN_A_ROW) {
        run.notRun.push(...ids.slice(index));
        break;
      }
      const answer = await ready.press(itemId, signal);
      // Stopped while it pressed: that item wasn't run either.
      if (signal?.aborted) {
        run.notRun.push(...ids.slice(index));
        break;
      }
      awayInARow = answer.kind === "failed" && answer.away ? awayInARow + 1 : 0;
      if (answer.kind === "failed") run.failed.push({ itemId, error: answer.error });
      else if (answer.kind === "question") run.asked.push({ itemId, question: answer.question });
      else if (answer.kind === "nothing") run.nothing.push({ itemId, why: answer.why });
      else {
        const drafted = await draft(field, itemId, answer.fields, answer.reason);
        if (isProblem(drafted)) run.failed.push({ itemId, error: `What ${label}'s agent gave couldn't be drafted: ${drafted.error}` });
        else if (drafted.draftId) run.drafted.push({ itemId, shown: answer.shown, draftId: drafted.draftId });
        else run.nothing.push({ itemId, why: `It has ${answer.shown} already.` });
      }
      context?.emitCustomEvent(FIELD_RUN_PROGRESS, { done: index + 1, total: ids.length });
    }
    return { ...run, note: fieldRunNote(run, signal?.aborted === true) };
  });
}
