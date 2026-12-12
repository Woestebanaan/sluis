/**
 * A conversation about a field's memory (PLAN.md M30, "The balloon and the + start a
 * conversation about the memory"): what it's about, as the page and the agent pass it on.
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
import { FIELD_AGENTS, FIELD_MEMORY_LIMITS, fieldNameSchema, type FieldAgent } from "./field-agents";

/** The kind of message the opening words are, in the chat's own terms: one the page shows and the model never gets. */
export const MEMORY_TALK_ACTIVITY = "sluis.memory";

/**
 * What a conversation is about: a field, and what its memory held when this was written.
 * `memory` is null while the field has no agent yet (the +'s conversation).
 */
export const memoryTalkSchema = z.strictObject({
  field: fieldNameSchema,
  memory: z
    .strictObject({
      on: z.boolean(),
      task: z.string().min(1).max(FIELD_MEMORY_LIMITS.task),
      entries: z.array(z.string().min(1).max(FIELD_MEMORY_LIMITS.entry)).max(FIELD_MEMORY_LIMITS.entryCount),
    })
    .nullable(),
});
export type MemoryTalk = z.infer<typeof memoryTalkSchema>;

/** A field's agent as a conversation about it carries it. */
export function memoryTalkOf(agent: Pick<FieldAgent, "field" | "memory">): MemoryTalk {
  const { memory } = agent;
  return { field: agent.field, memory: memory ? { on: memory.on, task: memory.task, entries: memory.entries.map((entry) => entry.text) } : null };
}

/** What the conversation is called, on its line in the sidebar and in the list of earlier ones. */
export const memoryTalkTitle = (field: MemoryTalk["field"]) => `${FIELD_AGENTS[field].label}'s agent`;

/** How much of a task the note says: how it starts. `remember` with action show has all of it. */
const TASK_START = 200;

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const quoted = (text: string, max: number) => JSON.stringify(oneLine(text, max));

/** What the model reads: one line, so it can't be mistaken for the question. The numbers are the ones `remember` takes. */
export function memoryTalkNote(talk: MemoryTalk): string {
  const { label, task: proposed } = FIELD_AGENTS[talk.field];
  const { memory } = talk;
  if (!memory) return `[About giving ${label} an agent (field ${talk.field}): it has none yet. The task proposed for it: ${quoted(proposed, FIELD_MEMORY_LIMITS.task)}]`;
  const rules = memory.entries.length === 0 ? "It keeps nothing in mind yet." : `It keeps in mind: ${memory.entries.map((text, index) => `${index + 1}. ${quoted(text, FIELD_MEMORY_LIMITS.entry)}`).join(" ")}`;
  return `[About ${label}'s agent (field ${talk.field}): it is switched ${memory.on ? "on" : "off"}. Its task starts: ${quoted(memory.task, TASK_START)} ${rules}]`;
}

export function withMemoryTalkNote(question: string, talk: MemoryTalk): string {
  return `${memoryTalkNote(talk)}\n\n${question}`;
}
