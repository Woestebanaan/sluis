/**
 * The seeded data: items and links survive being stored and read back (milestone 1's "Done
 * when").
 */
import { connectionOfId } from "@planner/core";
import { sampleRelations, sampleItems } from "@planner/core/sample";
import { count } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQuery } from "./query";
import { boards, duplicateCandidates, localLinks, people, placements, relations, workItems, workItemVersions } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

describe("the seeded data", () => {
  let test: TestDb;
  beforeAll(async () => {
    test = await createTestDb();
    await seedSampleData(test.db);
  });
  afterAll(() => test.close());

  const loaded = async () => {
    const { items, relations: links } = await runQuery(test.db, {});
    return { items, links };
  };

  it("stores every item and reads it back unchanged", async () => {
    const { items } = await loaded();
    // Read back, each says the connection it's kept under: the one its id names.
    expect(items).toEqual(sampleItems.map((item) => ({ ...item, source: { ...item.source, connection: connectionOfId(item.id) } })));
    expect(new Set(items.map((item) => item.source.connection))).toEqual(new Set(["jira", "azureDevOps"]));
  });

  it("stores every link and reads it back unchanged", async () => {
    const { links } = await loaded();
    const key = (r: { from: string; to: string; type: string }) => `${r.from}|${r.type}|${r.to}`;
    expect([...links].sort((a, b) => key(a).localeCompare(key(b)))).toEqual(
      [...sampleRelations].sort((a, b) => key(a).localeCompare(key(b))),
    );
  });

  it("stores the sample's possible duplicates, with the confirmed pair decided", async () => {
    const rows = await test.db.select().from(duplicateCandidates);
    expect(rows).toHaveLength(8);
    const confirmed = rows.filter((r) => r.decision === "same");
    expect(confirmed.map((r) => r.pairId)).toEqual(["ado:azureDevOps/1189~jira:jira/SHOP-9"]);
    expect(rows.every((r) => r.verdict === null)).toBe(true);
  });

  it("can be run twice without changing anything", async () => {
    const tables = { workItems, workItemVersions, relations, localLinks, people, boards, placements, duplicateCandidates };
    const counts = async () =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(tables).map(async ([name, table]) => {
            const [row] = await test.db.select({ n: count() }).from(table);
            return [name, row?.n] as const;
          }),
        ),
      );
    const before = await counts();
    expect(before).toEqual({
      workItems: 24,
      workItemVersions: 24,
      relations: 7,
      localLinks: 3,
      people: 4,
      boards: 2,
      placements: 19,
      duplicateCandidates: 8,
    });
    await seedSampleData(test.db);
    expect(await counts()).toEqual(before);
  });

  it("leaves rows it didn't create alone", async () => {
    await test.db.insert(people).values({ id: "other@example.com", name: "Someone else" });
    await seedSampleData(test.db);
    const rows = await test.db.select().from(people);
    expect(rows.map((p) => p.id)).toContain("other@example.com");
  });
});
