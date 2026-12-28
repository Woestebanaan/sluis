import { buildTree, externalIdOf, SOURCE_SLOT, type Kind, type Source } from "@planner/core";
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
    connection: SOURCE_SLOT[source],
    project: "P",
    externalId: externalIdOf(id),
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
    .select({ id: workItems.id, treeParent: workItems.treeParent, path: workItems.path, topId: workItems.topId })
    .from(workItems)
    .where(ids ? inArray(workItems.id, ids) : undefined);
  return Object.fromEntries(rows.map((r) => [r.id, { treeParent: r.treeParent, path: r.path, topId: r.topId }]));
}

describe("the graph's tree, kept with each item", () => {
  it("is the tree buildTree makes, for the sample data", async () => {
    await seedSampleData(db);
    const tree = buildTree(sampleItems);
    const stored = await places();
    for (const item of sampleItems) {
      if (item.status === "removed") {
        expect(stored[item.id]).toEqual({ treeParent: null, path: [], topId: null });
        continue;
      }
      const ancestors: string[] = [];
      for (let next = tree.parent.get(item.id); next !== undefined; next = tree.parent.get(next)) ancestors.unshift(next);
      expect(stored[item.id], item.id).toMatchObject({ treeParent: tree.parent.get(item.id) ?? null, path: ancestors, topId: ancestors[0] ?? item.id });
    }
  });

  it("puts items without a parent in their tool's group, and items whose parent isn't stored at the top", async () => {
    await db.insert(workItems).values([row("jira:jira/E1", "epic", null), row("jira:jira/B1", "bug", null), row("ado:azureDevOps/3", "story", null, { source: "azure-devops" }), row("jira:jira/S1", "story", "jira:jira/MISSING")]);
    expect(await places()).toEqual({
      "jira:jira/E1": { treeParent: null, path: [], topId: "jira:jira/E1" },
      "jira:jira/B1": { treeParent: "group:jira:bug", path: ["group:jira:bug"], topId: "group:jira:bug" },
      "ado:azureDevOps/3": { treeParent: "group:azure-devops:story", path: ["group:azure-devops:story"], topId: "group:azure-devops:story" },
      "jira:jira/S1": { treeParent: null, path: [], topId: "jira:jira/S1" },
    });
  });

  it("follows a new parent with the whole subtree, and takes in children stored before their parent", async () => {
    await db.insert(workItems).values([row("jira:jira/S1", "story", "jira:jira/E1"), row("jira:jira/T1", "task", "jira:jira/S1"), row("jira:jira/E2", "epic", null)]);
    expect((await places(["jira:jira/T1"]))["jira:jira/T1"]).toMatchObject({ path: ["jira:jira/S1"], topId: "jira:jira/S1" });
    // The epic arrives after its story and task.
    await db.insert(workItems).values(row("jira:jira/E1", "epic", null));
    expect((await places(["jira:jira/T1"]))["jira:jira/T1"]).toMatchObject({ treeParent: "jira:jira/S1", path: ["jira:jira/E1", "jira:jira/S1"], topId: "jira:jira/E1" });
    // A move takes the task along.
    await db.update(workItems).set({ parentId: "jira:jira/E2" }).where(eq(workItems.id, "jira:jira/S1"));
    expect(await places(["jira:jira/S1", "jira:jira/T1"])).toEqual({
      "jira:jira/S1": { treeParent: "jira:jira/E2", path: ["jira:jira/E2"], topId: "jira:jira/E2" },
      "jira:jira/T1": { treeParent: "jira:jira/S1", path: ["jira:jira/E2", "jira:jira/S1"], topId: "jira:jira/E2" },
    });
  });

  it("puts the children of a removed or deleted item at the top", async () => {
    await db.insert(workItems).values([row("jira:jira/E1", "epic", null), row("jira:jira/S1", "story", "jira:jira/E1"), row("jira:jira/T1", "task", "jira:jira/S1"), row("jira:jira/E2", "epic", null), row("jira:jira/S2", "story", "jira:jira/E2")]);
    await db.update(workItems).set({ status: "removed" }).where(eq(workItems.id, "jira:jira/E1"));
    expect(await places(["jira:jira/E1", "jira:jira/S1", "jira:jira/T1"])).toEqual({
      "jira:jira/E1": { treeParent: null, path: [], topId: null },
      "jira:jira/S1": { treeParent: null, path: [], topId: "jira:jira/S1" },
      "jira:jira/T1": { treeParent: "jira:jira/S1", path: ["jira:jira/S1"], topId: "jira:jira/S1" },
    });
    await db.delete(workItems).where(eq(workItems.id, "jira:jira/E2"));
    expect((await places(["jira:jira/S2"]))["jira:jira/S2"]).toEqual({ treeParent: null, path: [], topId: "jira:jira/S2" });
  });

  it("cuts a loop of parents once, at its lowest id, and places what hangs under it", async () => {
    await db.insert(workItems).values([row("jira:jira/S2", "story", "jira:jira/S1"), row("jira:jira/S1", "story", "jira:jira/S3"), row("jira:jira/S3", "story", "jira:jira/S2"), row("jira:jira/T1", "task", "jira:jira/S3")]);
    expect(await places()).toEqual({
      "jira:jira/S1": { treeParent: null, path: [], topId: "jira:jira/S1" },
      "jira:jira/S2": { treeParent: "jira:jira/S1", path: ["jira:jira/S1"], topId: "jira:jira/S1" },
      "jira:jira/S3": { treeParent: "jira:jira/S2", path: ["jira:jira/S1", "jira:jira/S2"], topId: "jira:jira/S1" },
      "jira:jira/T1": { treeParent: "jira:jira/S3", path: ["jira:jira/S1", "jira:jira/S2", "jira:jira/S3"], topId: "jira:jira/S1" },
    });
    // An item that is its own parent is a top-level card, as in buildTree.
    await db.insert(workItems).values(row("jira:jira/S9", "story", "jira:jira/S9"));
    expect((await places(["jira:jira/S9"]))["jira:jira/S9"]).toEqual({ treeParent: null, path: [], topId: "jira:jira/S9" });
  });

  it("leaves a sync's upsert of unchanged parents alone", async () => {
    await db.insert(workItems).values([row("jira:jira/E1", "epic", null), row("jira:jira/S1", "story", "jira:jira/E1")]);
    await db
      .insert(workItems)
      .values({ ...row("jira:jira/S1", "story", "jira:jira/E1"), title: "Renamed" })
      .onConflictDoUpdate({ target: workItems.id, set: { title: "Renamed" } });
    await db
      .insert(workItems)
      .values({ ...row("jira:jira/S1", "story", null) })
      .onConflictDoUpdate({ target: workItems.id, set: { parentId: null } });
    expect((await places(["jira:jira/S1"]))["jira:jira/S1"]).toEqual({ treeParent: "group:jira:story", path: ["group:jira:story"], topId: "group:jira:story" });
  });
});
