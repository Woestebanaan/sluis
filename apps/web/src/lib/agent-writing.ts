/**
 * What a field's agent gives when its button is pressed (apps/agent/src/writing.ts and field.ts):
 *
 * - suggestTitle: a title from the item's description (the details);
 * - improveDescription: a description improved in its wording (beside the pencil on an item's
 *   description in the details);
 * - suggestNewTitle and writeNewDescription: the New item dialog's own two agents, a title from
 *   the description and a first description from the title and what I noted. Each of the four
 *   gives one question in place of the text while its memory says its agent may ask first;
 * - suggestField: at a field I choose or set, such as Priority, a value with its reason, a
 *   question, or nothing to suggest (PLAN.md M30).
 *
 * And what the agent proposes to keep of a conversation (lookBackAt), at /learn.
 *
 * They draft and change nothing: the text goes into the field or the editor, and a value shows
 * at its field, for me to keep, edit, use or throw away.
 */
import { descriptionImprovementResponseSchema, fieldPressResponseSchema, lookBackResultSchema, titleSuggestionResponseSchema, type FieldAnswer, type FieldAsked, type FieldPressRequest, type LookBackResult } from "@planner/core";
import type { z } from "zod";
import { postJson, request } from "./api";

/** Asks the agent as the api is asked (api.ts), with the agent's own words when it gives no answer to use. */
const askAgent = <T>(path: string, input: Record<string, unknown>, schema: z.ZodType<T>, what: string, signal?: AbortSignal): Promise<T> =>
  request(path, schema, { ...postJson(input), ...(signal ? { signal } : {}) }, {
    refused: (status) => `The agent answered ${status}. Try again in a minute.`,
    unreadable: () => `The agent's answer isn't ${what}. Reload the page; it may be newer than this tab.`,
  });

/** What the agent of a field I write gave: the text, or the one question it asks first. */
export type Written = { text: string } | { question: string };

/** The agents that write a field: `from` goes up with what one asked before and I answered under the field (`asked`), and the text comes back under the field's name. */
const writes =
  <Field extends "title" | "description">(field: Field, schema: z.ZodType<Record<Field, string> | { question: string }>) =>
  async (path: string, from: Record<string, unknown>, signal?: AbortSignal, asked?: FieldAsked): Promise<Written> => {
    const answer = await askAgent(path, { ...from, ...(asked?.length ? { asked } : {}) }, schema, `a ${field}`, signal);
    return "question" in answer ? { question: answer.question } : { text: answer[field] };
  };
const title = writes("title", titleSuggestionResponseSchema);
const description = writes("description", descriptionImprovementResponseSchema);

export const suggestTitle = (from: string, signal?: AbortSignal, asked?: FieldAsked) => title("/agent/chat/title", { description: from }, signal, asked);

/** The New item dialog's own title agent (PLAN.md M30, "New item's agents"): a title from the description, by its memory. */
export const suggestNewTitle = (from: string, signal?: AbortSignal, asked?: FieldAsked) => title("/agent/chat/new-title", { description: from }, signal, asked);

/** The New item dialog's own description agent: a first description from the title and what I noted in the field. */
export const writeNewDescription = (from: { title: string; notes: string }, signal?: AbortSignal, asked?: FieldAsked) => description("/agent/chat/new-description", from, signal, asked);

export const improveDescription = (from: string, signal?: AbortSignal, asked?: FieldAsked) => description("/agent/chat/description", { description: from }, signal, asked);

/** A press of a field's agent at an item's field I choose or set. */
export async function suggestField(press: FieldPressRequest, signal?: AbortSignal): Promise<FieldAnswer> {
  return (await askAgent("/agent/field", press, fieldPressResponseSchema, "a suggestion", signal)).answer;
}

/** /learn: the agent looks back at a conversation that's saved, and proposes what to keep, or nothing (PLAN.md M29). Stop ends it, as it does an answer. */
export const lookBackAt = (threadId: string): Promise<LookBackResult> => askAgent("/agent/learn", { threadId }, lookBackResultSchema, "what a look back came to");

/**
 * Stop, for the agent's turn in a conversation. A turn goes on when its page goes away (milestone
 * 16), so closing the answer's stream alone doesn't stop it any more: the agent is told. Without a
 * connection the turn goes on to its end; its drafts still wait for me, and nothing else happens.
 */
export function stopAgentTurn(threadId: string): void {
  void fetch("/agent/chat/stop", postJson({ threadId })).catch(() => {});
}
