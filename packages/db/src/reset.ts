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
import {
  appliedChanges,
  boards,
  chatThreads,
  clusterNetworks,
  kindTests,
  draftBatches,
  drafts,
  duplicateCandidates,
  embeddings,
  itemScans,
  mcpCalls,
  memoryChanges,
  jobRuns,
  localLinks,
  attachmentFiles,
  people,
  placements,
  relations,
  skillChanges,
  skillLoads,
  sprints,
  syncState,
  tags,
  terminalProposals,
  settingsProposals,
  terminals,
  workItemAttachments,
  workItemComments,
  workItems,
  workItemTypes,
  workItemVersions,
} from "./schema";
import { forgetSettings } from "./settings";

/**
 * The tables each part empties. A table that points at another is in the same part, so each part
 * empties on its own. What the database keeps for the settings (app_settings, app_secrets) is
 * emptied by key in settings.ts.
 */
export const RESET_TABLES: Partial<Record<ResetPart, readonly PgTable[]>> = {
  // sync_state too, so a tool that's still connected is read in full again.
  items: [workItems, workItemVersions, workItemComments, workItemAttachments, relations, placements, embeddings, people, sprints, boards, workItemTypes, tags, syncState],
  drafts: [appliedChanges, drafts, draftBatches, attachmentFiles, localLinks],
  duplicates: [duplicateCandidates, itemScans],
  // The calls the agents made to the MCP servers belong to the conversations they were in.
  chats: [chatThreads, mcpCalls, settingsProposals],
  // What the agent proposed. The memories themselves are memories.jsonc, which whoever calls this takes away (apps/desktop/src/desktop.ts).
  memories: [memoryChanges],
  // The same for skills, and how often each was used. The skills are a folder, which goes the same way.
  skills: [skillChanges, skillLoads],
  // The rows alone: what a terminal left on its cluster is the cluster's to remove (PLAN.md M31). The agent's proposals go with them, and what was found of each cluster's network.
  terminals: [terminals, terminalProposals, clusterNetworks, kindTests],
  jobs: [jobRuns],
};

/**
 * Empties what the parts hold, in one transaction. New keys are the data folder's to make: here
 * they only take the secrets along (core's reset.ts). `secrets` names the secrets the settings
 * that are reset use (core's secretsResetBy): the settings' own lines are in settings.jsonc,
 * which whoever calls this takes them out of (apps/desktop/src/desktop.ts), and when the jobs
 * run is among those lines. `settings` names those settings (core's settingsResetBy): my yes
 * to a restricted one goes with it.
 */
export async function resetData(db: Db, parts: readonly ResetPart[], now: Date, secrets: readonly string[] = [], settings: readonly string[] = []): Promise<void> {
  const tables = [...new Set(parts.flatMap((part) => RESET_TABLES[part] ?? []))];
  await db.transaction(async (tx) => {
    // TRUNCATE, not DELETE: the work items' tree and card triggers run per row, and there's nothing left to keep right.
    if (tables.length > 0) await tx.execute(sql`TRUNCATE ${sql.join(tables, sql`, `)}`);
    await forgetSettings(tx, { connections: parts.includes("connections"), ai: parts.includes("ai"), secrets, settings }, now);
  });
}
