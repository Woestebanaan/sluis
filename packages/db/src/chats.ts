/**
 * The chat panel's conversations (PLAN.md section 15). The web app saves the whole
 * conversation after each answer; the newest come first in its history.
 */
import { CHAT_LIMITS, type ChatSummary, type ChatThread, type SaveChatRequest } from "@planner/core";
import { desc, eq } from "drizzle-orm";
import type { Db } from "./client";
import { chatThreads } from "./schema";

const summaryOf = (row: { id: string; title: string; createdAt: Date; updatedAt: Date }): ChatSummary => ({
  id: row.id,
  title: row.title,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** The latest conversations, newest first, without their messages. */
export async function listChats(db: Db, limit: number = CHAT_LIMITS.list): Promise<ChatSummary[]> {
  const rows = await db
    .select({ id: chatThreads.id, title: chatThreads.title, createdAt: chatThreads.createdAt, updatedAt: chatThreads.updatedAt })
    .from(chatThreads)
    .orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id))
    .limit(limit);
  return rows.map(summaryOf);
}

export async function readChat(db: Db, id: string): Promise<ChatThread | null> {
  const [row] = await db.select().from(chatThreads).where(eq(chatThreads.id, id));
  return row ? { ...summaryOf(row), messages: row.messages } : null;
}

/** Stores the conversation as it is now, replacing what was stored under its id. */
export async function saveChat(db: Db, id: string, chat: SaveChatRequest, now: Date): Promise<ChatSummary> {
  const [row] = await db
    .insert(chatThreads)
    .values({ id, title: chat.title, messages: chat.messages, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: chatThreads.id, set: { title: chat.title, messages: chat.messages, updatedAt: now } })
    .returning();
  return summaryOf(row!);
}

/** Whether there was a conversation to delete. */
export async function deleteChat(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(chatThreads).where(eq(chatThreads.id, id)).returning({ id: chatThreads.id });
  return rows.length > 0;
}

/** Deletes every stored conversation, and says how many there were. */
export async function deleteAllChats(db: Db): Promise<number> {
  const rows = await db.delete(chatThreads).returning({ id: chatThreads.id });
  return rows.length;
}
