/**
 * What a question carries besides its words (PLAN.md section 14, "What's on screen", and M30,
 * a conversation about a memory or one a field's agent started with a question; M29, a skill I
 * named with /name). The chat panel puts it in the question's metadata; the model reads it as
 * notes in front of the question: the skill's instructions, what the conversation is about, then
 * what I had on screen. Each question keeps
 * its own notes, written the same way every time, so the conversation the model sees doesn't
 * change between requests and llama.cpp's cached prefix still matches.
 */
import { fieldQuestionSchema, memoryTalkSchema, namedSkillSchema, screenContextSchema, withFieldQuestionNote, withMemoryTalkNote, withScreenNote, withSkillNote, type FieldQuestion, type NamedSkill } from "@planner/core";

interface MessageLike {
  role?: unknown;
  content?: unknown;
  metadata?: unknown;
}

/** The skill a question names, when it has one in the shape the chat panel writes. */
const skillOf = (message: unknown): NamedSkill | undefined => {
  const { role, metadata } = message as MessageLike;
  return role === "user" ? namedSkillSchema.safeParse((metadata as { skill?: unknown } | undefined)?.skill).data : undefined;
};

/** The skills named in this conversation, in order: their instructions are in front of those questions. */
export const namedSkillsOf = (messages: readonly unknown[]): NamedSkill[] => messages.flatMap((message) => skillOf(message) ?? []);

/** `skillChars`: the most of a named skill's instructions a question carries. */
export function withQuestionNotes<T>(messages: readonly T[], skillChars: number): T[] {
  return messages.map((message) => {
    const { role, content, metadata } = message as MessageLike;
    if (role !== "user" || typeof content !== "string" || !metadata || typeof metadata !== "object") return message;
    // A note the chat panel didn't write in this shape is left out, not guessed at.
    const screen = screenContextSchema.safeParse((metadata as { screen?: unknown }).screen);
    const memory = memoryTalkSchema.safeParse((metadata as { memory?: unknown }).memory);
    const asked = fieldQuestionSchema.safeParse((metadata as { fieldQuestion?: unknown }).fieldQuestion);
    const skill = skillOf(message);
    if (!screen.success && !memory.success && !asked.success && !skill) return message;
    let question = screen.success ? withScreenNote(content, screen.data) : content;
    // A conversation is about one thing: a field's question, or a memory.
    if (asked.success) question = withFieldQuestionNote(question, asked.data);
    else if (memory.success) question = withMemoryTalkNote(question, memory.data);
    return { ...message, content: skill ? withSkillNote(question, skill, skillChars) : question };
  });
}

/**
 * The question of a field's agent this conversation is about, if it is: what my last message
 * carries. Such a conversation has `suggest_field` and a part of the prompt of its own (app.ts).
 */
export function fieldQuestionOf(messages: readonly unknown[]): FieldQuestion | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, metadata } = messages[index] as MessageLike;
    if (role !== "user") continue;
    const asked = fieldQuestionSchema.safeParse((metadata as { fieldQuestion?: unknown } | undefined)?.fieldQuestion);
    return asked.success ? asked.data : null;
  }
  return null;
}
