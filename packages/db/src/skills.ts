/**
 * What the database keeps about skills (PLAN.md M29; core's skills.ts): the changes the agent
 * proposes with `propose_skill`, each as it was shown until I save it or drop it, and how often
 * the agent was given a skill.
 *
 * The skills themselves aren't here: they're folders in skills/ in the data folder
 * (packages/skills), reached through `SkillsAccess`. A change is tried on the skill as it is,
 * the file is written first, and the row says what happened only once that held. The api's
 * public port saves and drops for me (skills-routes.ts); the agent's port only proposes, and what
 * it proposes is saved at once only while I've switched asking off.
 */
import {
  applySkillOp,
  resolveSkillProposal,
  SKILL_CHANGES_WAITING_MAX,
  type SkillChange,
  type SkillProposalRequest,
  type SkillsAccess,
} from "@planner/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Db } from "./client";
import { skillChanges, skillLoads } from "./schema";

const changeOf = (row: typeof skillChanges.$inferSelect): SkillChange => ({
  id: row.id,
  name: row.name,
  op: row.op,
  reason: row.reason,
  status: row.status,
  seen: row.seenAt !== null,
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
  threadId: row.threadId,
});

/**
 * A change the agent proposes to a skill. It's tried on the skill as it is, so what can't be
 * kept is said now, in words the model can act on, and nothing is kept of it. `ask`: whether it
 * waits for my click (the setting "Ask before saving a skill"). `on`: the skills that are on: a
 * new one never takes a name that's switched on still, or it would be on without my click, and
 * one that's off isn't changed, since the agent can't read it (core's `resolveSkillProposal`).
 */
export async function proposeSkillChange(
  db: Db,
  skills: SkillsAccess,
  name: string,
  request: SkillProposalRequest,
  { ask, on, now }: { ask: boolean; on: readonly string[]; now: Date },
): Promise<{ change: SkillChange } | { problem: string }> {
  return skills.change<{ change: SkillChange } | { problem: string }>(name, async (current) => {
    const resolved = resolveSkillProposal(name, current, request, on.includes(name));
    if ("problem" in resolved) return { done: () => resolved };
    if (resolved.op.op === "new" && on.includes(name)) return { done: () => ({ problem: `There was a skill ${name} before, and it's still switched on. Choose another name.` }) };
    const waiting = await db.select({ name: skillChanges.name, op: skillChanges.op }).from(skillChanges).where(eq(skillChanges.status, "waiting"));
    // One at a time for a skill: a second one would be tried on words the first may change.
    if (waiting.some((one) => one.name === name)) {
      return { done: () => ({ problem: `A change to ${name} waits for the person's click on Save already. Say that it waits; don't propose another.` }) };
    }
    if (ask && waiting.length >= SKILL_CHANGES_WAITING_MAX) {
      return { done: () => ({ problem: `${SKILL_CHANGES_WAITING_MAX} changes to skills wait for the person's click already, which is as many as can. Ask them to save or drop those first, in Settings, under AI, Skills.` }) };
    }
    const applied = applySkillOp(name, current, resolved.op);
    if ("problem" in applied) return { done: () => applied };
    const keep = async () => {
      const [kept] = await db
        .insert(skillChanges)
        .values({
          id: `skc_${randomUUID()}`,
          name,
          op: resolved.op,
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
    return ask ? { done: keep } : { next: applied.next, done: keep };
  });
}

/** The agent's changes that want looking at, oldest first: those that wait for my click, and those saved without asking that I haven't said I saw. */
export async function listSkillChangesToSee(db: Db): Promise<SkillChange[]> {
  return (await db.select().from(skillChanges).where(isNull(skillChanges.seenAt)).orderBy(asc(skillChanges.createdAt), asc(skillChanges.id))).map(changeOf);
}

/** I looked: the changes that were saved without asking no longer want looking at. Those that wait still do. How many that were. */
export async function markSkillChangesSeen(db: Db, now: Date): Promise<number> {
  const seen = await db.update(skillChanges).set({ seenAt: now }).where(and(isNull(skillChanges.seenAt), eq(skillChanges.status, "saved"))).returning({ id: skillChanges.id });
  return seen.length;
}

export async function readSkillChange(db: Db, id: string): Promise<SkillChange | null> {
  const [row] = await db.select().from(skillChanges).where(eq(skillChanges.id, id));
  return row ? changeOf(row) : null;
}

/**
 * Saves a change that waits: the skill becomes what it proposed. Tried on the skill as it is
 * now, which may have changed since: then it says why, and goes on waiting. One that was saved
 * already is answered as it is; one that was dropped stays dropped.
 */
export async function saveSkillChange(db: Db, skills: SkillsAccess, id: string, now: Date): Promise<{ change: SkillChange } | { problem: string } | null> {
  const found = await readSkillChange(db, id);
  if (!found) return null;
  return skills.change<{ change: SkillChange } | { problem: string } | null>(found.name, async (current) => {
    const [waiting] = await db.select().from(skillChanges).where(eq(skillChanges.id, id));
    if (!waiting) return { done: () => null };
    if (waiting.status === "saved") return { done: () => ({ change: changeOf(waiting) }) };
    if (waiting.status === "dropped") return { done: () => ({ problem: "You chose not to save this. Ask the agent again if you want it after all." }) };
    const applied = applySkillOp(waiting.name, current, waiting.op);
    if ("problem" in applied) return { done: () => applied };
    return {
      next: applied.next,
      done: async () => {
        const [saved] = await db.update(skillChanges).set({ status: "saved", decidedAt: now, seenAt: now }).where(eq(skillChanges.id, id)).returning();
        return { change: changeOf(saved!) };
      },
    };
  });
}

/** Drops a change that waits: the skill stays as it is. One that was decided already is answered as it is. */
export async function dropSkillChange(db: Db, id: string, now: Date): Promise<SkillChange | null> {
  const [dropped] = await db.update(skillChanges).set({ status: "dropped", decidedAt: now, seenAt: now }).where(and(eq(skillChanges.id, id), eq(skillChanges.status, "waiting"))).returning();
  return dropped ? changeOf(dropped) : readSkillChange(db, id);
}

/** The agent was given a skill. */
export async function countSkillLoad(db: Db, name: string, now: Date): Promise<void> {
  await db
    .insert(skillLoads)
    .values({ name, loads: 1, loadedAt: now })
    .onConflictDoUpdate({ target: skillLoads.name, set: { loads: sql`${skillLoads.loads} + 1`, loadedAt: now } });
}

/** How often each skill was given to the agent, and when last, by name. */
export async function readSkillLoads(db: Db): Promise<Map<string, { loads: number; loadedAt: string }>> {
  return new Map((await db.select().from(skillLoads)).map((row) => [row.name, { loads: row.loads, loadedAt: row.loadedAt.toISOString() }]));
}

/** A skill was removed: what was kept about its use goes, and what waits for it can't be saved any more. */
export async function forgetSkill(db: Db, name: string, now: Date): Promise<void> {
  await db.delete(skillLoads).where(eq(skillLoads.name, name));
  await db.update(skillChanges).set({ status: "dropped", decidedAt: now, seenAt: now }).where(and(eq(skillChanges.name, name), eq(skillChanges.status, "waiting")));
}
