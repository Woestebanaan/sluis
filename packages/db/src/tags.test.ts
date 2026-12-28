import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { seedSampleData } from "./seed";
import { rebuildTags, readTags } from "./tags";
import { createTestDb } from "./test-support";
import { workItems } from "./schema";
import { eq } from "drizzle-orm";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});

afterEach(async () => {
  await close();
});

describe("the tags in use", () => {
  it("counts each project's tags on items that aren't removed, open ones apart, most used first", async () => {
    const tags = await readTags(db);
    expect(tags[0]).toMatchObject({ name: "payments", source: "azure-devops", project: "Phoenix", items: 4, openItems: 4 });
    expect(tags).toContainEqual(expect.objectContaining({ name: "payments", source: "jira", project: "SHOP", items: 1 }));
    // "reliability" and "Reliability" are two tags.
    expect(tags.filter((tag) => tag.name.toLowerCase() === "reliability")).toHaveLength(2);
  });

  it("gives a tag the color its board gives it, whatever its case, and none to the rest", async () => {
    const tags = await readTags(db);
    const ado = (name: string) => tags.find((tag) => tag.source === "azure-devops" && tag.name === name);
    expect(ado("payments")?.color).toEqual({ background: "#fbfd52", text: "#000000" });
    expect(ado("tech debt")?.color).toEqual({ background: "#e0e0e0", text: "#3a3a3a" });
    expect(ado("checkout")?.color).toBeUndefined();
    // Jira has no tag colors.
    expect(tags.find((tag) => tag.source === "jira" && tag.name === "payments")?.color).toBeUndefined();
  });

  it("follows the items when rebuilt", async () => {
    await db.update(workItems).set({ status: "removed" }).where(eq(workItems.id, "ado:azureDevOps/1224"));
    await db.update(workItems).set({ status: "done" }).where(eq(workItems.id, "ado:azureDevOps/1220"));
    expect(await rebuildTags(db)).toEqual({ tags: expect.any(Number) });
    const techDebt = (await readTags(db)).find((tag) => tag.name === "tech debt");
    expect(techDebt).toMatchObject({ items: 1, openItems: 0 });
  });
});
