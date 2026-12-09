/**
 * Writing help from the chat model, for the agent buttons (apps/agent/src/writing.ts):
 *
 * - suggestTitle: a title for a new item from its description (the New item dialog);
 * - improveDescription: a description improved in its wording (beside the pencil on an item's
 *   description in the details).
 *
 * They draft and change nothing: the text goes into the field or the editor, for me to keep,
 * edit or throw away.
 */
import { descriptionImprovementResponseSchema, titleSuggestionResponseSchema } from "@planner/core";
import { z } from "zod";
import { ApiError, BACKEND_GONE } from "./api";

const errorBodySchema = z.object({ error: z.string() });

async function askAgent<T>(path: string, description: string, schema: z.ZodType<T>, what: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description }),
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

export async function suggestTitle(description: string, signal?: AbortSignal): Promise<string> {
  return (await askAgent("/agent/chat/title", description, titleSuggestionResponseSchema, "a title", signal)).title;
}

export async function improveDescription(description: string, signal?: AbortSignal): Promise<string> {
  return (await askAgent("/agent/chat/description", description, descriptionImprovementResponseSchema, "a description", signal)).description;
}

/**
 * Stop, for the agent's turn in a conversation. A turn goes on when its page goes away (milestone
 * 16), so closing the answer's stream alone doesn't stop it any more: the agent is told. Without a
 * connection the turn goes on to its end; its drafts still wait for me, and nothing else happens.
 */
export function stopAgentTurn(threadId: string): void {
  void fetch("/agent/chat/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId }) }).catch(() => {});
}
