/**
 * Reading and changing one memory (PLAN.md M30): a field's agent with its memory, or what the
 * agent knows. The rules are core's (field-agents.ts, knowledge.ts); this puts a change through
 * whatever keeps the memories, one at a time, so two changes at once don't lose each other's
 * sentences: the file's store (store.ts), or one in memory for a test.
 *
 * The api's public port changes them for me (memories-routes.ts), and the agent's port reads
 * them (internal.ts). The agent's changes, which wait for my click, are the database's
 * (packages/db/src/memory-changes.ts).
 */
import {
  changeFieldMemory,
  changeKnowledge,
  fieldAgentIn,
  fieldAgentsIn,
  knowledgeIn,
  knowledgeOf,
  fieldAgentOf,
  withFieldMemory,
  withKnowledge,
  type FieldAgent,
  type FieldMemoryChange,
  type AgentName,
  type Knowledge,
  type KnowledgeChange,
  type MemoriesAccess,
  type MemoryAuthor,
} from "@planner/core";

/** Every field of a work item with its agent: its memory where it has one, kept or as sluis comes with it. */
export const listFieldAgents = async (memories: MemoriesAccess): Promise<FieldAgent[]> => fieldAgentsIn(await memories.read());

export const readFieldAgent = async (memories: MemoriesAccess, field: AgentName): Promise<FieldAgent> => fieldAgentIn(await memories.read(), field);

export const readKnowledge = async (memories: MemoriesAccess): Promise<Knowledge> => knowledgeIn(await memories.read());

/** Changes a field's memory, or defines it: the field's agent after it, or why not in words. */
export function saveFieldMemory(memories: MemoriesAccess, field: AgentName, change: FieldMemoryChange, by: MemoryAuthor, now: Date): Promise<{ agent: FieldAgent } | { problem: string }> {
  return memories.update<{ agent: FieldAgent } | { problem: string }>((stored) => {
    const changed = changeFieldMemory(field, stored.fields[field], change, by, now);
    if ("problem" in changed) return { done: () => changed };
    return { next: withFieldMemory(stored, field, changed.stored), done: () => ({ agent: fieldAgentOf(field, changed.stored) }) };
  });
}

/**
 * Takes away what's kept for a field: its memory is gone, or, for a field sluis comes with a
 * memory for, back to how it came. Whether there was anything to take away.
 */
export function removeFieldMemory(memories: MemoriesAccess, field: AgentName): Promise<boolean> {
  return memories.update<boolean>((stored) => (stored.fields[field] ? { next: withFieldMemory(stored, field, null), done: () => true } : { done: () => false }));
}

/** Changes what the agent knows: the list after it, or why not in words. */
export function saveKnowledge(memories: MemoriesAccess, change: KnowledgeChange, by: MemoryAuthor, now: Date): Promise<{ knowledge: Knowledge } | { problem: string }> {
  return memories.update<{ knowledge: Knowledge } | { problem: string }>((stored) => {
    const changed = changeKnowledge(stored.knowledge, change, by, now);
    if ("problem" in changed) return { done: () => changed };
    return { next: withKnowledge(stored, changed.stored), done: () => ({ knowledge: knowledgeOf(changed.stored) }) };
  });
}
