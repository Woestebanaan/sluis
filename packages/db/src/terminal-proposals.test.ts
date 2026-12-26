import { PROPOSALS_WAITING_MAX } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { seedSampleData } from "./seed";
import { decideTerminalProposal, proposeTerminal, readTerminalProposal } from "./terminal-proposals";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const NOW = new Date("2026-12-13T10:00:00Z");

describe("the terminals the agent proposed", () => {
  it("are kept waiting, with the item they name as it is now", async () => {
    await seedSampleData(db);
    const made = await proposeTerminal(db, { task: "Fix the checkout's rounding.", kind: "Claude Code", itemId: "jira:jira/SHOP-14", threadId: "t1" }, NOW);
    if (!("proposal" in made)) throw new Error(made.problem);
    expect(made.proposal).toMatchObject({ task: "Fix the checkout's rounding.", kind: "Claude Code", itemId: "jira:jira/SHOP-14", status: "waiting", createdAt: NOW.toISOString() });
    expect(made.proposal.item).toMatchObject({ id: "jira:jira/SHOP-14", displayId: "SHOP-14", system: "jira" });
    expect(made.proposal.id).toMatch(/^tpr_/);
    expect(await readTerminalProposal(db, made.proposal.id)).toEqual(made.proposal);
    expect(await readTerminalProposal(db, "tpr_nothing")).toBeNull();
  });

  it("names no item that isn't synced, though it keeps its id", async () => {
    const made = await proposeTerminal(db, { task: "Look around.", kind: "Shell", itemId: "jira:jira/GONE-1" }, NOW);
    if (!("proposal" in made)) throw new Error(made.problem);
    expect(made.proposal.item).toBeUndefined();
    expect(made.proposal.itemId).toBe("jira:jira/GONE-1");
  });

  it("wait once when proposed twice, and no more than can be read", async () => {
    expect(await proposeTerminal(db, { task: "Look around.", kind: "Shell" }, NOW)).toHaveProperty("proposal");
    expect(await proposeTerminal(db, { task: "Look around.", kind: "Shell" }, NOW)).toEqual({ problem: expect.stringContaining("proposed already") });
    for (let n = 1; n < PROPOSALS_WAITING_MAX; n++) expect(await proposeTerminal(db, { task: `Task ${n}`, kind: "Shell" }, NOW)).toHaveProperty("proposal");
    expect(await proposeTerminal(db, { task: "One more", kind: "Shell" }, NOW)).toEqual({ problem: expect.stringContaining(`${PROPOSALS_WAITING_MAX} proposed terminals wait`) });
  });

  it("are decided once: started with its terminal, or not started", async () => {
    const one = await proposeTerminal(db, { task: "Look around.", kind: "Shell" }, NOW);
    const two = await proposeTerminal(db, { task: "Look again.", kind: "Shell" }, NOW);
    if (!("proposal" in one) || !("proposal" in two)) throw new Error("not proposed");
    const later = new Date("2026-12-13T10:05:00Z");
    expect(await decideTerminalProposal(db, one.proposal.id, { status: "started", terminalId: "abcd" }, later)).toMatchObject({ status: "started", terminalId: "abcd", decidedAt: later.toISOString() });
    expect(await decideTerminalProposal(db, one.proposal.id, { status: "declined" }, later)).toBeNull();
    expect(await decideTerminalProposal(db, two.proposal.id, { status: "declined" }, later)).toMatchObject({ status: "declined" });
    expect((await readTerminalProposal(db, two.proposal.id))?.terminalId).toBeUndefined();
    // Decided ones don't count toward what waits.
    expect(await proposeTerminal(db, { task: "Look around.", kind: "Shell" }, NOW)).toHaveProperty("proposal");
  });
});
