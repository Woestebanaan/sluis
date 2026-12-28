/**
 * A short id at the database (PLAN.md M40, "Several connections of one tool"): of the connection
 * that holds its item, whichever of its tool's that is.
 */
import { sampleItems } from "@planner/core/sample";
import type { WorkItem } from "@planner/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readItemConnection, readProjectConnection } from "./apply-reads";
import { idsNowIn, itemIdNow } from "./ids";
import { workItems } from "./schema";
import { seedSampleData } from "./seed";
import { saveSyncState, upsertSyncedItems } from "./sync";
import { createTestDb } from "./test-support";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
let test: TestDb;
const NOW = new Date("2026-12-26T10:00:00Z");
const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;

/** An item of the same tool in another connection of it, as its sync hands it on. */
const inConnection = (connection: string, key: string, project = "OPS") => {
  const { parentId: _parent, assignee: _assignee, sprint: _sprint, ...alone } = shop14;
  const workItem: WorkItem = { ...alone, id: `jira:${connection}/${key}`, source: { ...shop14.source, project, externalId: key } };
  return { workItem, relations: [], raw: {}, people: [], sprints: [] };
};

beforeAll(async () => {
  test = await createTestDb();
  await seedSampleData(test.db);
  // A second Jira site, "work", with a project of its own and one whose key the first has too.
  await saveSyncState(test.db, { source: "jira", connection: "jira" }, "SHOP", { lastPollAt: NOW });
  for (const project of ["OPS", "SHOP"]) await saveSyncState(test.db, { source: "jira", connection: "work" }, project, { lastPollAt: NOW });
  await upsertSyncedItems(test.db, [inConnection("work", "OPS-3"), inConnection("work", "SHOP-14", "SHOP"), inConnection("work", "SHOP-900", "SHOP")], NOW, "poll", "work");
});
afterAll(() => test.close());

describe("a short id, where the items are at hand", () => {
  it("is its item's id in the connection that holds it", async () => {
    // Only the second site has an OPS-3, and only the first a SHOP-1.
    expect(await itemIdNow(test.db, "jira:OPS-3")).toBe("jira:work/OPS-3");
    expect(await itemIdNow(test.db, "jira:SHOP-1")).toBe("jira:jira/SHOP-1");
    expect(await itemIdNow(test.db, "ado:1207")).toBe("ado:azureDevOps/1207");
  });

  it("is the first connection's where two hold an item of that key, and the next one's once the first's is removed", async () => {
    expect(await itemIdNow(test.db, "jira:SHOP-14")).toBe("jira:jira/SHOP-14");
    await test.db.update(workItems).set({ removedAt: NOW }).where(eq(workItems.id, "jira:jira/SHOP-14"));
    expect(await itemIdNow(test.db, "jira:SHOP-14")).toBe("jira:work/SHOP-14");
    await test.db.update(workItems).set({ removedAt: null }).where(eq(workItems.id, "jira:jira/SHOP-14"));
  });

  it("is the first connection's for an item nobody holds, and stays as it is when it says its connection or needs none", async () => {
    expect(await itemIdNow(test.db, "jira:NOPE-1")).toBe("jira:jira/NOPE-1");
    expect(await itemIdNow(test.db, "jira:work/SHOP-900")).toBe("jira:work/SHOP-900");
    expect(await itemIdNow(test.db, "jira:elsewhere/SHOP-1")).toBe("jira:elsewhere/SHOP-1");
    expect(await itemIdNow(test.db, "gh:acme/shop#12")).toBe("gh:acme/shop#12");
    expect(await itemIdNow(test.db, "new:1")).toBe("new:1");
  });

  it("brings a set of them to now in one read, and one it wasn't asked for to the first connection", async () => {
    const now = await idsNowIn(test.db, ["jira:OPS-3", "jira:SHOP-900", "jira:jira/SHOP-1"]);
    expect(["jira:OPS-3", "jira:SHOP-900", "jira:jira/SHOP-1", "jira:OPS-4"].map(now)).toEqual(["jira:work/OPS-3", "jira:work/SHOP-900", "jira:jira/SHOP-1", "jira:jira/OPS-4"]);
  });
});

describe("the connection of what's stored", () => {
  it("is an item's as its row says, and none for one that isn't stored", async () => {
    expect(await readItemConnection(test.db, "jira:work/OPS-3")).toBe("work");
    expect(await readItemConnection(test.db, "jira:jira/SHOP-14")).toBe("jira");
    expect(await readItemConnection(test.db, "jira:jira/NOPE-1")).toBeUndefined();
  });

  it("is a project's by the connection that reads it: the first of its tool's where two read that key", async () => {
    expect(await readProjectConnection(test.db, "jira", "OPS")).toBe("work");
    expect(await readProjectConnection(test.db, "jira", "SHOP")).toBe("jira");
    expect(await readProjectConnection(test.db, "jira", "NOPE")).toBeUndefined();
    // Another tool's project of the same key isn't it.
    expect(await readProjectConnection(test.db, "azure-devops", "OPS")).toBeUndefined();
  });
});
