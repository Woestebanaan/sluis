/**
 * What a message to the agent can start with (PLAN.md section 15, "Agent sidebar", and M29).
 * /clear starts a new conversation: the app does that itself, and the model never sees it. And
 * /name names a skill that's on: the message goes to the agent as any other, with that skill's
 * instructions. The sidebar does both (components/agent-sidebar.tsx), and offers what there is
 * while I type the first word (components/command-offers.tsx).
 */
export type AgentCommand = "clear";

/** The command these words are, if that's all they are, in any case. */
export const agentCommand = (text: string): AgentCommand | null => (text.trim().toLowerCase() === "/clear" ? "clear" : null);

/** Something a message can start with: its name without the /, and what it does. */
export interface Offer {
  name: string;
  words: string;
}

const COMMANDS: readonly Offer[] = [{ name: "clear", words: "Start a new conversation" }];

/** What's offered for the words in the message box: while they're a / and the start of one word, what that can become. Nothing once it's whole and the only one left. */
export function offersFor(text: string, skills: readonly Offer[]): Offer[] {
  const typed = /^\/([a-z0-9-]*)$/i.exec(text)?.[1]?.toLowerCase();
  if (typed === undefined) return [];
  const offers = [...COMMANDS, ...skills].filter((offer) => offer.name.startsWith(typed));
  return offers.length === 1 && offers[0]?.name === typed ? [] : offers;
}

/** The skill a message names: its first word is / and one of these names. */
export function skillNamedIn(text: string, names: readonly string[]): string | null {
  const name = /^\/([a-z0-9-]+)(?=\s|$)/i.exec(text.trim())?.[1]?.toLowerCase();
  return name !== undefined && names.includes(name) ? name : null;
}
