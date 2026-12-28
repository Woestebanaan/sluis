/**
 * A conversation about a memory, a field's or what the agent knows, on the page (PLAN.md M30): the message it opens with,
 * and reading back from a conversation what it's about. The opening words are the page's, made
 * from the memory without a model call, and are kept in the conversation as an "activity"
 * message (lib/activity-message.ts).
 * The sidebar draws it (components/memory-talk.tsx) and says with each question what the
 * memory holds then (core's memory-talk.ts).
 */
import { knowledgeTalkOf, MEMORY_TALK_ACTIVITY, memoryTalkOf, memoryTalkSchema, type FieldAgent, type Knowledge, type MemoryTalk } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { activityMessage, activityOf } from "./activity-message";

/** The message a conversation about this field's agent opens with: what its memory holds now. */
export const openingMessage = (agent: FieldAgent, id: string): UIMessage => activityMessage(id, MEMORY_TALK_ACTIVITY, memoryTalkOf(agent));

/** The message a conversation about the general knowledge opens with: the list as it is now, and whether the setting has the agent read it. */
export const knowledgeOpening = (knowledge: Knowledge, on: boolean, id: string): UIMessage => activityMessage(id, MEMORY_TALK_ACTIVITY, knowledgeTalkOf(knowledge, on));

/** What an opening message says, if it is one in the shape this app writes. */
export const openingOf = (message: Pick<UIMessage, "role" | "parts">): MemoryTalk | null => activityOf(message, MEMORY_TALK_ACTIVITY, memoryTalkSchema);

/** What a conversation is about, when it opened as one about a memory: as the memory was then. */
export function talkOf(messages: readonly Pick<UIMessage, "role" | "parts">[]): MemoryTalk | null {
  for (const message of messages) {
    const talk = openingOf(message);
    if (talk) return talk;
  }
  return null;
}
