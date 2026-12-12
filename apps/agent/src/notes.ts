/**
 * What a question carries besides its words (PLAN.md section 14, "What's on screen", and M30,
 * a conversation about a memory or one a field's agent started with a question). The chat
 * panel puts it in the question's metadata; the model reads it as one-line notes in front of
 * the question: what the conversation is about, then what I had on screen. Each question keeps
 * its own notes, written the same way every time, so the conversation the model sees doesn't
 * change between requests and llama.cpp's cached prefix still matches.
 */
import { fieldQuestionSchema, memoryTalkSchema, screenContextSchema, withFieldQuestionNote, withMemoryTalkNote, withScreenNote, type FieldQuestion } from "@planner/core";

interface MessageLike {
  role?: unknown;
  content?: unknown;
  metadata?: unknown;
}

export function withQuestionNotes<T>(messages: readonly T[]): T[] {
  return messages.map((message) => {
    const { role, content, metadata } = message as MessageLike;
    if (role !== "user" || typeof content !== "string" || !metadata || typeof metadata !== "object") return message;
    // A note the chat panel didn't write in this shape is left out, not guessed at.
    const screen = screenContextSchema.safeParse((metadata as { screen?: unknown }).screen);
    const memory = memoryTalkSchema.safeParse((metadata as { memory?: unknown }).memory);
    const asked = fieldQuestionSchema.safeParse((metadata as { fieldQuestion?: unknown }).fieldQuestion);
    if (!screen.success && !memory.success && !asked.success) return message;
    const question = screen.success ? withScreenNote(content, screen.data) : content;
    // A conversation is about one thing: a field's question, or a memory.
    if (asked.success) return { ...message, content: withFieldQuestionNote(question, asked.data) };
    return { ...message, content: memory.success ? withMemoryTalkNote(question, memory.data) : question };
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
