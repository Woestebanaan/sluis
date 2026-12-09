/**
 * What I can type to the agent that the app does itself, without asking the model (PLAN.md
 * section 15, "Agent sidebar"): /clear starts a new conversation. The sidebar does it
 * (components/agent-sidebar.tsx).
 */
export type AgentCommand = "clear";

/** The command these words are, if that's all they are, in any case. */
export const agentCommand = (text: string): AgentCommand | null => (text.trim().toLowerCase() === "/clear" ? "clear" : null);
