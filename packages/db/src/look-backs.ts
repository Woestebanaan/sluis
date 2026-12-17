/**
 * Looking back at a conversation (PLAN.md M29, step 2; core's look-back.ts), in the database:
 * which conversation wants one by itself, what one is given of it, and how far it was looked at.
 * The agent's process asks for this over the api's agent port (apps/api/src/internal.ts).
 *
 * What a tool answered stays here: conversationSaid leaves it out before anything goes to the
 * agent. With the conversation goes what was proposed in it before, also what I chose not to
 * save, and what waits for my click from anywhere, so nothing is proposed twice.
 */
import {
  conversationSaid,
  JOB_QUEUES,
  LOOK_BACK_AFTER_MS,
  LOOK_BACK_WITHIN_MS,
  MEMORY_CHANGES_WAITING_MAX,
  memoryOpWords,
  SKILL_CHANGES_WAITING_MAX,
  skillOpTitle,
  worthLookingBack,
  type LookBack,
} from "@planner/core";
import { and, asc, eq, gt, inArray, isNull, lt, lte, or } from "drizzle-orm";
import type { Db } from "./client";
import { chatThreads, jobRuns, memoryChanges, skillChanges } from "./schema";

/** A scan of one item or of all: the jobs that ask the chat model something. */
const AT_THE_MODEL = [JOB_QUEUES.scanItem, JOB_QUEUES.scanAll];

/** Whether a scan is at the model now. The questions and presses are the agent's own to know. */
export async function scanRunning(db: Db): Promise<boolean> {
  const [run] = await db
    .select({ id: jobRuns.id })
    .from(jobRuns)
    .where(and(inArray(jobRuns.queue, AT_THE_MODEL), isNull(jobRuns.finishedAt)))
    .limit(1);
  return run !== undefined;
}

/**
 * The conversation that wants a look back by itself, the one that waits longest: nobody wrote in
 * it for ten minutes, and what's new in it is worth one. One that isn't is noted, so it isn't
 * read again until something is added. None while as many proposals wait as can: there'd be no
 * room for another.
 */
export async function lookBackDue(db: Db, now: Date): Promise<string | null> {
  const waiting = await Promise.all([db.$count(memoryChanges, eq(memoryChanges.status, "waiting")), db.$count(skillChanges, eq(skillChanges.status, "waiting"))]);
  if (waiting[0] >= MEMORY_CHANGES_WAITING_MAX || waiting[1] >= SKILL_CHANGES_WAITING_MAX) return null;
  for (;;) {
    const [thread] = await db
      .select()
      .from(chatThreads)
      .where(
        and(
          gt(chatThreads.updatedAt, new Date(now.getTime() - LOOK_BACK_WITHIN_MS)),
          lte(chatThreads.updatedAt, new Date(now.getTime() - LOOK_BACK_AFTER_MS)),
          or(isNull(chatThreads.lookedAt), lt(chatThreads.lookedAt, chatThreads.updatedAt)),
        ),
      )
      .orderBy(asc(chatThreads.updatedAt), asc(chatThreads.id))
      .limit(1);
    if (!thread) return null;
    if (worthLookingBack(thread.messages, thread.lookedTo)) return thread.id;
    // As it was read: something I wrote in it meanwhile isn't looked at yet.
    await db
      .update(chatThreads)
      .set({ lookedAt: now })
      .where(and(eq(chatThreads.id, thread.id), eq(chatThreads.updatedAt, thread.updatedAt)));
  }
}

const STATUS = { waiting: "waits for the person", saved: "saved", dropped: "the person didn't save it" } as const;

/** A conversation as a look back reads it, or null when there's none. `all`: whatever was looked at before, since I asked for it. `said` is empty when there's nothing to look at. */
export async function readLookBack(db: Db, id: string, { maxChars, all }: { maxChars: number; all: boolean }): Promise<LookBack | null> {
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, id));
  const last = thread?.messages.at(-1);
  if (!thread || !last) return null;
  const [memories, skills] = await Promise.all([
    db
      .select()
      .from(memoryChanges)
      .where(or(eq(memoryChanges.threadId, id), eq(memoryChanges.status, "waiting")))
      .orderBy(asc(memoryChanges.createdAt), asc(memoryChanges.id)),
    db
      .select()
      .from(skillChanges)
      .where(or(eq(skillChanges.threadId, id), eq(skillChanges.status, "waiting")))
      .orderBy(asc(skillChanges.createdAt), asc(skillChanges.id)),
  ]);
  return {
    threadId: thread.id,
    title: thread.title,
    said: conversationSaid(thread.messages, { lookedTo: all ? null : thread.lookedTo, maxChars }),
    to: last.id,
    proposed: [
      ...memories.map((change) => `${memoryOpWords(change.field, change.op)} (${STATUS[change.status]})`),
      ...skills.map((change) => `${skillOpTitle(change.name, change.op)}${change.op.op === "new" ? `: ${change.op.description}` : ""} (${STATUS[change.status]})`),
    ],
  };
}

/** A look back read the conversation up to this message. What was added meanwhile is new to the next one, so the conversation goes on wanting one. */
export async function noteLookedBack(db: Db, id: string, to: string, now: Date): Promise<void> {
  const [thread] = await db.select({ messages: chatThreads.messages }).from(chatThreads).where(eq(chatThreads.id, id));
  if (!thread) return;
  await db
    .update(chatThreads)
    .set({ lookedTo: to, ...(thread.messages.at(-1)?.id === to ? { lookedAt: now } : {}) })
    .where(eq(chatThreads.id, id));
}
