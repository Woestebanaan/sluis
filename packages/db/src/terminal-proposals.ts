/**
 * The terminals the agent proposed (PLAN.md M31, "The agent proposes and starts nothing"): kept
 * by the agent's port (apps/api/src/internal.ts), read and decided on the public port by my
 * Start or Don't start (apps/api/src/terminals). A proposal names a kind, and maybe an item; it
 * holds no folder and no secret, and nothing here starts a terminal.
 */
import { randomUUID } from "node:crypto";
import { PROPOSALS_WAITING_MAX, terminalItemOf, type TerminalProposal, type TerminalProposalRequest } from "@planner/core";
import { and, eq } from "drizzle-orm";
import type { Db } from "./client";
import { rowToItem } from "./mapping";
import { selectItems } from "./query";
import { terminalProposals, workItems } from "./schema";

type Row = typeof terminalProposals.$inferSelect;

/** A proposal as the panel shows it, with the item it names as that is now. */
async function proposalOf(db: Db, row: Row): Promise<TerminalProposal> {
  const [item] = row.itemId ? await selectItems(db, { omitDescription: true }).where(eq(workItems.id, row.itemId)) : [];
  return {
    id: row.id,
    task: row.task,
    kind: row.kind,
    ...(item ? { item: terminalItemOf(rowToItem(item)) } : {}),
    ...(row.itemId ? { itemId: row.itemId } : {}),
    status: row.status,
    ...(row.terminalId ? { terminalId: row.terminalId } : {}),
    createdAt: row.createdAt.toISOString(),
    ...(row.decidedAt ? { decidedAt: row.decidedAt.toISOString() } : {}),
  };
}

/** Keeps what the agent proposes, waiting for me; or says, as the agent can tell it, why not. Kind and item are checked by the caller. */
export async function proposeTerminal(db: Db, request: TerminalProposalRequest, now: Date): Promise<{ proposal: TerminalProposal } | { problem: string }> {
  const kept = await db.transaction(async (tx): Promise<{ row: Row } | { problem: string }> => {
    const waiting = await tx.select().from(terminalProposals).where(eq(terminalProposals.status, "waiting"));
    if (waiting.some((one) => one.task === request.task && one.kind === request.kind && one.itemId === (request.itemId ?? null))) {
      return { problem: "That terminal is proposed already and waits for the person's Start. Say that it waits; don't propose it again." };
    }
    if (waiting.length >= PROPOSALS_WAITING_MAX) {
      return { problem: `${PROPOSALS_WAITING_MAX} proposed terminals wait for the person already, which is as many as can. Ask them to start or drop those first, in the conversations they're in.` };
    }
    const [row] = await tx
      .insert(terminalProposals)
      .values({ id: `tpr_${randomUUID()}`, task: request.task, kind: request.kind, itemId: request.itemId ?? null, status: "waiting", threadId: request.threadId ?? null, createdAt: now })
      .returning();
    return { row: row! };
  });
  return "problem" in kept ? kept : { proposal: await proposalOf(db, kept.row) };
}

export async function readTerminalProposal(db: Db, id: string): Promise<TerminalProposal | null> {
  const [row] = await db.select().from(terminalProposals).where(eq(terminalProposals.id, id));
  return row ? proposalOf(db, row) : null;
}

/** My Start or Don't start: only while it waits. Null when it doesn't wait (any more). */
export async function decideTerminalProposal(db: Db, id: string, decided: { status: "declined" } | { status: "started"; terminalId: string }, now: Date): Promise<TerminalProposal | null> {
  const [row] = await db
    .update(terminalProposals)
    .set({ status: decided.status, terminalId: decided.status === "started" ? decided.terminalId : null, decidedAt: now })
    .where(and(eq(terminalProposals.id, id), eq(terminalProposals.status, "waiting")))
    .returning();
  return row ? proposalOf(db, row) : null;
}

/** A Start that the cluster didn't take: the proposal waits again, if it's still the one that start took. */
export async function reopenTerminalProposal(db: Db, id: string, terminalId: string): Promise<void> {
  await db
    .update(terminalProposals)
    .set({ status: "waiting", terminalId: null, decidedAt: null })
    .where(and(eq(terminalProposals.id, id), eq(terminalProposals.status, "started"), eq(terminalProposals.terminalId, terminalId)));
}
