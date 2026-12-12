/**
 * Messages I send while the agent is still answering (PLAN.md section 15, "Agent sidebar"):
 * they wait in a queue, in this window only, and go to the agent one at a time, each once the
 * answer before it is done. Until then I can change one or discard it. After Stop, or when an
 * answer failed, the queue waits for me instead of going on by itself.
 *
 * The app's own queue, not TanStack AI's: that one drops what's queued on Stop and on an error,
 * and can't change a queued message. The sidebar keeps it (components/agent-sidebar.tsx) and
 * shows it above the message box (components/agent-queue.tsx).
 */
import type { MemoryTalk, ScreenContext } from "@planner/core";

export interface QueuedMessage {
  id: string;
  text: string;
  /** What was on screen when I wrote it, while that's shared: it's what "this" meant then. */
  screen?: ScreenContext;
}

/**
 * A message as the chat sends it: the words, with what was on screen when it carries that, and
 * in a conversation about a field's memory, what that memory holds as it's sent.
 */
export function messageContent(text: string, screen?: ScreenContext | null, memory?: MemoryTalk | null) {
  if (!screen && !memory) return text;
  return { content: text, metadata: { ...(screen ? { screen } : {}), ...(memory ? { memory } : {}) } };
}

export const without = (queue: readonly QueuedMessage[], id: string): QueuedMessage[] => queue.filter((message) => message.id !== id);

/** The queue with one message's words changed, in its place. Left without words, it's discarded. */
export function withText(queue: readonly QueuedMessage[], id: string, text: string): QueuedMessage[] {
  const trimmed = text.trim();
  return trimmed ? queue.map((message) => (message.id === id ? { ...message, text: trimmed } : message)) : without(queue, id);
}

/**
 * The queued message to send now, if any: the first one, once the agent is free. Not while the
 * queue waits for me (`held`: after Stop, or an answer that failed), and not the one I'm changing:
 * the queue waits at it, so the order stays.
 */
export function nextToSend(queue: readonly QueuedMessage[], state: { answering: boolean; held: boolean; editing: string | null }): QueuedMessage | null {
  const first = queue[0];
  if (!first || state.answering || state.held || first.id === state.editing) return null;
  return first;
}
