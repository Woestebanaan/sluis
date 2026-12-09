/**
 * The database's side of Reset on the settings page (PLAN.md milestone 26, "Reset"; the parts
 * are core's reset.ts). Each part's tables are emptied whole, and no row is ever changed: the
 * synced tables are written only by the sync and the read after an apply, and emptied only
 * here (CLAUDE.md, hard rule 4).
 *
 * It's meant to run with nothing else using the database: the desktop app runs it as it starts
 * again, after the jobs of the run before have stopped and before any job or route of the new one
 * (apps/desktop/src/desktop.ts). A factory reset doesn't come here: the data folder is made new.
 */
import type { ResetPart } from "@planner/core";
import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Db } from "./client";
import { forgetJobSchedules } from "./jobs";
import {
  appliedChanges,
  boards,
  chatThreads,
  draftBatches,
  drafts,
  duplicateCandidates,
  embeddings,
  jobRuns,
  localLinks,
  attachmentFiles,
  people,
  placements,
  relations,
  sprints,
  syncState,
  tags,
  workItemAttachments,
  workItemComments,
  workItems,
  workItemTypes,
  workItemVersions,
} from "./schema";
import { forgetSettings } from "./settings";

/**
 * The tables each part empties. A table that points at another is in the same part, so each part
 * empties on its own. The settings (app_settings, app_secrets) are emptied by key in
 * settings.ts and jobs.ts.
 */
export const RESET_TABLES: Partial<Record<ResetPart, readonly PgTable[]>> = {
  // sync_state too, so a tool that's still connected is read in full again.
  items: [workItems, workItemVersions, workItemComments, workItemAttachments, relations, placements, embeddings, people, sprints, boards, workItemTypes, tags, syncState],
  drafts: [appliedChanges, drafts, draftBatches, attachmentFiles, localLinks],
  duplicates: [duplicateCandidates],
  chats: [chatThreads],
  jobs: [jobRuns],
};

/** Empties what the parts hold, in one transaction. New keys are the data folder's to make: here they only take the secrets along (core's reset.ts). */
export async function resetData(db: Db, parts: readonly ResetPart[], now: Date): Promise<void> {
  const tables = [...new Set(parts.flatMap((part) => RESET_TABLES[part] ?? []))];
  await db.transaction(async (tx) => {
    // TRUNCATE, not DELETE: the work items' tree and card triggers run per row, and there's nothing left to keep right.
    if (tables.length > 0) await tx.execute(sql`TRUNCATE ${sql.join(tables, sql`, `)}`);
    if (parts.includes("jobs")) await forgetJobSchedules(tx);
    await forgetSettings(tx, { connections: parts.includes("connections"), ai: parts.includes("ai") }, now);
  });
}
