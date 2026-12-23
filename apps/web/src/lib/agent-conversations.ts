/**
 * The agent's conversations as the api stores them (PLAN.md section 15): which one this browser
 * opens with, and saving one after each answer, so a reload or another window picks it up.
 * The sidebar shows them (components/agent-sidebar.tsx).
 */
import { chatIdSchema, chatTitle, fieldQuestionTitle, memoryTalkTitle, type ChatMessage, type ChatThread } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { api, ApiError } from "./api";
import { fieldQuestionIn } from "./field-question";
import { talkOf } from "./memory-talk";
import { queryKeys } from "./queries";
import { remembered } from "./remembered";

export const THREAD_KEY = "planner.chat.thread";

const newThreadId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `thread-${Date.now().toString(36)}`);

/** What an error says; anything else thrown, as text. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface Conversation {
  threadId: string;
  messages: UIMessage[];
  /** When its stored copy was saved, by the api's clock. None while it isn't stored. */
  updatedAt?: string;
  /** Started from its message box (/clear): the cursor stays there. */
  focus?: boolean;
}

export const fresh = (): Conversation => ({ threadId: newThreadId(), messages: [] });
export const fromStored = (thread: ChatThread): Conversation => ({ threadId: thread.id, messages: thread.messages as unknown as UIMessage[], updatedAt: thread.updatedAt });

/**
 * The conversation this browser has open, and the newest save of any conversation it had seen
 * then (the api's time, so this window's clock doesn't matter). A bare id is from before.
 */
const chosenSchema = z.object({ id: chatIdSchema, seen: z.string() });
function rememberedChoice(): z.infer<typeof chosenSchema> | null {
  return remembered(
    THREAD_KEY,
    (text) => {
      if (chatIdSchema.safeParse(text).success) return { id: text, seen: "" };
      try {
        return chosenSchema.parse(JSON.parse(text));
      } catch {
        return null;
      }
    },
    null,
  );
}

/**
 * The conversation used last in any window: the newest stored one, unless this browser opened
 * or started one after that was saved. `seen` is the newest save there was. A problem never
 * stops a new conversation.
 */
export async function startingConversation(): Promise<{ conversation: Conversation; seen: string; problem?: string }> {
  const chosen = rememberedChoice();
  try {
    const newest = (await api.chats())[0];
    const seen = newest?.updatedAt ?? "";
    const id = chosen && (!newest || newest.updatedAt <= chosen.seen) ? chosen.id : newest?.id;
    if (!id) return { conversation: fresh(), seen };
    try {
      return { conversation: fromStored(await api.chat(id)), seen };
    } catch (error) {
      // Not saved yet (no question asked), or deleted elsewhere: start it empty.
      if (error instanceof ApiError && error.status === 404) return { conversation: { threadId: id, messages: [] }, seen };
      throw error;
    }
  } catch (error) {
    return { conversation: fresh(), seen: "", problem: `Couldn't load your last conversation. ${errorText(error)}` };
  }
}

export const questionText = (message: UIMessage) => message.parts.map((part) => (part.type === "text" ? part.content : "")).join("");

/**
 * What a conversation is called in the list of earlier ones: its first question, and for one
 * about a field's memory (M30), whose agent it's about in front of that. One a field's agent
 * started with a question is called after the field and the item, with my answer after it.
 */
export function conversationTitle(messages: readonly UIMessage[]): string {
  const first = messages.find((message) => message.role === "user");
  const asked = chatTitle(first ? questionText(first) : "");
  const question = fieldQuestionIn(messages);
  if (question) return chatTitle(`${fieldQuestionTitle(question)}: ${asked}`);
  const talk = talkOf(messages);
  return talk ? chatTitle(`${memoryTalkTitle(talk.field)}: ${asked}`) : asked;
}

/**
 * Saves the conversation once the agent is done answering, one save at a time, in order.
 * What it started with isn't saved again, so opening a conversation doesn't move it up the
 * history; nor is what came from another window (`adopted`). `onSaved` gets the stored copy's
 * time, `onSaving` each save as it starts, and `pending` says whether one is still on its way;
 * `settled` waits for those that are.
 *
 * A save is also the stored copy as this window reads it (the sidebar's query of it) from then
 * on. A new conversation's first read answers that it isn't stored, and that answer stayed
 * until the api's announcement of the save had it read again: when the save's own answer came
 * in first, the sidebar took "not stored" for "deleted elsewhere" and started a new conversation
 * over the one just saved.
 */
export function useSavedConversation(threadId: string, messages: readonly UIMessage[], busy: boolean, onSaved: (updatedAt: string) => void, onSaving: (save: Promise<string | null>) => void) {
  const [problem, setProblem] = useState<string | null>(null);
  const saved = useRef<string | null>(null);
  const queue = useRef<Promise<string | null>>(Promise.resolve(null));
  const inFlight = useRef(0);
  const client = useQueryClient();

  useEffect(() => {
    if (busy) return;
    const json = JSON.stringify(messages);
    if (saved.current === null || messages.length === 0) {
      saved.current = json;
      return;
    }
    if (json === saved.current) return;
    saved.current = json;
    const body = { title: conversationTitle(messages), messages: messages as unknown as ChatMessage[] };
    inFlight.current += 1;
    queue.current = queue.current.then(async () => {
      try {
        // The api tells every open page (chats.changed), this one too, so the history refreshes.
        const stored = await api.saveChat(threadId, body);
        client.setQueryData<ChatThread>([...queryKeys.chats, threadId], { ...stored, messages: body.messages });
        onSaved(stored.updatedAt);
        setProblem(null);
        return stored.updatedAt;
      } catch (error) {
        setProblem(`This conversation isn't saved. ${errorText(error)}`);
        return null;
      } finally {
        inFlight.current -= 1;
      }
    });
    onSaving(queue.current);
  }, [messages, busy, threadId, onSaved, onSaving, client]);

  /** Messages from another window's save: they're stored already. */
  const adopted = useCallback((next: readonly UIMessage[]) => {
    saved.current = JSON.stringify(next);
  }, []);
  const pending = useCallback(() => inFlight.current > 0 || (saved.current !== null && saved.current !== JSON.stringify(messages)), [messages]);
  /** Once every save that's on its way is done. */
  const settled = useCallback(() => queue.current, []);
  return { problem, adopted, pending, settled };
}
