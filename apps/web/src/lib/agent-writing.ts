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
import { z } from "zod";
import { ApiError, BACKEND_GONE } from "./api";

const errorBodySchema = z.object({ error: z.string() });

async function askAgent<T>(path: string, input: Record<string, unknown>, schema: z.ZodType<T>, what: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(BACKEND_GONE, 0);
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const problem = errorBodySchema.safeParse(body);
    throw new ApiError(problem.success ? problem.data.error : `The agent answered ${response.status}. Try again in a minute.`, response.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(`The agent's answer isn't ${what}. Reload the page; it may be newer than this tab.`, response.status);
  return parsed.data;
}

/** What the agent of a field I write gave: the text, or the one question it asks first. */
export type Written = { text: string } | { question: string };

/** `asked`: what it asked before and I answered under the field. */
export async function suggestTitle(description: string, signal?: AbortSignal, asked?: FieldAsked): Promise<Written> {
  const answer = await askAgent("/agent/chat/title", { description, ...(asked?.length ? { asked } : {}) }, titleSuggestionResponseSchema, "a title", signal);
  return "question" in answer ? { question: answer.question } : { text: answer.title };
}

/** The New item dialog's own title agent (PLAN.md M30, "New item's agents"): a title from the description, by its memory. */
export async function suggestNewTitle(description: string, signal?: AbortSignal, asked?: FieldAsked): Promise<Written> {
  const answer = await askAgent("/agent/chat/new-title", { description, ...(asked?.length ? { asked } : {}) }, titleSuggestionResponseSchema, "a title", signal);
  return "question" in answer ? { question: answer.question } : { text: answer.title };
}

/** The New item dialog's own description agent: a first description from the title and what I noted in the field. */
export async function writeNewDescription(from: { title: string; notes: string }, signal?: AbortSignal, asked?: FieldAsked): Promise<Written> {
  const answer = await askAgent("/agent/chat/new-description", { ...from, ...(asked?.length ? { asked } : {}) }, descriptionImprovementResponseSchema, "a description", signal);
  return "question" in answer ? { question: answer.question } : { text: answer.description };
}

export async function improveDescription(description: string, signal?: AbortSignal, asked?: FieldAsked): Promise<Written> {
  const answer = await askAgent("/agent/chat/description", { description, ...(asked?.length ? { asked } : {}) }, descriptionImprovementResponseSchema, "a description", signal);
  return "question" in answer ? { question: answer.question } : { text: answer.description };
}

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
  void fetch("/agent/chat/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId }) }).catch(() => {});
}
