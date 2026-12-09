import { buildTree, type Kind, type Source } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { workItems } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

const NOW = new Date("2026-11-10T08:00:00Z");

function row(id: string, kind: Kind, parentId: string | null, extra: { status?: "todo" | "in_progress" | "done" | "removed"; source?: Source; rank?: string } = {}) {
  const source = extra.source ?? "jira";
  return {
    id,
    source,
    project: "P",
    externalId: id.split(":")[1]!,
    url: `https://example.com/${id}`,
    kind,
    type: kind,
    title: `Title of ${id}`,
    status: extra.status ?? "todo",
    state: "To Do",
    parentId,
    rank: extra.rank ?? null,
    createdAt: NOW,
    updatedAt: NOW,
    revision: "1",
  };
}

async function places(ids?: string[]) {
  const rows = await db
    .select({ id: workItems.id, treeParent: workItems.treeParent, path: workItems.path, topId: workItems.topId, doneAbove: workItems.doneAbove })
    .from(workItems)
    .where(ids ? inArray(workItems.id, ids) : undefined);
  return Object.fromEntries(rows.map((r) => [r.id, { treeParent: r.treeParent, path: r.path, topId: r.topId, doneAbove: r.doneAbove }]));
}

describe("the graph's tree, kept with each item", () => {
  it("is the tree buildTree makes, for the sample data", async () => {
    await seedSampleData(db);
    const tree = buildTree(sampleItems);
    const stored = await places();
    for (const item of sampleItems) {
      if (item.status === "removed") {
        expect(stored[item.id]).toEqual({ treeParent: null, path: [], topId: null, doneAbove: false });
        continue;
      }
      const ancestors: string[] = [];
      for (let next = tree.parent.get(item.id); next !== undefined; next = tree.parent.get(next)) ancestors.unshift(next);
      expect(stored[item.id], item.id).toMatchObject({ treeParent: tree.parent.get(item.id) ?? null, path: ancestors, topId: ancestors[0] ?? item.id });
    }
  });

  it("puts items without a parent in their tool's group, and items whose parent isn't stored at the top", async () => {
    await db.insert(workItems).values([row("jira:E1", "epic", null), row("jira:B1", "bug", null), row("ado:3", "story", null, { source: "azure-devops" }), row("jira:S1", "story", "jira:MISSING")]);
    expect(await places()).toEqual({
      "jira:E1": { treeParent: null, path: [], topId: "jira:E1", doneAbove: false },
      "jira:B1": { treeParent: "group:jira:bug", path: ["group:jira:bug"], topId: "group:jira:bug", doneAbove: false },
      "ado:3": { treeParent: "group:azure-devops:story", path: ["group:azure-devops:story"], topId: "group:azure-devops:story", doneAbove: false },
      "jira:S1": { treeParent: null, path: [], topId: "jira:S1", doneAbove: false },
    });
  });

  it("follows a new parent with the whole subtree, and takes in children stored before their parent", async () => {
    await db.insert(workItems).values([row("jira:S1", "story", "jira:E1"), row("jira:T1", "task", "jira:S1"), row("jira:E2", "epic", null)]);
    expect((await places(["jira:T1"]))["jira:T1"]).toMatchObject({ path: ["jira:S1"], topId: "jira:S1" });
    // The epic arrives after its story and task.
    await db.insert(workItems).values(row("jira:E1", "epic", null));
    expect((await places(["jira:T1"]))["jira:T1"]).toMatchObject({ treeParent: "jira:S1", path: ["jira:E1", "jira:S1"], topId: "jira:E1" });
    // A move takes the task along.
    await db.update(workItems).set({ parentId: "jira:E2" }).where(eq(workItems.id, "jira:S1"));
    expect(await places(["jira:S1", "jira:T1"])).toEqual({
      "jira:S1": { treeParent: "jira:E2", path: ["jira:E2"], topId: "jira:E2", doneAbove: false },
      "jira:T1": { treeParent: "jira:S1", path: ["jira:E2", "jira:S1"], topId: "jira:E2", doneAbove: false },
    });
  });

  it("knows when something above is done, and forgets it when it's open again", async () => {
    await db.insert(workItems).values([row("jira:E1", "epic", null), row("jira:S1", "story", "jira:E1"), row("jira:T1", "task", "jira:S1")]);
    await db.update(workItems).set({ status: "done" }).where(eq(workItems.id, "jira:E1"));
    expect(await places(["jira:E1", "jira:S1", "jira:T1"])).toMatchObject({ "jira:E1": { doneAbove: false }, "jira:S1": { doneAbove: true }, "jira:T1": { doneAbove: true } });
    await db.update(workItems).set({ status: "in_progress" }).where(eq(workItems.id, "jira:E1"));
    expect(await places(["jira:S1", "jira:T1"])).toMatchObject({ "jira:S1": { doneAbove: false }, "jira:T1": { doneAbove: false } });
  });

  it("puts the children of a removed or deleted item at the top", async () => {
    await db.insert(workItems).values([row("jira:E1", "epic", null), row("jira:S1", "story", "jira:E1"), row("jira:T1", "task", "jira:S1"), row("jira:E2", "epic", null), row("jira:S2", "story", "jira:E2")]);
    await db.update(workItems).set({ status: "removed" }).where(eq(workItems.id, "jira:E1"));
    expect(await places(["jira:E1", "jira:S1", "jira:T1"])).toEqual({
      "jira:E1": { treeParent: null, path: [], topId: null, doneAbove: false },
      "jira:S1": { treeParent: null, path: [], topId: "jira:S1", doneAbove: false },
      "jira:T1": { treeParent: "jira:S1", path: ["jira:S1"], topId: "jira:S1", doneAbove: false },
    });
    await db.delete(workItems).where(eq(workItems.id, "jira:E2"));
    expect((await places(["jira:S2"]))["jira:S2"]).toEqual({ treeParent: null, path: [], topId: "jira:S2", doneAbove: false });
  });

  it("cuts a loop of parents once, at its lowest id, and places what hangs under it", async () => {
    await db.insert(workItems).values([row("jira:S2", "story", "jira:S1"), row("jira:S1", "story", "jira:S3"), row("jira:S3", "story", "jira:S2"), row("jira:T1", "task", "jira:S3")]);
    expect(await places()).toEqual({
      "jira:S1": { treeParent: null, path: [], topId: "jira:S1", doneAbove: false },
      "jira:S2": { treeParent: "jira:S1", path: ["jira:S1"], topId: "jira:S1", doneAbove: false },
      "jira:S3": { treeParent: "jira:S2", path: ["jira:S1", "jira:S2"], topId: "jira:S1", doneAbove: false },
      "jira:T1": { treeParent: "jira:S3", path: ["jira:S1", "jira:S2", "jira:S3"], topId: "jira:S1", doneAbove: false },
    });
    // An item that is its own parent is a top-level card, as in buildTree.
    await db.insert(workItems).values(row("jira:S9", "story", "jira:S9"));
    expect((await places(["jira:S9"]))["jira:S9"]).toEqual({ treeParent: null, path: [], topId: "jira:S9", doneAbove: false });
  });

  it("leaves a sync's upsert of unchanged parents alone", async () => {
    await db.insert(workItems).values([row("jira:E1", "epic", null), row("jira:S1", "story", "jira:E1")]);
    await db
      .insert(workItems)
      .values({ ...row("jira:S1", "story", "jira:E1"), title: "Renamed" })
      .onConflictDoUpdate({ target: workItems.id, set: { title: "Renamed" } });
    await db
      .insert(workItems)
      .values({ ...row("jira:S1", "story", null) })
      .onConflictDoUpdate({ target: workItems.id, set: { parentId: null } });
    expect((await places(["jira:S1"]))["jira:S1"]).toEqual({ treeParent: "group:jira:story", path: ["group:jira:story"], topId: "group:jira:story", doneAbove: false });
  });
});
