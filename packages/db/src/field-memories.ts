/**
 * The fields' memories in the database (PLAN.md M30): what I changed about each field's agent,
 * one row a field. What a memory is, what sluis comes with and the rules for changing one are
 * core's (field-agents.ts); this reads, keeps and removes rows. The api's public port changes
 * them for me (memories-routes.ts); the agent's process reads one through the internal port.
 */
import { changeFieldMemory, fieldAgentOf, fieldAgentsOf, type FieldAgent, type FieldMemoryChange, type FieldName, type MemoryAuthor, type StoredFieldMemory } from "@planner/core";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Db } from "./client";
import { fieldMemories } from "./schema";

type Row = typeof fieldMemories.$inferSelect;

const storedOf = (row: Row): StoredFieldMemory => ({
  field: row.field,
  task: row.task,
  on: row.switchedOn,
  mayAsk: row.mayAsk,
  entries: row.entries,
  changedBy: row.changedBy,
  changedAt: row.changedAt.toISOString(),
});

async function storedMemory(db: Db, field: FieldName): Promise<StoredFieldMemory | null> {
  const [row] = await db.select().from(fieldMemories).where(eq(fieldMemories.field, field));
  return row ? storedOf(row) : null;
}

/** Every field of a work item with its agent: its memory where it has one, stored or as sluis comes with it. */
export async function listFieldAgents(db: Db): Promise<FieldAgent[]> {
  return fieldAgentsOf((await db.select().from(fieldMemories)).map(storedOf));
}

export async function readFieldAgent(db: Db, field: FieldName): Promise<FieldAgent> {
  return fieldAgentOf(field, await storedMemory(db, field));
}

/**
 * Changes a field's memory, or defines it: the field's agent after it, or why not in words.
 * In one transaction, so two changes at once don't lose each other's entries.
 */
export async function saveFieldMemory(db: Db, field: FieldName, change: FieldMemoryChange, by: MemoryAuthor, now: Date): Promise<{ agent: FieldAgent } | { problem: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(fieldMemories).where(eq(fieldMemories.field, field)).for("update");
    const changed = changeFieldMemory(field, row ? storedOf(row) : null, change, by, now, () => `mem_${randomUUID()}`);
    if ("problem" in changed) return changed;
    const { stored } = changed;
    const values = { task: stored.task, switchedOn: stored.on, mayAsk: stored.mayAsk, entries: stored.entries, changedBy: stored.changedBy, changedAt: now };
    await tx.insert(fieldMemories).values({ field, ...values }).onConflictDoUpdate({ target: fieldMemories.field, set: values });
    return { agent: fieldAgentOf(field, stored) };
  });
}

/**
 * Takes away what's stored for a field: its memory is gone, or, for a field sluis comes with a
 * memory for, back to how it came. Whether there was anything to take away.
 */
export async function removeFieldMemory(db: Db, field: FieldName): Promise<boolean> {
  const rows = await db.delete(fieldMemories).where(eq(fieldMemories.field, field)).returning({ field: fieldMemories.field });
  return rows.length > 0;
}
