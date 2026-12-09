import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { agentBatchNotice, itemsChangedHereSince, readNotificationSettings, saveNotificationSettings } from "./notifications";
import { appliedChanges, appSettings, draftBatches, drafts } from "./schema";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const NOW = new Date("2026-11-13T10:00:00.000Z");

describe("what notifications read", () => {
  it("finds the items this app changed since a moment", async () => {
    await db.insert(draftBatches).values({ id: "bat_1", author: "me" });
    await db.insert(drafts).values({ id: "dft_1", batchId: "bat_1", author: "me", reason: "", op: { kind: "update", itemId: "ado:1", fields: { title: "x" } }, state: "applied" });
    await db.insert(appliedChanges).values({ id: "chg_1", draftId: "dft_1", at: NOW, system: "azure-devops", itemId: "ado:1", op: { kind: "update", itemId: "ado:1", fields: { title: "x" } } });
    expect(await itemsChangedHereSince(db, ["ado:1", "ado:2"], new Date(NOW.getTime() - 60_000))).toEqual(new Set(["ado:1"]));
    expect(await itemsChangedHereSince(db, ["ado:1"], new Date(NOW.getTime() + 60_000))).toEqual(new Set());
    expect(await itemsChangedHereSince(db, [], NOW)).toEqual(new Set());
  });

  it("counts an agent turn's open drafts, and names its one item", async () => {
    await db.insert(draftBatches).values([
      { id: "bat_agent_1", author: "agent", threadId: "t1", summary: "Close the done stories" },
      { id: "bat_me", author: "me" },
    ]);
    await db.insert(drafts).values([
      { id: "dft_a", batchId: "bat_agent_1", author: "agent", reason: "", op: { kind: "update", itemId: "ado:7", fields: { state: "Closed" } } },
      { id: "dft_b", batchId: "bat_agent_1", author: "agent", reason: "", op: { kind: "add-comment", itemId: "ado:7", body: "Done." } },
      { id: "dft_c", batchId: "bat_agent_1", author: "agent", reason: "", op: { kind: "update", itemId: "ado:8", fields: { state: "Closed" } }, state: "discarded" },
      { id: "dft_d", batchId: "bat_me", author: "me", reason: "", op: { kind: "update", itemId: "ado:9", fields: { title: "y" } }, state: "failed" },
    ]);
    expect(await agentBatchNotice(db, "bat_agent_1", "t1")).toEqual({ count: 2, summary: "Close the done stories", itemId: "ado:7" });
    // Another conversation's turn, or mine, isn't the agent's to report.
    expect(await agentBatchNotice(db, "bat_agent_1", "t2")).toBeNull();
    expect(await agentBatchNotice(db, "bat_me", "t1")).toBeNull();
  });
});

describe("Settings, Notifications", () => {
  const all = { assigned: true, comment: true, agent: true, sync: true };

  it("is every kind and no comment's words until I save, then what I saved", async () => {
    expect(await readNotificationSettings(db)).toEqual({ kinds: all, commentPreview: false });
    await saveNotificationSettings(db, { kinds: { ...all, sync: false }, commentPreview: true }, NOW);
    await saveNotificationSettings(db, { kinds: { ...all, comment: false }, commentPreview: true }, new Date(NOW.getTime() + 1_000));
    expect(await readNotificationSettings(db)).toEqual({ kinds: { ...all, comment: false }, commentPreview: true });
  });

  it("reads a saved value it no longer understands as the defaults", async () => {
    await db.insert(appSettings).values({ key: "notifications", value: { kinds: "all", commentPreview: 1 } });
    expect(await readNotificationSettings(db)).toEqual({ kinds: all, commentPreview: false });
  });
});
