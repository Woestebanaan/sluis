/**
 * Questions for the agent from elsewhere on the page, such as the command menu's "Ask the
 * agent". The agent's sidebar expands for one and sends it once it's ready: its
 * conversation has loaded, and it isn't answering another question.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** `id` tells two questions with the same words apart. */
export interface AgentQuestion {
  id: number;
  text: string;
}

interface AskAgent {
  /** The question waiting for the agent's sidebar, if any. */
  question: AgentQuestion | null;
  ask: (text: string) => void;
  /** The sidebar sent it. */
  taken: (id: number) => void;
}

const AskAgentContext = createContext<AskAgent>({ question: null, ask: () => {}, taken: () => {} });

export function AskAgentProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<AgentQuestion | null>(null);
  const ask = useCallback((text: string) => setQuestion((previous) => ({ id: (previous?.id ?? 0) + 1, text })), []);
  const taken = useCallback((id: number) => setQuestion((previous) => (previous?.id === id ? null : previous)), []);
  const value = useMemo(() => ({ question, ask, taken }), [question, ask, taken]);
  return <AskAgentContext.Provider value={value}>{children}</AskAgentContext.Provider>;
}

export const useAskAgent = () => useContext(AskAgentContext);
