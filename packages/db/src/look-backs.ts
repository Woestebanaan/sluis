/**
 * Looking back at a conversation (PLAN.md M29, step 2; core's look-back.ts), in the database:
 * what a look back is given of one. The agent's process asks for this over the api's agent port
 * (apps/api/src/internal.ts), when I typed /learn.
 *
 * What a tool answered stays here: conversationSaid leaves it out before anything goes to the
 * agent. With the conversation goes what was proposed before, so nothing is proposed twice: what
 * was proposed in it, what waits for my click from anywhere, and the last few I chose not to save
 * from anywhere, since what I refused in one conversation I don't want from the next.
 */
import { conversationSaid, memoryOpWords, skillOpTitle, type LookBack } from "@planner/core";
import { and, asc, desc, eq, isNull, ne, or } from "drizzle-orm";
import type { Db } from "./client";
import { chatThreads, memoryChanges, skillChanges } from "./schema";

/** How many of what I didn't save elsewhere are named, the newest, of memories and of skills each. */
const DROPPED_NAMED = 10;

const STATUS = { waiting: "waits for the person", saved: "saved", dropped: "the person didn't save it" } as const;

/** A conversation as a look back reads it, at most `maxChars` of it, or null when there's none. `said` is empty when there's nothing to look at. */
export async function readLookBack(db: Db, id: string, maxChars: number): Promise<LookBack | null> {
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, id));
  if (!thread || thread.messages.length === 0) return null;
  const [memories, droppedMemories, skills, droppedSkills] = await Promise.all([
    db
      .select()
      .from(memoryChanges)
      .where(or(eq(memoryChanges.threadId, id), eq(memoryChanges.status, "waiting")))
      .orderBy(asc(memoryChanges.createdAt), asc(memoryChanges.id)),
    db
      .select()
      .from(memoryChanges)
      // From elsewhere: this conversation's own are in the list above. One proposed outside a conversation has none.
      .where(and(eq(memoryChanges.status, "dropped"), or(ne(memoryChanges.threadId, id), isNull(memoryChanges.threadId))))
      .orderBy(desc(memoryChanges.decidedAt), desc(memoryChanges.id))
      .limit(DROPPED_NAMED),
    db
      .select()
      .from(skillChanges)
      .where(or(eq(skillChanges.threadId, id), eq(skillChanges.status, "waiting")))
      .orderBy(asc(skillChanges.createdAt), asc(skillChanges.id)),
    db
      .select()
      .from(skillChanges)
      .where(and(eq(skillChanges.status, "dropped"), or(ne(skillChanges.threadId, id), isNull(skillChanges.threadId))))
      .orderBy(desc(skillChanges.decidedAt), desc(skillChanges.id))
      .limit(DROPPED_NAMED),
  ]);
  return {
    threadId: thread.id,
    title: thread.title,
    said: conversationSaid(thread.messages, maxChars),
    proposed: [
      ...[...memories, ...droppedMemories.reverse()].map((change) => `${memoryOpWords(change.field, change.op)} (${STATUS[change.status]})`),
      ...[...skills, ...droppedSkills.reverse()].map((change) => `${skillOpTitle(change.name, change.op)}${change.op.op === "new" ? `: ${change.op.description}` : ""} (${STATUS[change.status]})`),
    ],
  };
}
