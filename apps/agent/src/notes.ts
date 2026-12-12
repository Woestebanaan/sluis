/**
 * What a question carries besides its words (PLAN.md section 14, "What's on screen", and M30,
 * a conversation about a memory). The chat panel puts it in the question's metadata; the model
 * reads it as one-line notes in front of the question: the memory the conversation is about,
 * then what I had on screen. Each question keeps its own notes, written the same way every
 * time, so the conversation the model sees doesn't change between requests and llama.cpp's
 * cached prefix still matches.
 */
import { memoryTalkSchema, screenContextSchema, withMemoryTalkNote, withScreenNote } from "@planner/core";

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
    if (!screen.success && !memory.success) return message;
    const question = screen.success ? withScreenNote(content, screen.data) : content;
    return { ...message, content: memory.success ? withMemoryTalkNote(question, memory.data) : question };
  });
}
