/**
 * What notifications read (PLAN.md milestone 16): the items this app changed itself, so a sync
 * doesn't tell me about my own change, and an agent turn's drafts that still wait. And Settings,
 * Notifications (M27, step 8): which kinds show and whether a comment's first words do, kept once
 * for the app in app_settings under "notifications". The words and the kinds are core's
 * (packages/core/src/notifications.ts). Reset leaves the setting as it is, as it does Planning's.
 */
import { notificationSettingsOf, targetItemId, type NotificationSettings } from "@planner/core";
import { and, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "./client";
import { appliedChanges, appSettings, draftBatches, drafts } from "./schema";

const SETTINGS_KEY = "notifications";

/** Which kinds show and whether a comment's words do: what I saved, or the defaults. */
export async function readNotificationSettings(db: Db): Promise<NotificationSettings> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
  return notificationSettingsOf(row?.value);
}

export async function saveNotificationSettings(db: Db, settings: NotificationSettings, now: Date): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key: SETTINGS_KEY, value: settings, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: settings, updatedAt: now } });
}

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
