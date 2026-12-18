/**
 * A conversation about a memory (PLAN.md M30, "The balloon and the + start a conversation
 * about the memory"): what it's about, as the page and the agent pass it on. A field's memory,
 * or what the agent itself knows (Talk about it on the Memories page).
 *
 * The conversation opens with words the page writes from the memory, without a model call.
 * They're kept in the conversation as a message of the page's own (`MEMORY_TALK_ACTIVITY`),
 * which the chat never sends to the model. What the model is told is a one-line note in front
 * of each question, as it's told what's on screen (chat.ts): the field, whether its agent is
 * on, how its task starts, and what it keeps in mind, numbered as `remember` numbers them.
 * Each question keeps the note it was asked with, so the conversation the model sees doesn't
 * change between requests.
 *
 * Pure: the memory is given.
 */
import { z } from "zod";
import { agentNameSchema, FIELD_AGENTS, FIELD_MEMORY_LIMITS, type FieldAgent } from "./field-agents";
import { KNOWLEDGE, KNOWLEDGE_LABEL, KNOWLEDGE_LIMITS, type Knowledge } from "./knowledge";

/** The kind of message the opening words are, in the chat's own terms: one the page shows and the model never gets. */
export const MEMORY_TALK_ACTIVITY = "sluis.memory";

/**
 * What a conversation is about: a field, and what its memory held when this was written.
 * `memory` is null while the field has no agent yet (the +'s conversation).
 */
const fieldTalkSchema = z.strictObject({
  field: agentNameSchema,
  memory: z
    .strictObject({
      on: z.boolean(),
      task: z.string().min(1).max(FIELD_MEMORY_LIMITS.task),
      entries: z.array(z.string().min(1).max(FIELD_MEMORY_LIMITS.entry)).max(FIELD_MEMORY_LIMITS.entryCount),
    })
    .nullable(),
});
export type FieldMemoryTalk = z.infer<typeof fieldTalkSchema>;

/** One about what the agent knows: the list as it was, and whether the agent reads it. */
const knowledgeTalkSchema = z.strictObject({
  field: z.literal(KNOWLEDGE),
  memory: z.strictObject({ on: z.boolean(), entries: z.array(z.string().min(1).max(KNOWLEDGE_LIMITS.entry)).max(KNOWLEDGE_LIMITS.entryCount) }),
});

export const memoryTalkSchema = z.union([fieldTalkSchema, knowledgeTalkSchema]);
export type MemoryTalk = z.infer<typeof memoryTalkSchema>;

/** A field's agent as a conversation about it carries it. */
export function memoryTalkOf(agent: Pick<FieldAgent, "field" | "memory">): FieldMemoryTalk {
  const { memory } = agent;
  return { field: agent.field, memory: memory ? { on: memory.on, task: memory.task, entries: memory.entries.map((entry) => entry.text) } : null };
}

/** The general knowledge as a conversation about it carries it, with whether the setting has the agent read it. */
export const knowledgeTalkOf = (knowledge: Knowledge, on: boolean): MemoryTalk => ({ field: KNOWLEDGE, memory: { on, entries: knowledge.entries.map((entry) => entry.text) } });

/** What the conversation is called, on its line in the sidebar and in the list of earlier ones. */
export const memoryTalkTitle = (field: MemoryTalk["field"]) => (field === KNOWLEDGE ? KNOWLEDGE_LABEL : `${FIELD_AGENTS[field].label}'s agent`);

/** How much of a task the note says: how it starts. `remember` with action show has all of it. */
const TASK_START = 200;

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const quoted = (text: string, max: number) => JSON.stringify(oneLine(text, max));

/** What the model reads: one line, so it can't be mistaken for the question. The numbers are the ones `remember` takes. */
export function memoryTalkNote(talk: MemoryTalk): string {
  if (talk.field === KNOWLEDGE) {
    const { on, entries } = talk.memory;
    const known = entries.length === 0 ? "You know nothing yet." : `You know: ${entries.map((text, index) => `${index + 1}. ${quoted(text, KNOWLEDGE_LIMITS.entry)}`).join(" ")}`;
    return `[About what you know (field ${KNOWLEDGE}): it is switched ${on ? "on" : "off"}. ${known}]`;
  }
  const { label, task: proposed } = FIELD_AGENTS[talk.field];
  const { memory } = talk;
  if (!memory) return `[About giving ${label} an agent (field ${talk.field}): it has none yet. The task proposed for it: ${quoted(proposed, FIELD_MEMORY_LIMITS.task)}]`;
  const rules = memory.entries.length === 0 ? "It keeps nothing in mind yet." : `It keeps in mind: ${memory.entries.map((text, index) => `${index + 1}. ${quoted(text, FIELD_MEMORY_LIMITS.entry)}`).join(" ")}`;
  return `[About ${label}'s agent (field ${talk.field}): it is switched ${memory.on ? "on" : "off"}. Its task starts: ${quoted(memory.task, TASK_START)} ${rules}]`;
}

export function withMemoryTalkNote(question: string, talk: MemoryTalk): string {
  return `${memoryTalkNote(talk)}\n\n${question}`;
}
