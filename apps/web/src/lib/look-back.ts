/**
 * What a look back at a conversation came to, on the page (PLAN.md M29, step 2): /learn's answer
 * is kept in the conversation as an "activity" message (lib/activity-message.ts), as the openings
 * of a conversation about a memory or a field's question are (lib/memory-talk.ts,
 * lib/field-question.ts). It names each proposal by kind and id; the
 * sidebar draws them as they are now (components/look-back.tsx).
 */
import { LOOK_BACK_ACTIVITY, lookBackResultSchema, type LookBackResult } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { activityMessage, activityOf } from "./activity-message";

export const lookBackMessage = (result: LookBackResult, id: string): UIMessage => activityMessage(id, LOOK_BACK_ACTIVITY, { proposals: result.proposals });

/** What a message says a look back came to, if it is one in the shape this app writes. */
export const lookBackOf = (message: Pick<UIMessage, "role" | "parts">): LookBackResult | null => activityOf(message, LOOK_BACK_ACTIVITY, lookBackResultSchema);
