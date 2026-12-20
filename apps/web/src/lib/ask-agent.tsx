/**
 * What the rest of the page asks of the agent's sidebar: a question, such as the command
 * menu's "Ask the agent"; a conversation about a field's memory, which the + and the balloon
 * at a field start and Talk about it on the Memories page; and a conversation a field's agent
 * starts with a question, when its button was pressed and it can't do its task (PLAN.md M30);
 * and an earlier conversation, the one a proposal is from (M29). The start page asks for the
 * sidebar alone, with nothing to send (`showAgent`).
 * The sidebar expands for each and takes it once it's ready: its conversation has loaded, and
 * it isn't answering another question.
 *
 * And the way back: what the chat agent hands a field in such a conversation (`suggest_field`)
 * waits here, in this window, until that field of that item shows it (useHandedSuggestion).
 */
import type { FieldName, FieldQuestion, FieldSuggestion, MemoryName } from "@planner/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/** `id` tells two questions with the same words apart. */
export interface AgentQuestion {
  id: number;
  text: string;
}

/** A conversation to start about this memory: a field's, or what the agent knows. `id` tells two clicks on the same one apart. */
export interface MemoryTalkAsked {
  id: number;
  field: MemoryName;
}

/** A conversation to start with what a field's agent asked. `id` tells two questions at the same field apart. */
export interface FieldQuestionAsked {
  id: number;
  asked: FieldQuestion;
}

/** An earlier conversation to open. `id` tells two clicks on the same one apart. */
export interface EarlierAsked {
  id: number;
  threadId: string;
}

interface AskAgent {
  /** The question waiting for the agent's sidebar, if any. */
  question: AgentQuestion | null;
  ask: (text: string) => void;
  /** The sidebar sent it. */
  taken: (id: number) => void;
  /** The conversation about a memory that waits for the sidebar, if any. */
  talk: MemoryTalkAsked | null;
  talkAbout: (field: MemoryName) => void;
  /** The sidebar opened it. */
  talkTaken: (id: number) => void;
  /** The question of a field's agent that waits for the sidebar, if any. */
  fieldQuestion: FieldQuestionAsked | null;
  askFieldQuestion: (asked: FieldQuestion) => void;
  /** The sidebar opened its conversation. */
  fieldQuestionTaken: (id: number) => void;
  /** An earlier conversation that waits for the sidebar, if any: the one a proposal is from (PLAN.md M29). */
  earlier: EarlierAsked | null;
  openConversation: (threadId: string) => void;
  /** The sidebar opened it. */
  earlierTaken: (id: number) => void;
  /** Counts the times the sidebar was asked for by itself: the start page's row. */
  shown: number;
  showAgent: () => void;
}

const AskAgentContext = createContext<AskAgent>({
  question: null,
  ask: () => {},
  taken: () => {},
  talk: null,
  talkAbout: () => {},
  talkTaken: () => {},
  fieldQuestion: null,
  askFieldQuestion: () => {},
  fieldQuestionTaken: () => {},
  earlier: null,
  openConversation: () => {},
  earlierTaken: () => {},
  shown: 0,
  showAgent: () => {},
});

/** What was handed to the fields and not shown yet, by item and field. A context of its own: only the fields it's for look. */
interface Handed {
  waiting: ReadonlyMap<string, FieldSuggestion>;
  hand: (suggestion: FieldSuggestion) => void;
  take: (key: string) => void;
}
const HandedContext = createContext<Handed>({ waiting: new Map(), hand: () => {}, take: () => {} });
const handedKey = (itemId: string, field: FieldName) => `${itemId}\n${field}`;

export function AskAgentProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<AgentQuestion | null>(null);
  const [talk, setTalk] = useState<MemoryTalkAsked | null>(null);
  const ask = useCallback((text: string) => setQuestion((previous) => ({ id: (previous?.id ?? 0) + 1, text })), []);
  const taken = useCallback((id: number) => setQuestion((previous) => (previous?.id === id ? null : previous)), []);
  const talkAbout = useCallback((field: MemoryName) => setTalk((previous) => ({ id: (previous?.id ?? 0) + 1, field })), []);
  const talkTaken = useCallback((id: number) => setTalk((previous) => (previous?.id === id ? null : previous)), []);
  const [fieldQuestion, setFieldQuestion] = useState<FieldQuestionAsked | null>(null);
  const askFieldQuestion = useCallback((asked: FieldQuestion) => setFieldQuestion((previous) => ({ id: (previous?.id ?? 0) + 1, asked })), []);
  const fieldQuestionTaken = useCallback((id: number) => setFieldQuestion((previous) => (previous?.id === id ? null : previous)), []);
  const [earlier, setEarlier] = useState<EarlierAsked | null>(null);
  const openConversation = useCallback((threadId: string) => setEarlier((previous) => ({ id: (previous?.id ?? 0) + 1, threadId })), []);
  const earlierTaken = useCallback((id: number) => setEarlier((previous) => (previous?.id === id ? null : previous)), []);
  const [shown, setShown] = useState(0);
  const showAgent = useCallback(() => setShown((times) => times + 1), []);
  const value = useMemo(
    () => ({ question, ask, taken, talk, talkAbout, talkTaken, fieldQuestion, askFieldQuestion, fieldQuestionTaken, earlier, openConversation, earlierTaken, shown, showAgent }),
    [question, ask, taken, talk, talkAbout, talkTaken, fieldQuestion, askFieldQuestion, fieldQuestionTaken, earlier, openConversation, earlierTaken, shown, showAgent],
  );

  const [waiting, setWaiting] = useState<ReadonlyMap<string, FieldSuggestion>>(new Map());
  // The newest one for a field counts: an earlier one it hasn't shown yet is replaced.
  const hand = useCallback((suggestion: FieldSuggestion) => setWaiting((was) => new Map(was).set(handedKey(suggestion.itemId, suggestion.field), suggestion)), []);
  const take = useCallback(
    (key: string) =>
      setWaiting((was) => {
        if (!was.has(key)) return was;
        const next = new Map(was);
        next.delete(key);
        return next;
      }),
    [],
  );
  const handed = useMemo(() => ({ waiting, hand, take }), [waiting, hand, take]);

  return (
    <AskAgentContext.Provider value={value}>
      <HandedContext.Provider value={handed}>{children}</HandedContext.Provider>
    </AskAgentContext.Provider>
  );
}

export const useAskAgent = () => useContext(AskAgentContext);

/** Hands a field what the chat agent suggested for it: the sidebar's, as its tool answers. */
export const useHandToField = () => useContext(HandedContext).hand;

/**
 * What the chat agent handed this field of this item, once: `show` gets it when it comes in, or
 * when the field shows after it came in (the details opened on that item later), and it's taken
 * off the list.
 */
export function useHandedSuggestion(itemId: string | undefined, field: FieldName | undefined, show: (suggestion: FieldSuggestion) => void) {
  const { waiting, take } = useContext(HandedContext);
  const key = itemId && field ? handedKey(itemId, field) : undefined;
  const suggestion = key ? waiting.get(key) : undefined;
  useEffect(() => {
    if (!key || !suggestion) return;
    take(key);
    show(suggestion);
    // `show` is this render's: only a suggestion that came in runs it.
  }, [key, suggestion, take]);
}
