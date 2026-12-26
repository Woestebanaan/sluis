import { and, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workItems } from "./schema";
import { countRealItems, seedScale, type ScaleCounts } from "./seed-scale";
import { createTestDb } from "./test-support";

describe("the generator for measuring at scale", () => {
  let test: Awaited<ReturnType<typeof createTestDb>>;
  let counts: ScaleCounts;
  beforeAll(async () => {
    test = await createTestDb();
    counts = await seedScale(test.db, { items: 4000, concurrency: 3 });
  }, 60_000);
  afterAll(() => test.close());

  it("makes about as many items as asked, in each tool's own levels", () => {
    expect(counts.items).toBeGreaterThan(3900);
    expect(counts.items).toBeLessThan(4200);
    const kinds = (source: string) => counts.bySourceAndKind.filter((row) => row.source === source).map((row) => row.kind);
    expect(kinds("jira")).toEqual(["bug", "epic", "story", "task"]);
    expect(kinds("azure-devops")).toEqual(["bug", "epic", "feature", "story", "task"]);
  });

  it("puts each stored parent one backlog level up, in the same project", async () => {
    const parent = alias(workItems, "parent");
    const pairs = await test.db
      .selectDistinct({ source: workItems.source, kind: workItems.kind, parentKind: parent.kind, sameProject: sql<boolean>`${workItems.project} = ${parent.project}` })
      .from(workItems)
      .innerJoin(parent, eq(parent.id, workItems.parentId));
    const allowed = new Set(["jira:story<epic", "jira:task<story", "jira:task<epic", "jira:bug<epic", "jira:bug<story", "azure-devops:feature<epic", "azure-devops:story<feature", "azure-devops:task<story", "azure-devops:bug<feature"]);
    for (const pair of pairs) {
      expect(allowed).toContain(`${pair.source}:${pair.kind}<${pair.parentKind}`);
      expect(pair.sameProject).toBe(true);
    }
  });

  it("leaves some items without a parent, and some with a parent that isn't stored", async () => {
    const parent = alias(workItems, "parent");
    const [orphans] = await test.db
      .select({ count: sql<number>`count(*)::int` })
      .from(workItems)
      .leftJoin(parent, eq(parent.id, workItems.parentId))
      .where(and(isNotNull(workItems.parentId), sql`${parent.id} is null`));
    const [withoutParent] = await test.db.select({ count: sql<number>`count(*)::int` }).from(workItems).where(sql`${workItems.parentId} is null and ${workItems.kind} = 'bug'`);
    expect(orphans!.count).toBeGreaterThan(0);
    expect(withoutParent!.count).toBeGreaterThan(100);
  });

  it("tells its own items from real ones, so a run never deletes real ones unasked", async () => {
    expect(await countRealItems(test.db)).toBe(0);
    await test.db.update(workItems).set({ raw: { key: "SHOP-1" } }).where(eq(workItems.id, "jira:jira/K1-1"));
    expect(await countRealItems(test.db)).toBe(1);
    await test.db.update(workItems).set({ raw: { generated: true } }).where(eq(workItems.id, "jira:jira/K1-1"));
  });
});
