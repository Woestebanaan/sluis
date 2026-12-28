/**
 * What the page itself keeps in a conversation with the agent: an "activity" message, which
 * TanStack AI shows and never sends to the model (docs/notes/memories.md). Each kind has a name
 * and a shape in core: what a look back came to (lib/look-back.ts, PLAN.md M29), and the
 * openings of a conversation about a memory (lib/memory-talk.ts) or a field's question
 * (lib/field-question.ts, PLAN.md M30).
 */
import type { UIMessage } from "@tanstack/ai-react";
import type { z } from "zod";

/** The message that keeps `content` as an activity of this kind. */
export function activityMessage(id: string, kind: string, content: Record<string, unknown>): UIMessage {
  return { id, role: "activity", parts: [{ type: "activity", activityType: kind, content }] };
}

/** What a message keeps of this kind, if it is one in the shape this app writes. */
export function activityOf<T>(message: Pick<UIMessage, "role" | "parts">, kind: string, schema: z.ZodType<T>): T | null {
  if (message.role !== "activity") return null;
  for (const part of message.parts) {
    if (part.type !== "activity" || part.activityType !== kind) continue;
    const kept = schema.safeParse(part.content);
    if (kept.success) return kept.data;
  }
  return null;
}
