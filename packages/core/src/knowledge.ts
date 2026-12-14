/**
 * What the agent in the sidebar knows (PLAN.md M30, "What the agent knows"): a short list of
 * sentences about my work and about me, said to the chat agent with every question, after its
 * rules. It's the one memory that isn't a field's: no task, no button, only the list and a
 * switch. I change it on the Memories page or in memories.jsonc; the agent proposes changes to
 * it with `remember`, also by itself when I tell it something that stays true.
 *
 * The fields' rules are said to the chat agent too (`fieldRulesPrompt`), so a title it drafts
 * itself follows what Title's agent keeps in mind.
 *
 * Pure: who changed it and when are given. The rules for its list are the ones every memory's
 * list has (field-agents.ts): nothing twice, no token, nothing dropped to make room.
 */
import { z } from "zod";
import { FIELD_NAMES } from "./drafts/field-edit";
import { changeEntries, FIELD_AGENTS, FIELD_MEMORY_LIMITS, memoryEntrySchema, shownEntries, type FieldAgent, type MemoryAuthor, type StoredMemoryEntry } from "./field-agents";

/** Its name where a memory is named: in memories.jsonc, in a route, and as `remember`'s field. */
export const KNOWLEDGE = "knowledge";
/** What the page and a change's words call it. */
export const KNOWLEDGE_LABEL = "What the agent knows";

/** How much it holds, in characters: it's in the chat's prompt every time, so about 750 tokens at most. A sentence is as long as a field's. */
export const KNOWLEDGE_LIMITS = { entries: 3_000, entry: FIELD_MEMORY_LIMITS.entry, entryCount: 60 } as const;

/** Every memory by its name: what the agent knows, then the fields in their order. */
export const MEMORY_NAMES = [KNOWLEDGE, ...FIELD_NAMES] as const;
export type MemoryName = (typeof MEMORY_NAMES)[number];
export const memoryNameSchema = z.enum(MEMORY_NAMES);

/** What a memory is called: a field's label, or what the agent knows. */
export const memoryLabel = (name: MemoryName): string => (name === KNOWLEDGE ? KNOWLEDGE_LABEL : FIELD_AGENTS[name].label);

/** What memories.jsonc keeps of it. None: nothing yet, and on. */
export interface StoredKnowledge {
  on: boolean;
  entries: StoredMemoryEntry[];
}

/** What the agent knows, as the page and the agent read it. */
export const knowledgeSchema = z.object({
  /** Off: the agent isn't told any of it, and the list waits. */
  on: z.boolean(),
  entries: z.array(memoryEntrySchema),
});
export type Knowledge = z.infer<typeof knowledgeSchema>;

export const knowledgeOf = (stored: StoredKnowledge | null | undefined): Knowledge => ({ on: stored?.on ?? true, entries: shownEntries(stored?.entries ?? []) });

/** PATCH /api/memories/knowledge: what should be different. `entries` is the whole list as it should be. */
export const knowledgeChangeSchema = z
  .strictObject({
    on: z.boolean().optional(),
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
      .max(KNOWLEDGE_LIMITS.entryCount, { error: `The agent knows at most ${KNOWLEDGE_LIMITS.entryCount} things.` })
      .optional(),
  })
  .refine((change) => Object.keys(change).length > 0, { error: "Send what should change: on or entries." });
export type KnowledgeChange = z.infer<typeof knowledgeChangeSchema>;

/** What the agent knows with a change made to it, as memories.jsonc should keep it (null: nothing, and on), or why not in words. */
export function changeKnowledge(stored: StoredKnowledge | null | undefined, change: KnowledgeChange, by: MemoryAuthor, now: Date): { stored: StoredKnowledge | null } | { problem: string } {
  let entries = stored?.entries ?? [];
  if (change.entries) {
    const changed = changeEntries(entries, change.entries, by, now.toISOString(), { room: KNOWLEDGE_LIMITS.entries, whose: KNOWLEDGE_LABEL, memory: KNOWLEDGE_LABEL });
    if ("problem" in changed) return changed;
    entries = changed.entries;
  }
  const on = change.on ?? stored?.on ?? true;
  return { stored: on && entries.length === 0 ? null : { on, entries } };
}

/**
 * The part of the chat agent's prompt that says what it knows, numbered as `remember` numbers
 * them, so it can change or remove one without asking to see the list first. Nothing while
 * it's switched off; while it's empty, one line that says so, so the agent knows the list is there.
 */
export function knowledgePrompt(knowledge: Knowledge): string {
  if (!knowledge.on) return "";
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
export function fieldRulesPrompt(fields: readonly Pick<FieldAgent, "label" | "memory">[], agentsOn: boolean): string {
  if (!agentsOn) return "";
  const withRules = fields.flatMap(({ label, memory }) => (memory?.on && memory.entries.length > 0 ? [{ label, entries: memory.entries }] : []));
  if (withRules.length === 0) return "";
  return `The person's rules for fields. Follow them whenever you write or choose that field's value in a draft:\n${withRules.map(({ label, entries }) => `- ${label}: ${entries.map((entry) => entry.text).join(" ")}`).join("\n")}`;
}
