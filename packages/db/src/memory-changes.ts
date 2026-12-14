/**
 * The changes the chat agent proposes to a memory with `remember` (PLAN.md M30; core's
 * memory-changes.ts), in the database: each is kept as it was shown and waits, and the memory
 * changes when I save it, as the agent's. While I've switched asking off, a proposal is saved
 * at once and kept as saved, and wants looking at until I say I saw it.
 *
 * The memories themselves aren't here: they're in memories.jsonc in the data folder
 * (packages/memories), reached through `memories`. A change is tried on them as they are, the
 * file is written first, and the row says what happened only once that held. The api's public
 * port saves and drops for me (memories-routes.ts); the agent's port only proposes.
 */
import {
  applyMemoryOp,
  fieldAgentIn,
  KNOWLEDGE,
  knowledgeIn,
  MEMORY_CHANGES_WAITING_MAX,
  memoryLabel,
  memoryOpPreview,
  memoryOpWords,
  resolveMemoryProposal,
  type FieldAgent,
  type Knowledge,
  type MemoriesAccess,
  type MemoryChange,
  type MemoryName,
  type MemoryProposalRequest,
  fieldNameSchema,
  type StoredMemories,
} from "@planner/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "./client";
import { memoryChanges } from "./schema";

type ChangeRow = typeof memoryChanges.$inferSelect;

/** A change's fields in one order, so two that say the same compare the same: the database hands jsonb back in its own. */
const sorted = (op: MemoryChange["op"]) => Object.fromEntries(Object.entries(op).sort(([a], [b]) => a.localeCompare(b)));

const changeOf = (row: ChangeRow): MemoryChange => ({
  id: row.id,
  field: row.field,
  label: memoryLabel(row.field),
  op: row.op,
  words: memoryOpWords(row.field, row.op),
  was: row.was,
  becomes: row.becomes,
  reason: row.reason,
  status: row.status,
  seen: row.seenAt !== null,
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
  threadId: row.threadId,
});

/** The memory a change was about, as it is after it: a field's agent, or what the agent knows. */
const memoryAfter = (memories: StoredMemories, name: MemoryName): { agent: FieldAgent | null; knowledge: Knowledge | null } =>
  name === KNOWLEDGE ? { agent: null, knowledge: knowledgeIn(memories) } : { agent: fieldAgentIn(memories, name), knowledge: null };

/**
 * A change the agent proposes to a memory. It's tried on the memory as it is, so what can't be
 * kept is said now, in words the model can act on, and nothing is kept of it. `ask`: whether it
 * waits for my click (the setting "Ask before saving"); without it, it's saved at once as the
 * agent's.
 */
export async function proposeMemoryChange(db: Db, memories: MemoriesAccess, name: MemoryName, request: MemoryProposalRequest, ask: boolean, now: Date): Promise<{ change: MemoryChange } | { problem: string }> {
  return memories.update<{ change: MemoryChange } | { problem: string }>(async (stored) => {
    const resolved = resolveMemoryProposal(stored, name, request);
    if ("problem" in resolved) return { done: () => resolved };
    const applied = applyMemoryOp(stored, name, resolved.op, "agent", now);
    if ("problem" in applied) return { done: () => applied };
    // Asked twice, it waits once; and no more wait than I'd read.
    const waiting = await db.select({ field: memoryChanges.field, op: memoryChanges.op }).from(memoryChanges).where(eq(memoryChanges.status, "waiting"));
    const same = JSON.stringify(sorted(resolved.op));
    if (waiting.some((one) => one.field === name && JSON.stringify(sorted(one.op)) === same)) {
      return { done: () => ({ problem: "That change waits for the person's click on Save already. Say that it waits; don't propose it again." }) };
    }
    if (ask && waiting.length >= MEMORY_CHANGES_WAITING_MAX) {
      return { done: () => ({ problem: `${MEMORY_CHANGES_WAITING_MAX} changes to memories wait for the person's click already, which is as many as can. Ask them to save or drop those first, under Memories.` }) };
    }
    const keep = async () => {
      const [kept] = await db
        .insert(memoryChanges)
        .values({
          id: `mch_${randomUUID()}`,
          field: name,
          op: resolved.op,
          ...memoryOpPreview(stored, name, resolved.op),
          reason: request.reason ?? null,
          status: ask ? "waiting" : "saved",
          threadId: request.threadId ?? null,
          createdAt: now,
          decidedAt: ask ? null : now,
          // Either way it wants looking at: it waits, or it was saved without my click.
          seenAt: null,
        })
        .returning();
      return { change: changeOf(kept!) };
    };
    return ask ? { done: keep } : { next: applied.memories, done: keep };
  });
}

/** The agent's changes that want looking at, oldest first: those that wait for my click, and those saved without asking that I haven't said I saw. */
export async function listMemoryChangesToSee(db: Db): Promise<MemoryChange[]> {
  return (await db.select().from(memoryChanges).where(isNull(memoryChanges.seenAt)).orderBy(asc(memoryChanges.createdAt), asc(memoryChanges.id))).map(changeOf);
}

/** I looked: the changes that were saved without asking no longer want looking at. Those that wait still do. How many that were. */
export async function markMemoryChangesSeen(db: Db, now: Date): Promise<number> {
  const seen = await db.update(memoryChanges).set({ seenAt: now }).where(and(isNull(memoryChanges.seenAt), eq(memoryChanges.status, "saved"))).returning({ id: memoryChanges.id });
  return seen.length;
}

export async function readMemoryChange(db: Db, id: string): Promise<MemoryChange | null> {
  const [row] = await db.select().from(memoryChanges).where(eq(memoryChanges.id, id));
  return row ? changeOf(row) : null;
}

/**
 * Saves a change that waits: the memory becomes what it proposed, as the agent's. Tried on the
 * memory as it is now, which may have moved since: then it says why, and goes on waiting. One
 * that was saved already is answered as it is; one that was dropped stays dropped.
 */
export async function saveMemoryChange(
  db: Db,
  memories: MemoriesAccess,
  id: string,
  now: Date,
): Promise<{ change: MemoryChange; agent: FieldAgent | null; knowledge: Knowledge | null } | { problem: string } | null> {
  return memories.update<{ change: MemoryChange; agent: FieldAgent | null; knowledge: Knowledge | null } | { problem: string } | null>(async (stored) => {
    const [waiting] = await db.select().from(memoryChanges).where(eq(memoryChanges.id, id));
    if (!waiting) return { done: () => null };
    if (waiting.status === "saved") return { done: () => ({ change: changeOf(waiting), ...memoryAfter(stored, waiting.field) }) };
    if (waiting.status === "dropped") return { done: () => ({ problem: "You chose not to save this change. Ask the agent again if you want it after all." }) };
    const applied = applyMemoryOp(stored, waiting.field, waiting.op, "agent", now);
    if ("problem" in applied) return { done: () => applied };
    return {
      next: applied.memories,
      done: async () => {
        const [saved] = await db.update(memoryChanges).set({ status: "saved", decidedAt: now, seenAt: now }).where(eq(memoryChanges.id, id)).returning();
        return { change: changeOf(saved!), ...memoryAfter(applied.memories, waiting.field) };
      },
    };
  });
}

/** Drops a change that waits: the memory stays as it is. One that was decided already is answered as it is. */
export async function dropMemoryChange(db: Db, id: string, now: Date): Promise<MemoryChange | null> {
  const [dropped] = await db.update(memoryChanges).set({ status: "dropped", decidedAt: now, seenAt: now }).where(and(eq(memoryChanges.id, id), eq(memoryChanges.status, "waiting"))).returning();
  return dropped ? changeOf(dropped) : readMemoryChange(db, id);
}

/**
 * What the table field_memories held, for a database from before the memories were a file
 * (until 0.64): read before the migration that takes the table away, so they can be written
 * to memories.jsonc first (apps/desktop/src/database.ts). None when the table isn't there.
 */
export async function fieldMemoriesBeforeTheFile(db: Db): Promise<StoredMemories["fields"] | null> {
  const there = await db.execute<{ there: string | null }>(sql`select to_regclass('public.field_memories')::text as there`);
  if (!there.rows[0]?.there) return null;
  const rows = await db.execute<{ field: string; task: string | null; switched_on: boolean; may_ask: boolean; entries: unknown }>(sql`select field, task, switched_on, may_ask, entries from field_memories`);
  const fields: StoredMemories["fields"] = {};
  for (const row of rows.rows) {
    const field = fieldNameSchema.safeParse(row.field);
    if (!field.success) continue;
    const entries = z.array(z.object({ text: z.string().min(1), by: z.enum(["me", "agent"]), at: z.string().nullable().optional() })).safeParse(row.entries);
    const kept = (entries.success ? entries.data : []).map((entry) => ({ text: entry.text, by: entry.by, at: entry.at ?? null }));
    fields[field.data] = {
      field: field.data,
      task: row.task,
      on: row.switched_on,
      mayAsk: row.may_ask,
      follows: null,
      // The table had no rules to start with, so an empty list there is the start: what sluis comes with now.
      entries: kept.length === 0 ? null : kept,
    };
  }
  return fields;
}
