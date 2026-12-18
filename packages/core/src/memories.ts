/**
 * Every memory together, as memories.jsonc in the data folder keeps them (PLAN.md M30): what
 * the agent knows (knowledge.ts), and what I changed about each field's agent (field-agents.ts).
 * The file's own shape is memories-file.ts, and what reads, watches and writes it is
 * packages/memories. This is the two as one value, and the way anything gets to them.
 *
 * Pure: types, and putting one memory into the whole.
 */
import { agentServing, fieldAgentOf, fieldAgentsOf, followedRules, type AgentName, type AgentPlace, type FieldAgent, type FieldAgentPress, type StoredFieldMemory } from "./field-agents";
import type { FieldName } from "./drafts/field-edit";
import { KNOWLEDGE, knowledgeOf, type Knowledge, type MemoryName, type StoredKnowledge } from "./knowledge";

export interface StoredMemories {
  /** Null: the agent knows nothing yet, and reads the list when there is one. */
  knowledge: StoredKnowledge | null;
  /** By field, only the ones I changed or defined. */
  fields: Partial<Record<AgentName, StoredFieldMemory>>;
}

export const NO_MEMORIES: StoredMemories = { knowledge: null, fields: {} };

/**
 * How the memories are read and changed, by whatever keeps them: the file's store
 * (packages/memories), or one in memory for a test. `update` is one change at a time: `work`
 * gets the memories as they are, and answers with what they should be (`next`; left out when
 * nothing changes) and with `done`, which runs once that's kept and gives what `update` answers.
 * A change that can't be kept throws, and `done` doesn't run.
 */
export interface MemoriesAccess {
  read(): Promise<StoredMemories>;
  update<T>(work: (stored: StoredMemories) => Promise<MemoriesUpdate<T>> | MemoriesUpdate<T>): Promise<T>;
}

export interface MemoriesUpdate<T> {
  next?: StoredMemories;
  done: () => Promise<T> | T;
}

/**
 * A change memories.jsonc wouldn't take: the file can't be read, or the memory it's about has a
 * mistake in it. Its message says what to do, for me; nothing was written.
 */
export class MemoriesFileError extends Error {
  override name = "MemoriesFileError";
}

/** The whole with one field's memory as given: null takes it out. */
export function withFieldMemory(memories: StoredMemories, field: AgentName, stored: StoredFieldMemory | null): StoredMemories {
  const fields = { ...memories.fields };
  if (stored) fields[field] = stored;
  else delete fields[field];
  return { ...memories, fields };
}

export const withKnowledge = (memories: StoredMemories, knowledge: StoredKnowledge | null): StoredMemories => ({ ...memories, knowledge });

/** Every field with its agent, in the fields' order. */
export const fieldAgentsIn = (memories: StoredMemories): FieldAgent[] => fieldAgentsOf(Object.values(memories.fields));
export const fieldAgentIn = (memories: StoredMemories, field: AgentName): FieldAgent => fieldAgentOf(field, memories.fields[field]);

/** A field's agent as a press of its button reads it: with whether fields have their agents, and the rules of the memories it follows. */
export function fieldAgentPressIn(memories: StoredMemories, field: AgentName, agentsOn: boolean): FieldAgentPress {
  const agent = fieldAgentIn(memories, field);
  return { ...agent, agentsOn, followed: followedRules(agent, fieldAgentsIn(memories)) };
}
/** The agent a press at a place reads: the place's own when it has a memory, else the item's (agentServing). */
export function fieldAgentPressAt(memories: StoredMemories, field: FieldName, place: AgentPlace, agentsOn: boolean): FieldAgentPress {
  return fieldAgentPressIn(memories, agentServing(field, place, (name) => fieldAgentIn(memories, name).memory !== null), agentsOn);
}
export const knowledgeIn = (memories: StoredMemories): Knowledge => knowledgeOf(memories.knowledge);

/** Whether two readings keep the same for a memory: what a change may not touch while the file has a mistake at it. */
export function sameMemory(a: StoredMemories, b: StoredMemories, name: MemoryName): boolean {
  const of = (memories: StoredMemories) => (name === KNOWLEDGE ? memories.knowledge : memories.fields[name]) ?? null;
  return JSON.stringify(of(a)) === JSON.stringify(of(b));
}
