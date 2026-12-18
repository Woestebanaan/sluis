/**
 * Changes to sluis's own settings the chat agent proposed (PLAN.md M33, "What it would propose"):
 * kept by the agent's port (apps/api/src/internal.ts) once core's check passed, and read and
 * decided on the public port (apps/api/src/settings-routes.ts), where my Apply writes the lines
 * through the settings store. Nothing here changes a setting: a proposal is lines kept, open
 * until I apply it or say no.
 */
import { randomUUID } from "node:crypto";
import { sameValue, SETTINGS_PROPOSALS_WAITING_MAX, type SettingsProposalLine, type SettingsProposalStatus } from "@planner/core";
import { and, eq } from "drizzle-orm";
import type { Db } from "./client";
import { settingsProposals } from "./schema";

export interface KeptSettingsProposal {
  id: string;
  lines: SettingsProposalLine[];
  reason: string;
  status: SettingsProposalStatus;
  threadId?: string;
  createdAt: string;
  decidedAt?: string;
}

type Row = typeof settingsProposals.$inferSelect;

const keptOf = (row: Row): KeptSettingsProposal => ({
  id: row.id,
  lines: row.lines,
  reason: row.reason,
  status: row.status,
  ...(row.threadId ? { threadId: row.threadId } : {}),
  createdAt: row.createdAt.toISOString(),
  ...(row.decidedAt ? { decidedAt: row.decidedAt.toISOString() } : {}),
});

/** Keeps the lines, open for my Apply; or says, as the agent can tell it, why not. The lines are checked by the caller (core's checkSettingsProposal). */
export async function proposeSettings(db: Db, request: { lines: readonly SettingsProposalLine[]; reason: string; threadId?: string | undefined }, now: Date): Promise<{ proposal: KeptSettingsProposal } | { problem: string }> {
  return db.transaction(async (tx) => {
    const open = await tx.select().from(settingsProposals).where(eq(settingsProposals.status, "open"));
    if (open.some((one) => sameValue(one.lines, request.lines))) {
      return { problem: "That change is proposed already and waits for the person's Apply. Say that it waits; don't propose it again." };
    }
    if (open.length >= SETTINGS_PROPOSALS_WAITING_MAX) {
      return { problem: `${SETTINGS_PROPOSALS_WAITING_MAX} changes to the settings wait for the person already, which is as many as can. Ask them to apply or drop those first, in the conversations they're in.` };
    }
    const [row] = await tx
      .insert(settingsProposals)
      .values({ id: `spr_${randomUUID()}`, lines: [...request.lines], reason: request.reason, status: "open", threadId: request.threadId ?? null, createdAt: now })
      .returning();
    return { proposal: keptOf(row!) };
  });
}

export async function readSettingsProposal(db: Db, id: string): Promise<KeptSettingsProposal | null> {
  const [row] = await db.select().from(settingsProposals).where(eq(settingsProposals.id, id));
  return row ? keptOf(row) : null;
}

/** My Apply or Don't apply: only while it's open. Null when it isn't (any more). */
export async function decideSettingsProposal(db: Db, id: string, status: Exclude<SettingsProposalStatus, "open">, now: Date): Promise<KeptSettingsProposal | null> {
  const [row] = await db
    .update(settingsProposals)
    .set({ status, decidedAt: now })
    .where(and(eq(settingsProposals.id, id), eq(settingsProposals.status, "open")))
    .returning();
  return row ? keptOf(row) : null;
}
