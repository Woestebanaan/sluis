/**
 * What notifications read (PLAN.md milestone 16): the items this app changed itself, so a sync
 * doesn't tell me about my own change, and an agent turn's drafts that still wait. Which kinds
 * show is a setting, in settings.jsonc (milestone 28); the words and the kinds are core's
 * (packages/core/src/notifications.ts).
 */
import { targetItemId } from "@planner/core";
import { and, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "./client";
import { appliedChanges, draftBatches, drafts } from "./schema";

/** Of these items, the ones this app changed in a tool since `since` (applied_changes). */
export async function itemsChangedHereSince(db: Db, itemIds: readonly string[], since: Date): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ itemId: appliedChanges.itemId })
    .from(appliedChanges)
    .where(and(inArray(appliedChanges.itemId, [...itemIds]), gte(appliedChanges.at, since)));
  return new Set(rows.map((row) => row.itemId));
}

/** An agent turn's drafts that still wait, for its notification. Null when it left none, or isn't the agent's. */
export async function agentBatchNotice(db: Db, batchId: string, threadId: string): Promise<{ count: number; summary?: string; itemId?: string } | null> {
  const [batch] = await db.select().from(draftBatches).where(eq(draftBatches.id, batchId));
  if (!batch || batch.author !== "agent" || batch.threadId !== threadId) return null;
  const open = await db.select({ op: drafts.op }).from(drafts).where(and(eq(drafts.batchId, batchId), eq(drafts.state, "open")));
  if (open.length === 0) return null;
  const items = new Set(open.map((row) => (row.op.kind === "create" ? row.op.tempId : targetItemId(row.op))));
  const [only] = items;
  return {
    count: open.length,
    ...(batch.summary ? { summary: batch.summary } : {}),
    ...(items.size === 1 && only ? { itemId: only } : {}),
  };
}
