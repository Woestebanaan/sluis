import { activityPageSchema, type ActivityPage, type WorkItem } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeActivityCursor, encodeActivityCursor, readActivity, type ActivityCursor } from "./activity";
import type { Connection } from "./client";
import { insertAppliedChange } from "./drafts";
import { draftBatches, drafts, workItemVersions } from "./schema";
import { seedSampleData } from "./seed";
import { upsertSyncedItems } from "./sync";
import { createTestDb } from "./test-support";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
  await seedSampleData(db());
  await db().insert(draftBatches).values({ id: "b1", author: "me" });
});

afterEach(async () => {
  await connection.close();
});

/** Through JSON and the schema, the way the web app gets it. */
const read = async (options: { before?: ActivityCursor; limit?: number; search?: string } = {}): Promise<ActivityPage> =>
  activityPageSchema.parse(JSON.parse(JSON.stringify(await readActivity(db(), options))));

/** Every entry, following the pages to the end. */
async function readAll(limit: number, search?: string): Promise<{ pages: ActivityPage[]; entries: ActivityPage["entries"] }> {
  const pages = [await read({ limit, ...(search ? { search } : {}) })];
  while (pages.at(-1)!.next) {
    const before = decodeActivityCursor(pages.at(-1)!.next!);
    expect(before).not.toBeNull();
    pages.push(await read({ limit, before: before!, ...(search ? { search } : {}) }));
    if (pages.length > 100) throw new Error("The pages never end");
  }
  return { pages, entries: pages.flatMap((page) => page.entries) };
}

const renamed = (item: WorkItem, revision: string, updatedAt: string): WorkItem => ({
  ...item,
  title: `${item.title} (renamed)`,
  updatedAt,
  source: { ...item.source, revision },
});

describe("readActivity", () => {
  it("lists what the sync stored, newest first, a page at a time", async () => {
    const { pages, entries } = await readAll(10);
    expect(pages.map((page) => page.entries.length)).toEqual([10, 10, 4]);
    expect(entries).toHaveLength(sampleItems.length);
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(sampleItems.length);
    const times = entries.map((entry) => Date.parse(entry.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    const newest = [...sampleItems].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]!;
    expect(entries[0]).toMatchObject({ kind: "synced", first: true, fields: [], item: { id: newest.id, title: newest.title } });
  });

  it("says what a version from the tool changed", async () => {
    const original = sampleItems[1]!;
    const changed = renamed(original, "rev-2", "2030-01-01T00:00:00.000Z");
    await upsertSyncedItems(db(), [{ workItem: changed, relations: [], raw: {}, people: [], sprints: [] }], new Date(changed.updatedAt), "poll");

    const [entry] = (await read({ limit: 1 })).entries;
    expect(entry).toMatchObject({
      kind: "synced",
      key: `version:${original.id}:rev-2`,
      first: false,
      fields: [{ label: "Title", from: original.title, to: changed.title }],
    });
  });

  it("shows a change made from here once, with its draft and what its version changed", async () => {
    const original = sampleItems[2]!;
    const changed = renamed(original, "rev-2", "2030-01-01T00:00:00.000Z");
    const op = { kind: "update" as const, itemId: original.id, fields: { title: changed.title } };
    await db().insert(drafts).values({ id: "d1", batchId: "b1", author: "agent", reason: "Clearer", op, state: "applied", appliedChangeId: "c1", createdAt: new Date("2030-01-01T00:00:00.000Z") });
    await insertAppliedChange(db(), {
      id: "c1",
      draftId: "d1",
      at: new Date("2030-01-01T00:00:01.000Z"),
      system: original.source.system,
      itemId: original.id,
      op,
      before: { item: original },
      after: { item: changed },
      response: null,
    });
    // The re-sync after the apply stores the version the change produced.
    await upsertSyncedItems(db(), [{ workItem: changed, relations: [], raw: {}, people: [], sprints: [] }], new Date(changed.updatedAt), "apply");

    const { entries } = await read();
    const about = entries.filter((entry) => entry.item?.id === original.id);
    expect(about.map((entry) => entry.kind)).toEqual(["applied", "synced"]);
    expect(about[0]).toMatchObject({
      key: "change:c1",
      at: "2030-01-01T00:00:01.000Z",
      item: { id: original.id, title: changed.title },
      change: { id: "c1", revision: "rev-2", revertible: true },
      draft: { id: "d1", author: "agent", reason: "Clearer" },
      fields: [{ label: "Title", from: original.title, to: changed.title }],
    });
    expect(about[0]?.kind === "applied" && about[0].change?.summary).toContain(changed.title);
    expect(about[1]).toMatchObject({ first: true });
  });

  it("puts drafts that wait for me on the first page only, and drafts that went nowhere in the timeline", async () => {
    const item = sampleItems[3]!;
    const at = (minute: number) => new Date(`2030-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`);
    const op = { kind: "update" as const, itemId: item.id, fields: { points: 3 } };
    await db().insert(drafts).values([
      { id: "open", batchId: "b1", author: "me", reason: "", op, createdAt: at(1) },
      { id: "failed", batchId: "b1", author: "me", reason: "", op, state: "failed", error: "Jira said no.", createdAt: at(2) },
      { id: "discarded", batchId: "b1", author: "agent", reason: "", op, state: "discarded", createdAt: at(3) },
      { id: "outdated", batchId: "b1", author: "agent", reason: "", op, state: "out_of_date", createdAt: at(4) },
      { id: "applied", batchId: "b1", author: "me", reason: "", op, state: "applied", createdAt: at(5) },
    ]);

    const first = await read({ limit: 3 });
    expect(first.waiting.map((draft) => draft.id)).toEqual(["failed", "open"]);
    expect(first.waiting[0]).toMatchObject({ error: "Jira said no.", item: { id: item.id } });
    expect(first.entries.map((entry) => [entry.kind, entry.key])).toEqual([
      ["applied", "draft:applied"],
      ["dropped", "draft:outdated"],
      ["dropped", "draft:discarded"],
    ]);
    const second = await read({ limit: 3, before: decodeActivityCursor(first.next!)! });
    expect(second.waiting).toEqual([]);
  });

  it("keeps entries from the same moment apart across pages", async () => {
    const moment = new Date("2030-01-01T00:00:00.000Z");
    await db()
      .insert(workItemVersions)
      .values(sampleItems.slice(0, 5).map((item, index) => ({ itemId: item.id, revision: `same-${index}`, data: item, validFrom: moment })));
    const { entries } = await readAll(2);
    const same = entries.filter((entry) => entry.at === moment.toISOString());
    expect(same).toHaveLength(5);
    expect(new Set(same.map((entry) => entry.key)).size).toBe(5);
    expect(entries).toHaveLength(sampleItems.length + 5);
  });

  it("names no item that isn't here, and still lists the entry", async () => {
    await db().insert(drafts).values({ id: "gone", batchId: "b1", author: "me", reason: "", op: { kind: "delete", itemId: "jira:jira/GONE-1" }, state: "discarded", createdAt: new Date("2030-01-01T00:00:00.000Z") });
    const [entry] = (await read({ limit: 1 })).entries;
    expect(entry).toMatchObject({ kind: "dropped", key: "draft:gone" });
    expect(entry?.item).toBeUndefined();
    expect(entry?.kind === "dropped" && entry.draft.summary).toContain("GONE-1");
  });

  it("links a new item that waits to its draft item, and one that went nowhere to nothing", async () => {
    const create = (tempId: string) => ({ kind: "create" as const, tempId, target: { system: "azure-devops" as const, project: "Phoenix", type: "User Story" }, fields: { title: "Test" } });
    await db()
      .insert(drafts)
      .values([
        { id: "waits", batchId: "b1", author: "me", reason: "", op: create("new:waits"), createdAt: new Date("2030-01-01T00:00:00.000Z") },
        { id: "dropped", batchId: "b1", author: "me", reason: "", op: create("new:dropped"), state: "discarded", createdAt: new Date("2030-01-02T00:00:00.000Z") },
      ]);
    const page = await read({ limit: 1 });
    expect(page.waiting.find((draft) => draft.id === "waits")?.item).toEqual({ id: "new:waits", system: "azure-devops", displayId: "New", title: "Test" });
    expect(page.entries[0]).toMatchObject({ kind: "dropped", key: "draft:dropped" });
    expect(page.entries[0]?.item).toBeUndefined();
  });
});

describe("which job found a change, and who made it", () => {
  it("says which job stored a version and who changed the item in the tool", async () => {
    const original = sampleItems[1]!;
    const changed = renamed(original, "rev-2", "2030-01-01T00:00:00.000Z");
    const by = { id: "jan@example.com", name: "Jan de Vries" };
    await upsertSyncedItems(db(), [{ workItem: changed, relations: [], raw: {}, people: [], sprints: [], changedBy: by }], new Date(changed.updatedAt), "poll");

    const [entry] = (await read({ limit: 1 })).entries;
    expect(entry).toMatchObject({ kind: "synced", job: "poll", by });
    // The sample data is what a first full sync stored, before anyone was known to change it.
    const first = (await read()).entries.find((other) => other.kind === "synced" && other.first);
    expect(first).toMatchObject({ job: "full" });
    expect(first?.kind === "synced" && first.by).toBeUndefined();
  });

  it("fills in who changed a version stored before the app kept that, from the same revision", async () => {
    const item = sampleItems[9]!;
    const by = { id: "sanne@example.com", name: "Sanne" };
    await upsertSyncedItems(db(), [{ workItem: item, relations: [], raw: {}, people: [], sprints: [], changedBy: by }], new Date(), "full");
    const entry = (await read()).entries.find((other) => other.item?.id === item.id);
    // Still the first full sync's version: the read of the same revision only says who.
    expect(entry).toMatchObject({ kind: "synced", job: "full", by, first: true });
    const [version] = await db().select().from(workItemVersions).where(eq(workItemVersions.itemId, item.id));
    expect(version?.changedBy).toEqual(by);
  });
});

describe("the activity page's search", () => {
  const ids = (entries: ActivityPage["entries"]) => entries.map((entry) => entry.item?.id).sort();

  it("keeps what happened to the items whose title has every word, on every page", async () => {
    expect(ids((await readAll(1, "coupon")).entries)).toEqual(["ado:azureDevOps/1216", "jira:jira/SHOP-18", "jira:jira/SHOP-25"]);
    expect(ids((await readAll(2, "Expired   CODES")).entries)).toEqual(["ado:azureDevOps/1216", "jira:jira/SHOP-18"]);
    expect((await readAll(5, "nothing like this")).entries).toEqual([]);
  });

  it("finds items by the start of their id, with or without the #", async () => {
    expect(ids((await readAll(10, "shop-1")).entries)).toEqual(["jira:jira/SHOP-1", "jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-18"]);
    expect(ids((await readAll(10, "#1207")).entries)).toEqual(["ado:azureDevOps/1207"]);
    expect(ids((await readAll(10, "1207")).entries)).toEqual(["ado:azureDevOps/1207"]);
  });

  it("takes % and _ in the search as they are", async () => {
    expect((await readAll(10, "%")).entries).toEqual([]);
    expect((await readAll(10, "_")).entries).toEqual([]);
  });

  it("keeps changes, drafts and drafts that wait about those items, and new items' drafts by their title", async () => {
    const gift = sampleItems[3]!;
    const delivery = sampleItems[2]!;
    const op = { kind: "update" as const, itemId: gift.id, fields: { points: 3 } };
    const changed = renamed(delivery, "rev-2", "2030-01-01T00:00:00.000Z");
    const change = { kind: "update" as const, itemId: delivery.id, fields: { title: changed.title } };
    const create = { kind: "create" as const, tempId: "new:gift", target: { system: "azure-devops" as const, project: "Phoenix", type: "User Story" }, fields: { title: "Gift cards in the checkout" } };
    await db()
      .insert(drafts)
      .values([
        { id: "waits", batchId: "b1", author: "me", reason: "", op, createdAt: new Date("2030-01-01T00:00:00.000Z") },
        { id: "dropped", batchId: "b1", author: "me", reason: "", op: create, state: "discarded", createdAt: new Date("2030-01-02T00:00:00.000Z") },
        { id: "d1", batchId: "b1", author: "me", reason: "", op: change, state: "applied", appliedChangeId: "c1", createdAt: new Date("2030-01-03T00:00:00.000Z") },
      ]);
    await insertAppliedChange(db(), { id: "c1", draftId: "d1", at: new Date("2030-01-03T00:00:01.000Z"), system: delivery.source.system, itemId: delivery.id, op: change, before: { item: delivery }, after: { item: changed }, response: null });

    const gifts = await read({ search: "gift" });
    expect(gifts.waiting.map((draft) => draft.id)).toEqual(["waits"]);
    expect(gifts.entries.map((entry) => entry.key)).toEqual(["draft:dropped", `version:${gift.id}:${gift.source.revision}`]);

    const coupons = await read({ search: "coupon" });
    expect(coupons.waiting).toEqual([]);

    const deliveries = await read({ search: "delivery date" });
    expect(deliveries.entries.map((entry) => entry.key)).toContain("change:c1");
  });

  it("lists everything for a search of only spaces", async () => {
    expect((await readAll(10, "   ")).entries).toHaveLength(sampleItems.length);
  });
});

describe("the activity cursor", () => {
  it("survives the trip through a URL", () => {
    const cursor = { at: "2030-01-01T00:00:00.123456Z", key: "version:jira:SHOP-1:7" };
    expect(decodeActivityCursor(encodeActivityCursor(cursor))).toEqual(cursor);
  });

  it("is null for anything it didn't give out", () => {
    expect(decodeActivityCursor("")).toBeNull();
    expect(decodeActivityCursor("not a cursor")).toBeNull();
    expect(decodeActivityCursor(Buffer.from(JSON.stringify({ at: "yesterday", key: "x" })).toString("base64url"))).toBeNull();
  });
});
