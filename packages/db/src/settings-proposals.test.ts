import { SETTINGS_PROPOSALS_WAITING_MAX } from "@planner/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { resetData } from "./reset";
import { decideSettingsProposal, proposeSettings, readSettingsProposal } from "./settings-proposals";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;
const NOW = new Date("2026-12-18T12:00:00.000Z");
const LINES = [{ id: "terminals.removeAfterHours", before: 24, after: 48 }];

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(async () => {
  await close();
});
beforeEach(async () => {
  await resetData(db, ["chats"], NOW);
});

describe("the settings the agent proposed (PLAN.md M33)", () => {
  it("keeps a proposal open with its lines, and my Apply or Don't apply decides it once", async () => {
    const kept = await proposeSettings(db, { lines: LINES, reason: "Keep them two days.", threadId: "thr_1" }, NOW);
    if (!("proposal" in kept)) throw new Error(kept.problem);
    expect(kept.proposal).toEqual({ id: expect.stringMatching(/^spr_/), lines: LINES, reason: "Keep them two days.", status: "open", threadId: "thr_1", createdAt: NOW.toISOString() });
    expect(await readSettingsProposal(db, kept.proposal.id)).toEqual(kept.proposal);

    const later = new Date("2026-12-18T12:05:00.000Z");
    expect(await decideSettingsProposal(db, kept.proposal.id, "applied", later)).toMatchObject({ status: "applied", decidedAt: later.toISOString() });
    // Decided once: neither a second Apply nor a Don't apply changes it.
    expect(await decideSettingsProposal(db, kept.proposal.id, "declined", later)).toBeNull();
    expect(await readSettingsProposal(db, "spr_none")).toBeNull();
  });

  it("doesn't keep the same change twice while one waits, nor more than can wait", async () => {
    expect(await proposeSettings(db, { lines: LINES, reason: "First." }, NOW)).toHaveProperty("proposal");
    expect(await proposeSettings(db, { lines: LINES, reason: "Again." }, NOW)).toEqual({ problem: "That change is proposed already and waits for the person's Apply. Say that it waits; don't propose it again." });
    for (let hours = 1; hours < SETTINGS_PROPOSALS_WAITING_MAX; hours += 1) {
      expect(await proposeSettings(db, { lines: [{ id: "terminals.removeAfterHours", before: 24, after: hours }], reason: "More." }, NOW)).toHaveProperty("proposal");
    }
    expect(await proposeSettings(db, { lines: [{ id: "planning.days", after: "calendar" }], reason: "One more." }, NOW)).toMatchObject({ problem: expect.stringContaining("which is as many as can") });
  });

  it("is emptied with the conversations at a reset", async () => {
    const kept = await proposeSettings(db, { lines: LINES, reason: "Reset me." }, NOW);
    if (!("proposal" in kept)) throw new Error(kept.problem);
    await resetData(db, ["chats"], NOW);
    expect(await readSettingsProposal(db, kept.proposal.id)).toBeNull();
  });
});
