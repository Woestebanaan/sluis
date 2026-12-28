/**
 * The database's side of Reset on the settings page (PLAN.md milestone 26, "Reset", and M37; the
 * parts are core's reset.ts). Each part's tables are emptied whole, and no row is ever changed:
 * the synced tables are written only by the sync and the read after an apply, and emptied only
 * here (CLAUDE.md, hard rule 4). The secrets and what's kept for settings.jsonc are emptied by key
 * (settings.ts).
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
  personAccounts,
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
  toolFields,
} from "./schema";
import { forgetSettings } from "./settings";

/**
 * The tables each part empties. A table that points at another is in the same part, so each part
 * empties on its own. What the database keeps for the settings (app_settings, app_secrets) is
 * emptied by key in settings.ts.
 */
export const RESET_TABLES: Partial<Record<ResetPart, readonly PgTable[]>> = {
  // sync_state too, so a tool that's still connected is read in full again.
  items: [workItems, workItemVersions, workItemComments, workItemAttachments, relations, placements, embeddings, people, personAccounts, sprints, boards, workItemTypes, toolFields, tags, syncState],
  drafts: [appliedChanges, drafts, draftBatches, attachmentFiles, localLinks],
  duplicates: [duplicateCandidates, itemScans],
  // The calls the agents made to the MCP servers belong to the conversations they were in.
  chats: [chatThreads, mcpCalls, settingsProposals],
  // What the agent proposed. The memories themselves are memories.jsonc, which whoever calls this takes away (apps/desktop/src/desktop.ts).
  memories: [memoryChanges],
  // The same for skills, and how often each was used. The skills are a folder, which goes the same way.
  skills: [skillChanges, skillLoads],
  // The rows alone: what a terminal left on its cluster is the cluster's to remove (PLAN.md M31). The agent's proposals go with them, and what was found of each cluster's network.
  terminals: [terminals, terminalProposals, clusterNetworks],
  jobs: [jobRuns],
};

/**
 * Empties what the parts hold, in one transaction. The new keys that go with the secrets are the
 * data folder's to make, and settings.jsonc, variables.jsonc, memories.jsonc and the skills folder are files:
 * whoever calls this does those once it's done (apps/desktop/src/desktop.ts).
 */
export async function resetData(db: Db, parts: readonly ResetPart[], now: Date): Promise<void> {
  const tables = [...new Set(parts.flatMap((part) => RESET_TABLES[part] ?? []))];
  await db.transaction(async (tx) => {
    // TRUNCATE, not DELETE: the work items' tree and card triggers run per row, and there's nothing left to keep right.
    if (tables.length > 0) await tx.execute(sql`TRUNCATE ${sql.join(tables, sql`, `)}`);
    await forgetSettings(tx, { secrets: parts.includes("secrets"), settings: parts.includes("settings") }, now);
  });
}
