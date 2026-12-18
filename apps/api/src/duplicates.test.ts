import { pairKey } from "@planner/core";
import { duplicateCandidates, localLinks, readItemDetail, seedSampleData, type Db } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  // No write tokens: deciding on duplicates must work without them, since it changes nothing in a tool.
  app = createPublicApp({
    db,
    env,
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    applier: createApplier({ db, writers: {}, log: () => {} }),
    values: testSettings({ "ai.duplicates.enabled": true }).values,
  });
});
afterEach(async () => {
  await close();
});

const pair = pairKey("jira:SHOP-14", "ado:1231");
const decide = (pairId: string, decision: string) =>
  app.request(`/api/duplicates/${encodeURIComponent(pairId)}/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }) });

describe("duplicates", () => {
  it("'Same work' records the decision and links them in this app, without a write token", async () => {
    await db.update(duplicateCandidates).set({ verdict: "duplicate", confidence: 0.91 }).where(eq(duplicateCandidates.pairId, pair));
    const response = await decide(pair, "same");
    const { results } = (await response.json()) as { results: { status: string; system?: string }[] };
    expect(results.map((r) => [r.status, r.system])).toEqual([
      ["applied", "app"],
      ["applied", "app"],
    ]);
    const [row] = await db.select().from(duplicateCandidates).where(eq(duplicateCandidates.pairId, pair));
    expect(row?.decision).toBe("same");
    expect((await db.select().from(localLinks)).some((link) => link.type === "duplicates" && [link.fromId, link.toId].sort().join() === ["ado:1231", "jira:SHOP-14"].sort().join())).toBe(true);
    expect((await readItemDetail(db, "jira:SHOP-14"))?.candidates.find((c) => c.id === pair)?.status).toBe("confirmed");
  });

  it("'Not the same' takes the pair off the suggestions for good", async () => {
    await decide(pair, "different");
    expect((await readItemDetail(db, "jira:SHOP-14"))?.candidates.some((c) => c.id === pair)).toBe(false);
    expect((await decide("not-a-pair", "same")).status).toBe(400);
  });
});
