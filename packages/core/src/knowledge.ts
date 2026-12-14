/**
 * The general knowledge (PLAN.md M30, "General knowledge"): what the agent in the sidebar knows,
 * a short list of sentences about my work and about me, said to the chat agent with every
 * question, after its rules. It's the one memory that isn't a field's: no task, no button, only
 * the list. I change it on the Memories page or in memories.jsonc; the agent proposes changes to
 * it with `remember`, also by itself when I tell it something that stays true. Whether the agent
 * reads it is a setting, General knowledge (Settings, under AI, Memories), which only I change:
 * the file has no switch for it, and `remember` none either.
 *
 * The fields' rules are said to the chat agent too (`fieldRulesPrompt`), so a title it drafts
 * itself follows what Title's agent keeps in mind.
 *
 * Pure: who changed it and when are given. The rules for its list are the ones every memory's
 * list has (field-agents.ts): nothing twice, no token, nothing dropped to make room.
 */
import { z } from "zod";
import { AGENT_NAMES, changeEntries, FIELD_AGENTS, FIELD_MEMORY_LIMITS, followedRules, memoryEntrySchema, rulesKept, shownEntries, type FieldAgent, type MemoryAuthor, type StoredMemoryEntry } from "./field-agents";

/** Its name where a memory is named: in memories.jsonc, in a route, and as `remember`'s field. */
export const KNOWLEDGE = "knowledge";
/** What the page and a change's words call it. */
export const KNOWLEDGE_LABEL = "General knowledge";

/** How much it holds, in characters: it's in the chat's prompt every time, so about 750 tokens at most. A sentence is as long as a field's. */
export const KNOWLEDGE_LIMITS = { entries: 3_000, entry: FIELD_MEMORY_LIMITS.entry, entryCount: 60 } as const;

/** Every memory by its name: the general knowledge, then the fields' agents in their order. */
export const MEMORY_NAMES = [KNOWLEDGE, ...AGENT_NAMES] as const;
export type MemoryName = (typeof MEMORY_NAMES)[number];
export const memoryNameSchema = z.enum(MEMORY_NAMES);

/** What a memory is called: a field's label, or what the agent knows. */
export const memoryLabel = (name: MemoryName): string => (name === KNOWLEDGE ? KNOWLEDGE_LABEL : FIELD_AGENTS[name].label);

/** What memories.jsonc keeps of it. None: nothing yet. */
export interface StoredKnowledge {
  entries: StoredMemoryEntry[];
}

/** The general knowledge, as the page and the agent read it. Whether it's read is the setting's to say. */
export const knowledgeSchema = z.object({
  entries: z.array(memoryEntrySchema),
});
export type Knowledge = z.infer<typeof knowledgeSchema>;

export const knowledgeOf = (stored: StoredKnowledge | null | undefined): Knowledge => ({ entries: shownEntries(stored?.entries ?? []) });

/** PATCH /api/memories/knowledge: the whole list as it should be. */
export const knowledgeChangeSchema = z.strictObject({
  entries: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(64).optional(),
          text: z
            .string()
            .trim()
            .min(1, { error: "Something to know can't be empty." })
            .max(KNOWLEDGE_LIMITS.entry, { error: `One thing to know is at most ${KNOWLEDGE_LIMITS.entry} characters.` }),
        }),
      )
      .max(KNOWLEDGE_LIMITS.entryCount, { error: `The agent knows at most ${KNOWLEDGE_LIMITS.entryCount} things.` }),
});
export type KnowledgeChange = z.infer<typeof knowledgeChangeSchema>;

/** The general knowledge with a change made to it, as memories.jsonc should keep it (null: nothing), or why not in words. */
export function changeKnowledge(stored: StoredKnowledge | null | undefined, change: KnowledgeChange, by: MemoryAuthor, now: Date): { stored: StoredKnowledge | null } | { problem: string } {
  const changed = changeEntries(stored?.entries ?? [], change.entries, by, now.toISOString(), { room: KNOWLEDGE_LIMITS.entries, whose: KNOWLEDGE_LABEL, memory: KNOWLEDGE_LABEL });
  if ("problem" in changed) return changed;
  return { stored: changed.entries.length === 0 ? null : { entries: changed.entries } };
}

/**
 * The part of the chat agent's prompt that says what it knows, numbered as `remember` numbers
 * them, so it can change or remove one without asking to see the list first. Nothing while
 * the setting General knowledge is off; while it's empty, one line that says so, so the agent
 * knows the list is there.
 */
export function knowledgePrompt(knowledge: Knowledge, on: boolean): string {
  if (!on) return "";
  if (knowledge.entries.length === 0) return "What you know about the person and their work, from earlier conversations: nothing yet.";
  return `What you know about the person and their work, from earlier conversations and from what they wrote down for you. Go by it; where it differs from what a tool shows now, say so:\n${knowledge.entries
    .map((entry, index) => `${index + 1}. ${entry.text}`)
    .join("\n")}`;
}

/**
 * The part that says what the fields' agents keep in mind: the rules I gave for a field hold
 * for the chat agent too when it writes or chooses that field's value in a draft. Only fields
 * whose agent is on and keeps something in mind; nothing when none does, or field agents are off.
 */
export function fieldRulesPrompt(fields: readonly FieldAgent[], agentsOn: boolean): string {
  if (!agentsOn) return "";
  // A work item's fields: the New item dialog's agents write in that dialog alone. A field's rules are those it follows and its own.
  const withRules = fields.flatMap((agent) => {
    const entries = agent.memory?.on && agent.place === "item" ? rulesKept(agent.memory, followedRules(agent, fields)) : [];
    return entries.length > 0 ? [{ label: agent.label, entries }] : [];
  });
  if (withRules.length === 0) return "";
  return `The rules for fields, the person's and those sluis starts them with. Follow them whenever you write or choose that field's value in a draft:\n${withRules.map(({ label, entries }) => `- ${label}: ${entries.map((entry) => entry.text).join(" ")}`).join("\n")}`;
}
