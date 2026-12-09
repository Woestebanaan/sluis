/**
 * What I had on screen when I asked (PLAN.md section 14, "What's on screen"). The chat
 * panel puts it in the question's metadata; the model reads it as a one-line note in
 * front of the question. Each question keeps its own note, written the same way every
 * time, so the conversation the model sees doesn't change between requests and
 * llama.cpp's cached prefix still matches.
 */
import { screenContextSchema, withScreenNote } from "@planner/core";

interface MessageLike {
  role?: unknown;
  content?: unknown;
  metadata?: unknown;
}

export function withScreenNotes<T>(messages: readonly T[]): T[] {
  return messages.map((message) => {
    const { role, content, metadata } = message as MessageLike;
    if (role !== "user" || typeof content !== "string" || !metadata || typeof metadata !== "object") return message;
    // A note the chat panel didn't write in this shape is left out, not guessed at.
    const screen = screenContextSchema.safeParse((metadata as { screen?: unknown }).screen);
    return screen.success ? { ...message, content: withScreenNote(content, screen.data) } : message;
  });
}
