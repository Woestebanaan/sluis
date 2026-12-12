/**
 * What the rest of the page asks of the agent's sidebar: a question, such as the command
 * menu's "Ask the agent", and a conversation about a field's memory, which the + and the
 * balloon at a field start and Talk about it on the Memories page (PLAN.md M30). The sidebar
 * expands for either and takes it once it's ready: its conversation has loaded, and it isn't
 * answering another question.
 */
import type { FieldName } from "@planner/core";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** `id` tells two questions with the same words apart. */
export interface AgentQuestion {
  id: number;
  text: string;
}

/** A conversation to start about this field's memory. `id` tells two clicks on the same field apart. */
export interface MemoryTalkAsked {
  id: number;
  field: FieldName;
}

interface AskAgent {
  /** The question waiting for the agent's sidebar, if any. */
  question: AgentQuestion | null;
  ask: (text: string) => void;
  /** The sidebar sent it. */
  taken: (id: number) => void;
  /** The conversation about a memory that waits for the sidebar, if any. */
  talk: MemoryTalkAsked | null;
  talkAbout: (field: FieldName) => void;
  /** The sidebar opened it. */
  talkTaken: (id: number) => void;
}

const AskAgentContext = createContext<AskAgent>({ question: null, ask: () => {}, taken: () => {}, talk: null, talkAbout: () => {}, talkTaken: () => {} });

export function AskAgentProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<AgentQuestion | null>(null);
  const [talk, setTalk] = useState<MemoryTalkAsked | null>(null);
  const ask = useCallback((text: string) => setQuestion((previous) => ({ id: (previous?.id ?? 0) + 1, text })), []);
  const taken = useCallback((id: number) => setQuestion((previous) => (previous?.id === id ? null : previous)), []);
  const talkAbout = useCallback((field: FieldName) => setTalk((previous) => ({ id: (previous?.id ?? 0) + 1, field })), []);
  const talkTaken = useCallback((id: number) => setTalk((previous) => (previous?.id === id ? null : previous)), []);
  const value = useMemo(() => ({ question, ask, taken, talk, talkAbout, talkTaken }), [question, ask, taken, talk, talkAbout, talkTaken]);
  return <AskAgentContext.Provider value={value}>{children}</AskAgentContext.Provider>;
}

export const useAskAgent = () => useContext(AskAgentContext);
