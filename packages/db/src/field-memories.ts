/**
 * The fields' memories in the database (PLAN.md M30): what I changed about each field's agent,
 * one row a field. What a memory is, what sluis comes with and the rules for changing one are
 * core's (field-agents.ts); this reads, keeps and removes rows. The api's public port changes
 * them for me (memories-routes.ts); the agent's process reads one through the internal port.
 *
 * And the changes the chat agent proposes with `remember` (core's memory-changes.ts): each is
 * kept as it was shown and waits, and the memory changes when I save it, as the agent's. While
 * I've switched asking off, a proposal is saved at once and kept as saved, and wants looking
 * at until I say I saw it.
 */
import {
  applyMemoryOp,
  changeFieldMemory,
  FIELD_AGENTS,
  MEMORY_CHANGES_WAITING_MAX,
  fieldAgentOf,
  fieldAgentsOf,
  memoryOpPreview,
  memoryOpWords,
  resolveMemoryProposal,
  type FieldAgent,
  type FieldMemoryChange,
  type FieldName,
  type MemoryAuthor,
  type MemoryChange,
  type MemoryProposalRequest,
  type StoredFieldMemory,
} from "@planner/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Db } from "./client";
import { fieldMemories, memoryChanges } from "./schema";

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
    const changed = changeFieldMemory(field, row ? storedOf(row) : null, change, by, now, newEntryId);
    if ("problem" in changed) return changed;
    await keepMemory(tx, field, changed.stored, now);
    return { agent: fieldAgentOf(field, changed.stored) };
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

// ---------------------------------------------------------------------------
// Changes the chat agent proposes
// ---------------------------------------------------------------------------

type ChangeRow = typeof memoryChanges.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const newEntryId = () => `mem_${randomUUID()}`;

/** A change's fields in one order, so two that say the same compare the same: the database hands jsonb back in its own. */
const sorted = (op: MemoryChange["op"]) => Object.fromEntries(Object.entries(op).sort(([a], [b]) => a.localeCompare(b)));

const changeOf = (row: ChangeRow): MemoryChange => ({
  id: row.id,
  field: row.field,
  label: FIELD_AGENTS[row.field].label,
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

/** Keeps a field's memory as it should be after a change: its row, or none. */
async function keepMemory(tx: Tx, field: FieldName, stored: StoredFieldMemory | null, now: Date): Promise<void> {
  if (!stored) {
    await tx.delete(fieldMemories).where(eq(fieldMemories.field, field));
    return;
  }
  const values = { task: stored.task, switchedOn: stored.on, mayAsk: stored.mayAsk, entries: stored.entries, changedBy: stored.changedBy, changedAt: now };
  await tx.insert(fieldMemories).values({ field, ...values }).onConflictDoUpdate({ target: fieldMemories.field, set: values });
}

/**
 * A change the agent proposes to a field's memory. It's tried on the memory as it is, so what
 * can't be kept is said now, in words the model can act on, and nothing is kept of it. `ask`:
 * whether it waits for my click (the setting "Ask before saving"); without it, it's saved at
 * once as the agent's.
 */
export async function proposeMemoryChange(db: Db, field: FieldName, request: MemoryProposalRequest, ask: boolean, now: Date): Promise<{ change: MemoryChange } | { problem: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(fieldMemories).where(eq(fieldMemories.field, field)).for("update");
    const stored = row ? storedOf(row) : null;
    const resolved = resolveMemoryProposal(field, stored, request);
    if ("problem" in resolved) return resolved;
    const applied = applyMemoryOp(field, stored, resolved.op, "agent", now, newEntryId);
    if ("problem" in applied) return applied;
    // Asked twice, it waits once; and no more wait than I'd read.
    const waiting = await tx.select({ field: memoryChanges.field, op: memoryChanges.op }).from(memoryChanges).where(eq(memoryChanges.status, "waiting"));
    const same = JSON.stringify(sorted(resolved.op));
    if (waiting.some((one) => one.field === field && JSON.stringify(sorted(one.op)) === same)) return { problem: "That change waits for the person's click on Save already. Say that it waits; don't propose it again." };
    if (ask && waiting.length >= MEMORY_CHANGES_WAITING_MAX) {
      return { problem: `${MEMORY_CHANGES_WAITING_MAX} changes to memories wait for the person's click already, which is as many as can. Ask them to save or drop those first, in Settings under Memories.` };
    }
    if (!ask) await keepMemory(tx, field, applied.stored, now);
    const [kept] = await tx
      .insert(memoryChanges)
      .values({
        id: `mch_${randomUUID()}`,
        field,
        op: resolved.op,
        ...memoryOpPreview(field, stored, resolved.op),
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
export async function saveMemoryChange(db: Db, id: string, now: Date): Promise<{ change: MemoryChange; agent: FieldAgent } | { problem: string } | null> {
  return db.transaction(async (tx) => {
    const [waiting] = await tx.select().from(memoryChanges).where(eq(memoryChanges.id, id)).for("update");
    if (!waiting) return null;
    const [row] = await tx.select().from(fieldMemories).where(eq(fieldMemories.field, waiting.field)).for("update");
    const stored = row ? storedOf(row) : null;
    if (waiting.status === "saved") return { change: changeOf(waiting), agent: fieldAgentOf(waiting.field, stored) };
    if (waiting.status === "dropped") return { problem: "You chose not to save this change. Ask the agent again if you want it after all." };
    const applied = applyMemoryOp(waiting.field, stored, waiting.op, "agent", now, newEntryId);
    if ("problem" in applied) return applied;
    await keepMemory(tx, waiting.field, applied.stored, now);
    const [saved] = await tx.update(memoryChanges).set({ status: "saved", decidedAt: now, seenAt: now }).where(eq(memoryChanges.id, id)).returning();
    return { change: changeOf(saved!), agent: fieldAgentOf(waiting.field, applied.stored) };
  });
}

/** Drops a change that waits: the memory stays as it is. One that was decided already is answered as it is. */
export async function dropMemoryChange(db: Db, id: string, now: Date): Promise<MemoryChange | null> {
  const [dropped] = await db.update(memoryChanges).set({ status: "dropped", decidedAt: now, seenAt: now }).where(and(eq(memoryChanges.id, id), eq(memoryChanges.status, "waiting"))).returning();
  return dropped ? changeOf(dropped) : readMemoryChange(db, id);
}
