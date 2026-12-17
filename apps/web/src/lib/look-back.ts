/**
 * What a look back at a conversation came to, on the page (PLAN.md M29, step 2): /learn's answer
 * is kept in the conversation as an "activity" message, which TanStack AI shows and never sends
 * to the model, as the openings of a conversation about a memory or a field's question are
 * (lib/memory-talk.ts, lib/field-question.ts). It names each proposal by kind and id; the
 * sidebar draws them as they are now (components/look-back.tsx).
 */
import { LOOK_BACK_ACTIVITY, lookBackResultSchema, type LookBackResult } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";

export function lookBackMessage(result: LookBackResult, id: string): UIMessage {
  return { id, role: "activity", parts: [{ type: "activity", activityType: LOOK_BACK_ACTIVITY, content: { proposals: result.proposals } }] };
}

/** What a message says a look back came to, if it is one in the shape this app writes. */
export function lookBackOf(message: Pick<UIMessage, "role" | "parts">): LookBackResult | null {
  if (message.role !== "activity") return null;
  for (const part of message.parts) {
    if (part.type !== "activity" || part.activityType !== LOOK_BACK_ACTIVITY) continue;
    const result = lookBackResultSchema.safeParse(part.content);
    if (result.success) return result.data;
  }
  return null;
}
