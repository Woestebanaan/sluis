import { externalIdOf, type Relation, type SyncedItem, type ToolField } from "@planner/core";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { linkRowId } from "./mapping";
import { boards, people, personAccounts, placements, relations, sprints, syncState, tags, workItemTypes, workItems, workItemVersions } from "./schema";
import {
  countActiveItems,
  countItemsByType,
  markMissingRemoved,
  readBoards,
  readRawValues,
  readSyncState,
  readToolFieldLabels,
  readToolFields,
  replacePlacements,
  saveBoards,
  saveSprintsAndTypes,
  saveSyncState,
  saveToolFields,
  saveTypes,
  upsertSprints,
  upsertSyncedItems,
} from "./sync";
import { readItemAttachments } from "./attachments";
import { accountIn, readPeopleAccounts, readStoredItem } from "./apply-reads";
import { readItemComments } from "./items";
import { rebuildTags } from "./tags";
import { createTestDb } from "./test-support";
import { safeErrorText, type Db } from "./client";

const NOW = new Date("2026-11-06T10:00:00.000Z");

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(async () => {
  await close();
});
beforeEach(async () => {
  await db.execute(sql`TRUNCATE work_items, relations, people, sprints, boards, placements, work_item_types, tool_fields, sync_state, tags CASCADE`);
});

function synced(id: string, overrides: Partial<SyncedItem["workItem"]> & { revision?: string; relations?: Relation[]; raw?: unknown; people?: SyncedItem["people"]; sprints?: SyncedItem["sprints"] } = {}): SyncedItem {
  const { revision, relations: links, raw, people: persons, sprints: sprintList, ...item } = overrides;
  return {
    workItem: {
      id,
      kind: "task",
      title: `Title of ${id}`,
      status: "todo",
      labels: [],
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      source: { system: "jira", project: "SHOP", externalId: externalIdOf(id), url: `https://x/${id}`, type: "Task", state: "To Do", revision: revision ?? "r1" },
      ...item,
    },
    relations: links ?? [],
    raw: raw ?? { id },
    people: persons ?? [],
    sprints: sprintList ?? [],
  };
}

const link = (from: string, to: string, type: Relation["type"] = "blocks"): Relation => ({
  from,
  to,
  type,
  source: { system: "jira", rawType: "Blocks", linkId: "1" },
});

const item = async (id: string) => (await db.select().from(workItems).where(eq(workItems.id, id)))[0];
const versions = (id: string) => db.select().from(workItemVersions).where(eq(workItemVersions.itemId, id));
const links = () => db.select().from(relations);

describe("what a read stored, for notifications", () => {
  const comment = (itemId: string, id: string, author = "priya@example.com") => ({
    id: `${itemId}/${id}`,
    itemId,
    author: { id: author, name: "Priya Shah" },
    body: `Comment ${id}`,
    createdAt: "2026-11-06T09:00:00.000Z",
  });

  it("says an item is new, and who it was assigned to before", async () => {
    const first = await upsertSyncedItems(db, [synced("ado:azureDevOps/1", { assignee: { id: "sanne@example.com", name: "Sanne" } })], NOW, "poll");
    expect(first.observations).toEqual([{ itemId: "ado:azureDevOps/1", isNew: true, assigneeBefore: null, newComments: [] }]);

    const second = await upsertSyncedItems(db, [synced("ado:azureDevOps/1", { revision: "r2", assignee: { id: "me@example.com", name: "Me" } })], NOW, "poll");
    expect(second.observations).toEqual([{ itemId: "ado:azureDevOps/1", isNew: false, assigneeBefore: "sanne@example.com", newComments: [] }]);
  });

  it("names the comments it hadn't stored, and none for a read without comments", async () => {
    await upsertSyncedItems(db, [{ ...synced("ado:azureDevOps/2"), comments: [comment("ado:azureDevOps/2", "1")] }], NOW, "poll");
    const again = await upsertSyncedItems(db, [{ ...synced("ado:azureDevOps/2", { revision: "r2" }), comments: [comment("ado:azureDevOps/2", "1"), comment("ado:azureDevOps/2", "2")] }], NOW, "poll");
    expect(again.observations[0]?.newComments.map((entry) => entry.id)).toEqual(["ado:azureDevOps/2/2"]);

    const without = await upsertSyncedItems(db, [synced("ado:azureDevOps/2", { revision: "r3" })], NOW, "poll");
    expect(without.observations[0]?.newComments).toEqual([]);
    expect((await readItemComments(db, "ado:azureDevOps/2")).map((entry) => entry.id)).toEqual(["ado:azureDevOps/2/1", "ado:azureDevOps/2/2"]);
  });
});

describe("upsertSyncedItems", () => {
  it("does nothing for an empty page", async () => {
    await expect(upsertSyncedItems(db, [], NOW, "poll")).resolves.toEqual({ changedIds: [], observations: [] });
  });

  it("inserts new items with a first version", async () => {
    const result = await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    expect(result.changedIds).toEqual(["jira:jira/A-1"]);
    expect(await item("jira:jira/A-1")).toMatchObject({ title: "Title of jira:jira/A-1", syncedAt: NOW, removedAt: null });
    expect(await versions("jira:jira/A-1")).toMatchObject([{ revision: "r1", validFrom: new Date("2026-11-01T00:00:00.000Z") }]);
  });

  it("keeps the old version and adds one for a new revision, from when the tool says it changed", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    const result = await upsertSyncedItems(db, [synced("jira:jira/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", title: "New" })], NOW, "poll");
    expect(result.changedIds).toEqual(["jira:jira/A-1"]);
    expect((await item("jira:jira/A-1"))?.title).toBe("New");

    const rows = (await versions("jira:jira/A-1")).sort((a, b) => a.revision.localeCompare(b.revision));
    expect(rows.map((row) => [row.revision, row.validFrom.toISOString()])).toEqual([
      ["r1", "2026-11-01T00:00:00.000Z"],
      ["r2", "2026-11-02T00:00:00.000Z"],
    ]);
    expect((rows[1]?.data as { title: string }).title).toBe("New");
  });

  it("adds no version when the revision is the same, as when a poll overlaps", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    const result = await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    expect(result.changedIds).toEqual([]);
    expect(await versions("jira:jira/A-1")).toHaveLength(1);
  });

  it("stores planning dates as days, and clears one the tool no longer has", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { startDate: "2026-11-09", endDate: "2026-11-20" })], NOW, "poll");
    expect(await item("jira:jira/A-1")).toMatchObject({ startDate: "2026-11-09", endDate: "2026-11-20" });
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", endDate: "2026-11-27" })], NOW, "poll");
    expect(await item("jira:jira/A-1")).toMatchObject({ startDate: null, endDate: "2026-11-27" });
  });

  it("gives a revision stored before the app read dates its dates, without a new version", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1"), synced("jira:jira/A-2")], NOW, "poll");
    const result = await upsertSyncedItems(db, [synced("jira:jira/A-1", { endDate: "2026-11-20" }), synced("jira:jira/A-2")], NOW, "poll");
    expect(result.changedIds).toEqual([]);
    const stored = await versions("jira:jira/A-1");
    expect(stored).toHaveLength(1);
    expect(stored[0]?.data).toMatchObject({ id: "jira:jira/A-1", title: "Title of jira:jira/A-1", endDate: "2026-11-20" });
    expect((await versions("jira:jira/A-2"))[0]?.data).not.toHaveProperty("endDate");
  });

  it("still refreshes the row when only our mapping changed", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { kind: "task" })], NOW, "poll");
    const later = new Date("2026-11-07T00:00:00.000Z");
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { kind: "bug" })], later, "poll");
    expect(await item("jira:jira/A-1")).toMatchObject({ kind: "bug", syncedAt: later });
    expect(await versions("jira:jira/A-1")).toHaveLength(1);
  });

  it("won't let a slow read overwrite something newer", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", title: "Newer" })], NOW, "poll");
    const result = await upsertSyncedItems(db, [synced("jira:jira/A-1", { revision: "r1", updatedAt: "2026-11-01T00:00:00.000Z", title: "Older", relations: [link("jira:jira/A-1", "jira:jira/A-2")] })], NOW, "poll");
    expect(result).toEqual({ changedIds: [], observations: [] });
    expect((await item("jira:jira/A-1"))?.title).toBe("Newer");
    expect(await links()).toEqual([]);
  });

  it("keeps the rank it stored for an item whose place a read didn't see, and replaces it when a read did (PLAN.md M34)", async () => {
    await upsertSyncedItems(db, [synced("gh:acme/shop#1", { rank: "000004" })], NOW, "poll");
    // A read of what changed: a new title, and no place in the list.
    await upsertSyncedItems(db, [{ ...synced("gh:acme/shop#1", { revision: "r2", title: "Renamed" }), rankUnread: true }], NOW, "poll");
    expect(await item("gh:acme/shop#1")).toMatchObject({ title: "Renamed", rank: "000004" });
    // A whole read again: the place it has now, and none when the tool has none for it.
    await upsertSyncedItems(db, [synced("gh:acme/shop#1", { revision: "r3", rank: "000001" })], NOW, "poll");
    expect((await item("gh:acme/shop#1"))?.rank).toBe("000001");
    await upsertSyncedItems(db, [synced("gh:acme/shop#1", { revision: "r4" })], NOW, "poll");
    expect((await item("gh:acme/shop#1"))?.rank).toBeNull();
    // An item first seen in a read of what changed has no rank yet, and sorts last until a whole read.
    await upsertSyncedItems(db, [{ ...synced("gh:acme/shop#2"), rankUnread: true }], NOW, "poll");
    expect((await item("gh:acme/shop#2"))?.rank).toBeNull();
  });

  it("keeps the newest when one item appears twice in a page", async () => {
    await upsertSyncedItems(
      db,
      [
        synced("jira:jira/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", title: "Newer" }),
        synced("jira:jira/A-1", { revision: "r1", updatedAt: "2026-11-01T00:00:00.000Z", title: "Older" }),
      ],
      NOW,
      "poll",
    );
    expect((await item("jira:jira/A-1"))?.title).toBe("Newer");
  });

  it("clears the removed mark when an item comes back", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    await markMissingRemoved(db, { connection: "jira", project: "SHOP", seenIds: new Set(), now: NOW });
    expect((await item("jira:jira/A-1"))?.removedAt).toEqual(NOW);
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    expect(await item("jira:jira/A-1")).toMatchObject({ removedAt: null, status: "todo" });
  });

  it("handles more rows than fit in one statement", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => synced(`jira:jira/A-${i}`));
    const result = await upsertSyncedItems(db, many, NOW, "poll");
    expect(result.changedIds).toHaveLength(1200);
    await expect(countActiveItems(db, "jira", "SHOP")).resolves.toBe(1200);
  });
});

describe("attachments", () => {
  const file = (itemId: string, id: string, name: string, createdAt?: string) => ({
    id: `${itemId}/${id}`,
    itemId,
    name,
    size: 1_024,
    url: `https://example.atlassian.net/rest/api/3/attachment/content/${id}`,
    ...(createdAt ? { createdAt } : {}),
  });

  it("replace an item's files when the read has them, and stay when it doesn't", async () => {
    const first = { ...synced("jira:jira/SHOP-1"), attachments: [file("jira:jira/SHOP-1", "2", "b.png", "2026-11-02T10:00:00.000Z"), file("jira:jira/SHOP-1", "1", "a.pdf", "2026-11-01T10:00:00.000Z")] };
    await upsertSyncedItems(db, [first], NOW, "poll");
    expect((await readItemAttachments(db, "jira:jira/SHOP-1")).map((one) => one.name)).toEqual(["a.pdf", "b.png"]);

    await upsertSyncedItems(db, [synced("jira:jira/SHOP-1", { revision: "r2", updatedAt: "2026-11-03T00:00:00.000Z" })], NOW, "poll");
    expect(await readItemAttachments(db, "jira:jira/SHOP-1")).toHaveLength(2);

    // One deleted in the tool goes; one without a date comes first.
    const later = { ...synced("jira:jira/SHOP-1", { revision: "r3", updatedAt: "2026-11-04T00:00:00.000Z" }), attachments: [file("jira:jira/SHOP-1", "2", "b.png", "2026-11-02T10:00:00.000Z"), file("jira:jira/SHOP-1", "3", "c.txt")] };
    await upsertSyncedItems(db, [later], NOW, "poll");
    expect(await readItemAttachments(db, "jira:jira/SHOP-1")).toEqual([
      { id: "jira:jira/SHOP-1/3", itemId: "jira:jira/SHOP-1", name: "c.txt", size: 1_024, url: "https://example.atlassian.net/rest/api/3/attachment/content/3" },
      { id: "jira:jira/SHOP-1/2", itemId: "jira:jira/SHOP-1", name: "b.png", size: 1_024, url: "https://example.atlassian.net/rest/api/3/attachment/content/2", createdAt: "2026-11-02T10:00:00.000Z" },
    ]);
  });

  it("go with their item when it's forgotten", async () => {
    await upsertSyncedItems(db, [{ ...synced("jira:jira/SHOP-2"), attachments: [file("jira:jira/SHOP-2", "1", "a.pdf")] }], NOW, "poll");
    await db.delete(workItems).where(eq(workItems.id, "jira:jira/SHOP-2"));
    expect(await readItemAttachments(db, "jira:jira/SHOP-2")).toEqual([]);
  });
});

describe("comments", () => {
  const comment = (itemId: string, id: string, body: string, createdAt: string) => ({ id: `${itemId}/${id}`, itemId, author: { id: "sanne@example.com", name: "Sanne de Vries" }, body, createdAt });

  it("replaces an item's discussion when the read has it, and keeps it when it doesn't", async () => {
    const first = { ...synced("jira:jira/SHOP-1"), comments: [comment("jira:jira/SHOP-1", "1", "One", "2026-11-01T10:00:00.000Z"), comment("jira:jira/SHOP-1", "2", "Two", "2026-11-02T10:00:00.000Z")] };
    await upsertSyncedItems(db, [first], NOW, "poll");
    expect((await readItemComments(db, "jira:jira/SHOP-1")).map((one) => one.body)).toEqual(["One", "Two"]);

    // Read without its comments: what's stored stays.
    await upsertSyncedItems(db, [synced("jira:jira/SHOP-1", { revision: "r2", updatedAt: "2026-11-03T00:00:00.000Z" })], NOW, "poll");
    expect(await readItemComments(db, "jira:jira/SHOP-1")).toHaveLength(2);

    // Read with them: one deleted in the tool goes, a new one comes.
    const later = { ...synced("jira:jira/SHOP-1", { revision: "r3", updatedAt: "2026-11-04T00:00:00.000Z" }), comments: [comment("jira:jira/SHOP-1", "2", "Two", "2026-11-02T10:00:00.000Z"), comment("jira:jira/SHOP-1", "3", "Three", "2026-11-04T10:00:00.000Z")] };
    await upsertSyncedItems(db, [later], NOW, "poll");
    expect(await readItemComments(db, "jira:jira/SHOP-1")).toEqual([
      { id: "jira:jira/SHOP-1/2", itemId: "jira:jira/SHOP-1", author: { id: "sanne@example.com", name: "Sanne de Vries" }, body: "Two", createdAt: "2026-11-02T10:00:00.000Z" },
      { id: "jira:jira/SHOP-1/3", itemId: "jira:jira/SHOP-1", author: { id: "sanne@example.com", name: "Sanne de Vries" }, body: "Three", createdAt: "2026-11-04T10:00:00.000Z" },
    ]);
  });

  it("go with their item when it's forgotten", async () => {
    await upsertSyncedItems(db, [{ ...synced("jira:jira/SHOP-2"), comments: [comment("jira:jira/SHOP-2", "1", "One", "2026-11-01T10:00:00.000Z")] }], NOW, "poll");
    await db.delete(workItems).where(eq(workItems.id, "jira:jira/SHOP-2"));
    expect(await readItemComments(db, "jira:jira/SHOP-2")).toEqual([]);
  });
});

describe("links", () => {
  it("stores a link reported by both ends once", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [link("jira:jira/A-1", "jira:jira/A-2")] }), synced("jira:jira/A-2", { relations: [link("jira:jira/A-1", "jira:jira/A-2")] })], NOW, "poll");
    expect(await links()).toHaveLength(1);
  });

  it("removes a link the item no longer reports", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [link("jira:jira/A-1", "jira:jira/A-2"), link("jira:jira/A-1", "jira:jira/A-3")] })], NOW, "poll");
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [link("jira:jira/A-1", "jira:jira/A-3")] })], NOW, "poll");
    expect((await links()).map((row) => row.toId)).toEqual(["jira:jira/A-3"]);
  });

  it("removes it when either end stops reporting it, whichever end that is", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [link("jira:jira/A-1", "jira:jira/A-2")] })], NOW, "poll");
    await upsertSyncedItems(db, [synced("jira:jira/A-2", { relations: [] })], NOW, "poll");
    expect(await links()).toEqual([]);
  });

  it("adds a link when only the edited end is read, as Azure DevOps leaves the other end's revision alone", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1"), synced("jira:jira/A-2")], NOW, "poll");
    await upsertSyncedItems(db, [synced("jira:jira/A-2", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", relations: [link("jira:jira/A-1", "jira:jira/A-2")] })], NOW, "poll");
    expect((await links()).map((row) => `${row.fromId}>${row.toId}`)).toEqual(["jira:jira/A-1>jira:jira/A-2"]);
    expect((await item("jira:jira/A-1"))?.revision).toBe("r1");
  });

  it("leaves the other tool's links alone", async () => {
    const other: Relation = { from: "jira:jira/A-1", to: "ado:azureDevOps/9", type: "relates", source: { system: "azure-devops", rawType: "Related" } };
    await db.insert(relations).values({ id: linkRowId(other), fromId: other.from, toId: other.to, type: other.type, sourceSystem: "azure-devops", rawType: "Related" });
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [] })], NOW, "poll");
    expect(await links()).toHaveLength(1);
  });

  it("stores links to items we don't hold, such as in a project we don't read", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [link("jira:jira/A-1", "jira:jira/OTHER-5")] })], NOW, "poll");
    expect((await links())[0]?.toId).toBe("jira:jira/OTHER-5");
  });

  it("keeps the comment and link id", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { relations: [{ ...link("jira:jira/A-1", "jira:jira/A-2"), comment: "because" }] })], NOW, "poll");
    expect((await links())[0]).toMatchObject({ comment: "because", linkId: "1", rawType: "Blocks" });
  });
});

describe("people", () => {
  const accounts = async () => (await db.select().from(personAccounts)).map((row) => `${row.personId} ${row.connection} (${row.source}): ${row.account}`).sort();

  it("merges the same email seen in two tools, with the account each connection knows them by", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { people: [{ id: "s@example.com", name: "Sanne", account: "acc" }] })], NOW, "poll");
    const inAdo = { ...synced("ado:azureDevOps/7").workItem.source, system: "azure-devops" as const, project: "Phoenix" };
    await upsertSyncedItems(db, [synced("ado:azureDevOps/7", { source: inAdo, people: [{ id: "s@example.com", name: "Sanne V", account: "s@example.com" }] })], NOW, "poll");
    expect(await db.select().from(people)).toEqual([{ id: "s@example.com", name: "Sanne V" }]);
    expect(await accounts()).toEqual(["s@example.com azureDevOps (azure-devops): s@example.com", "s@example.com jira (jira): acc"]);
  });

  it("merges sightings of one person within a page", async () => {
    await upsertSyncedItems(
      db,
      [synced("jira:jira/A-1", { people: [{ id: "s@example.com", name: "Sanne", account: "acc" }] }), synced("jira:jira/A-2", { people: [{ id: "s@example.com", name: "Sanne" }] })],
      NOW,
      "poll",
    );
    expect(await db.select().from(people)).toEqual([{ id: "s@example.com", name: "Sanne" }]);
    // A sighting without an account doesn't take away the one that's known.
    expect(await accounts()).toEqual(["s@example.com jira (jira): acc"]);
  });

  it("keeps a person's account in each connection of one tool: two sites know them by another id (M40)", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { people: [{ id: "s@example.com", name: "Sanne", account: "acc-here" }] })], NOW, "poll", "jira");
    await upsertSyncedItems(db, [synced("jira:work/A-1", { people: [{ id: "s@example.com", name: "Sanne", account: "acc-at-work" }] })], NOW, "poll", "work");
    expect(await accounts()).toEqual(["s@example.com jira (jira): acc-here", "s@example.com work (jira): acc-at-work"]);
    const sanne = (await readPeopleAccounts(db, ["s@example.com"])).get("s@example.com")!;
    expect([accountIn(sanne, "work", "jira"), accountIn(sanne, "jira", "jira")]).toEqual(["acc-at-work", "acc-here"]);
    // A connection of the tool that hasn't seen them names them as the tool's first that has; another tool knows nothing of them.
    expect([accountIn(sanne, "elsewhere", "jira"), accountIn(sanne, "constructor", "jira")]).toEqual(["acc-here", "acc-here"]);
    expect(accountIn(sanne, "azureDevOps", "azure-devops")).toBeNull();
    // Seen again with another account there, the newer one counts.
    await upsertSyncedItems(db, [synced("jira:work/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", people: [{ id: "s@example.com", name: "Sanne", account: "acc-renewed" }] })], NOW, "poll", "work");
    expect(await accounts()).toEqual(["s@example.com jira (jira): acc-here", "s@example.com work (jira): acc-renewed"]);
  });
});

describe("an item two connections read (M40, choice 5)", () => {
  const issue = (title: string, updatedAt = "2026-11-01T00:00:00.000Z") =>
    synced("gh:acme/shop#12", { title, updatedAt, source: { ...synced("gh:acme/shop#12").workItem.source, system: "github", project: "acme/shop", revision: updatedAt } });
  const stored = async () => (await db.select({ connection: workItems.connection, title: workItems.title }).from(workItems).where(eq(workItems.id, "gh:acme/shop#12")))[0];

  it("is one item, of the first connection in order that holds it", async () => {
    await upsertSyncedItems(db, [issue("As theirs reads it")], NOW, "poll", "theirs");
    expect(await stored()).toEqual({ connection: "theirs", title: "As theirs reads it" });
    // One that comes before it takes it over.
    await upsertSyncedItems(db, [issue("As mine reads it")], NOW, "poll", "mine");
    expect(await stored()).toEqual({ connection: "mine", title: "As mine reads it" });
    // And keeps it: the later one's read changes nothing, however new.
    const again = await upsertSyncedItems(db, [issue("As theirs reads it later", "2026-12-01T00:00:00.000Z")], NOW, "poll", "theirs");
    expect(again.changedIds).toEqual([]);
    expect(await stored()).toEqual({ connection: "mine", title: "As mine reads it" });
    expect(await db.select().from(workItems)).toHaveLength(1);
    // The connection under the tool's own name comes before any of my own naming.
    await upsertSyncedItems(db, [issue("As github reads it", "2026-12-02T00:00:00.000Z")], NOW, "poll", "github");
    expect((await stored())?.connection).toBe("github");
  });

  it("goes to the next connection that reads it once the first's copy is removed", async () => {
    await upsertSyncedItems(db, [issue("As mine reads it")], NOW, "poll", "mine");
    await db.update(workItems).set({ removedAt: NOW, status: "removed" }).where(eq(workItems.id, "gh:acme/shop#12"));
    await upsertSyncedItems(db, [issue("As theirs reads it", "2026-12-01T00:00:00.000Z")], NOW, "poll", "theirs");
    expect(await stored()).toEqual({ connection: "theirs", title: "As theirs reads it" });
  });

  it("stays with its connection at the read after an apply, which names none", async () => {
    await upsertSyncedItems(db, [issue("As theirs reads it")], NOW, "poll", "theirs");
    await upsertSyncedItems(db, [issue("Changed from here", "2026-12-01T00:00:00.000Z")], NOW, "apply");
    expect(await stored()).toEqual({ connection: "theirs", title: "Changed from here" });
  });

  it("is two items where the tool's ids are one site's: each connection's SHOP-14 is its own", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/SHOP-14", { title: "Here" })], NOW, "poll", "jira");
    await upsertSyncedItems(db, [synced("jira:work/SHOP-14", { title: "At work" })], NOW, "poll", "work");
    const rows = await db.select({ id: workItems.id, connection: workItems.connection }).from(workItems).orderBy(workItems.id);
    expect(rows).toEqual([
      { id: "jira:jira/SHOP-14", connection: "jira" },
      { id: "jira:work/SHOP-14", connection: "work" },
    ]);
  });
});

describe("sprints", () => {
  it("doesn't blank a sprint's dates when an item only knows its name", async () => {
    await upsertSprints(db, [{ id: "ado:azureDevOps/P\\S1", source: "azure-devops", name: "S1", start: "2026-10-01T00:00:00.000Z", end: "2026-10-14T00:00:00.000Z", state: "active" }]);
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { sprints: [{ id: "ado:azureDevOps/P\\S1", source: "azure-devops", name: "S1" }] })], NOW, "poll");
    expect((await db.select().from(sprints))[0]).toMatchObject({ start: new Date("2026-10-01T00:00:00.000Z"), state: "active" });
  });
});

describe("markMissingRemoved", () => {
  it("marks only what wasn't seen, in this project and tool", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1"), synced("jira:jira/A-2")], NOW, "poll");
    await upsertSyncedItems(db, [synced("jira:jira/B-1", { source: { system: "jira", project: "OTHER", externalId: "B-1", url: "https://x", type: "Task", state: "To Do", revision: "r1" } })], NOW, "poll");
    const removed = await markMissingRemoved(db, { connection: "jira", project: "SHOP", seenIds: new Set(["jira:jira/A-1"]), now: NOW });
    expect(removed).toEqual(["jira:jira/A-2"]);
    expect(await item("jira:jira/A-2")).toMatchObject({ status: "removed", removedAt: NOW });
    expect((await item("jira:jira/B-1"))?.removedAt).toBeNull();
  });

  it("doesn't mark something twice, which would lose when it was removed", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    await markMissingRemoved(db, { connection: "jira", project: "SHOP", seenIds: new Set(), now: NOW });
    const later = new Date("2026-11-07T00:00:00.000Z");
    await expect(markMissingRemoved(db, { connection: "jira", project: "SHOP", seenIds: new Set(), now: later })).resolves.toEqual([]);
    expect((await item("jira:jira/A-1"))?.removedAt).toEqual(NOW);
  });
});

describe("counting", () => {
  it("counts per type, leaving out what's gone from the tool but keeping Azure DevOps' Removed state", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1"), synced("jira:jira/A-2"), synced("jira:jira/A-3", { status: "removed" })], NOW, "poll");
    await markMissingRemoved(db, { connection: "jira", project: "SHOP", seenIds: new Set(["jira:jira/A-1", "jira:jira/A-3"]), now: NOW });
    await expect(countItemsByType(db, "jira", "SHOP")).resolves.toEqual({ Task: 2 });
    await expect(countActiveItems(db, "jira", "SHOP")).resolves.toBe(2);
  });
});

describe("types", () => {
  const type = (name: string, project = "SHOP") => ({ source: "jira" as const, project, name, kind: "story" as const, states: [] });

  it("replaces a project's types, and leaves projects not in the list alone", async () => {
    await saveTypes(db, "jira", [type("Old"), type("Keep", "OTHER")]);
    await saveTypes(db, "jira", [type("New")]);
    expect((await db.select().from(workItemTypes)).map((row) => row.name).sort()).toEqual(["Keep", "New"]);
  });

  it("does nothing for an empty list", async () => {
    await saveTypes(db, "jira", [type("Old")]);
    await saveTypes(db, "jira", []);
    expect(await db.select().from(workItemTypes)).toHaveLength(1);
  });
});

describe("a project's own fields (PLAN.md M35)", () => {
  const field = (id: string, project = "SHOP", overrides: Partial<ToolField> = {}): ToolField => ({
    source: "jira",
    project,
    type: "Story",
    id,
    name: id,
    fieldType: "oneOf",
    toolType: "option select",
    options: [{ id: "1", name: "Kassa" }],
    writable: true,
    required: false,
    ...overrides,
  });

  it("replaces the fields of a project read whole, so one gone from its tool goes, and leaves a project that wasn't read alone", async () => {
    await saveToolFields(db, "jira", [
      { source: "jira", project: "SHOP", fields: [field("customfield_1"), field("customfield_2")] },
      { source: "jira", project: "OTHER", fields: [field("customfield_9", "OTHER")] },
    ]);
    await saveToolFields(db, "jira", [{ source: "jira", project: "SHOP", fields: [field("customfield_2", "SHOP", { name: "Team", options: null })] }]);
    await expect(readToolFields(db, "jira", "SHOP")).resolves.toEqual([field("customfield_2", "SHOP", { name: "Team", options: null })]);
    await expect(readToolFields(db, "jira", "OTHER")).resolves.toEqual([field("customfield_9", "OTHER")]);
  });

  it("empties a project whose fields were read and are none, and keeps the same field on two types apart", async () => {
    await saveToolFields(db, "jira", [{ source: "jira", project: "SHOP", fields: [field("customfield_1"), field("customfield_1", "SHOP", { type: "Bug" })] }]);
    expect((await readToolFields(db, "jira", "SHOP")).map((one) => one.type)).toEqual(["Bug", "Story"]);
    await saveToolFields(db, "jira", [{ source: "jira", project: "SHOP", fields: [] }]);
    await expect(readToolFields(db, "jira", "SHOP")).resolves.toEqual([]);
  });

  it("names each field by its key, for the activity's words", async () => {
    await saveToolFields(db, "jira", [{ source: "jira", project: "SHOP", fields: [field("customfield_1", "SHOP", { name: "Team" }), field("customfield_1", "SHOP", { name: "Team", type: "Bug" }), field("customfield_2", "SHOP", { name: "Notes", fieldType: "longText" })] }]);
    expect(await readToolFieldLabels(db)).toEqual(
      new Map([
        ["jira:jira/customfield_1", { name: "Team", longText: false }],
        ["jira:jira/customfield_2", { name: "Notes", longText: true }],
      ]),
    );
  });

  it("is saved with the types by the catalog's save, and a catalog without fields changes none", async () => {
    await saveSprintsAndTypes(db, "jira", { sprints: [], types: [], fields: [{ source: "jira", project: "SHOP", fields: [field("customfield_1")] }] });
    await saveSprintsAndTypes(db, "jira", { sprints: [], types: [] });
    await expect(readToolFields(db, "jira", "SHOP")).resolves.toHaveLength(1);
  });
});

describe("an item's own fields' values (PLAN.md M35)", () => {
  const team = (name: string) => ({ "jira:jira/customfield_1": { id: name.toLowerCase(), name } });

  it("keeps them with the item, and a version read again with them gets them rather than a new version", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    expect((await item("jira:jira/A-1"))?.fields).toBeNull();

    // The same revision, read once the project's fields were: the tool didn't change, so no new version.
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { fields: team("Kassa") })], NOW, "poll");
    expect((await item("jira:jira/A-1"))?.fields).toEqual(team("Kassa"));
    const [only, ...more] = await versions("jira:jira/A-1");
    expect(more).toEqual([]);
    expect((only?.data as { fields?: unknown }).fields).toEqual(team("Kassa"));

    await upsertSyncedItems(db, [synced("jira:jira/A-1", { revision: "r2", updatedAt: "2026-11-02T00:00:00.000Z", fields: team("Platform") })], NOW, "poll");
    expect((await versions("jira:jira/A-1")).map((version) => (version.data as { fields?: unknown }).fields)).toEqual(expect.arrayContaining([team("Kassa"), team("Platform")]));
  });

  it("comes with the stored item the pretend tools start from", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { fields: team("Kassa") })], NOW, "poll");
    expect((await readStoredItem(db, "jira:jira/A-1"))?.item.fields).toEqual(team("Kassa"));
  });
});

describe("boards and placements", () => {
  const board = (id: string) => ({
    id,
    source: "jira" as const,
    name: id,
    config: { tool: "jira" as const, type: "scrum", projects: ["SHOP"], columns: [] },
  });

  it("deletes boards not in a complete list, and their placements", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1")], NOW, "poll");
    await saveBoards(db, "jira", [board("jira:jira/1"), board("jira:jira/2")], { complete: true });
    await replacePlacements(db, "jira:jira/2", [{ itemId: "jira:jira/A-1", boardId: "jira:jira/2", column: "To Do" }]);
    await saveBoards(db, "jira", [board("jira:jira/1")], { complete: true });
    expect((await db.select().from(boards)).map((row) => row.id)).toEqual(["jira:jira/1"]);
    expect(await db.select().from(placements)).toEqual([]);
  });

  it("deletes every board when a complete list is empty", async () => {
    await saveBoards(db, "jira", [board("jira:jira/1")], { complete: true });
    await saveBoards(db, "jira", [], { complete: true });
    expect(await db.select().from(boards)).toEqual([]);
  });

  it("deletes nothing from an incomplete list", async () => {
    await saveBoards(db, "jira", [board("jira:jira/1"), board("jira:jira/2")], { complete: true });
    await saveBoards(db, "jira", [board("jira:jira/1")], { complete: false });
    expect(await db.select().from(boards)).toHaveLength(2);
  });

  it("leaves the other tool's boards alone", async () => {
    await saveBoards(db, "azureDevOps", [{ ...board("ado:azureDevOps/x"), source: "azure-devops" }], { complete: true });
    await saveBoards(db, "jira", [], { complete: true });
    expect(await db.select().from(boards)).toHaveLength(1);
  });

  it("replaces a board's placements as a whole", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1"), synced("jira:jira/A-2")], NOW, "poll");
    await saveBoards(db, "jira", [board("jira:jira/1")], { complete: true });
    await replacePlacements(db, "jira:jira/1", [{ itemId: "jira:jira/A-1", boardId: "jira:jira/1", column: "To Do" }]);
    await replacePlacements(db, "jira:jira/1", [{ itemId: "jira:jira/A-2", boardId: "jira:jira/1", column: "Dev" }]);
    expect(await db.select().from(placements)).toEqual([{ itemId: "jira:jira/A-2", boardId: "jira:jira/1", column: "Dev" }]);
  });
});

describe("connections (PLAN.md M40)", () => {
  const connectionOf = async (id: string) => (await db.select({ connection: workItems.connection }).from(workItems).where(eq(workItems.id, id)))[0]?.connection;
  const type = (name: string) => ({ source: "jira" as const, project: "SHOP", name, kind: "story" as const, states: [] });
  const board = (id: string) => ({ id, source: "jira" as const, name: id, config: { tool: "jira" as const, type: "scrum", projects: ["SHOP"], columns: [] } });

  it("stores an item under the connection that read it, and its sprint with it", async () => {
    await upsertSyncedItems(db, [synced("jira:work/SHOP-1", { sprints: [{ id: "jira:work/37", source: "jira", name: "Sprint 37" }] })], NOW, "full", "work");
    await upsertSyncedItems(db, [synced("gh:acme/shop#12", { source: { system: "github", project: "acme/1", externalId: "acme/shop#12", url: "https://x", type: "Issue", state: "Open", revision: "r1" } })], NOW, "full", "personal");
    expect(await connectionOf("jira:work/SHOP-1")).toBe("work");
    // A GitHub issue's id says no connection: it's the reader's.
    expect(await connectionOf("gh:acme/shop#12")).toBe("personal");
    expect(await db.select({ id: sprints.id, connection: sprints.connection }).from(sprints)).toEqual([{ id: "jira:work/37", connection: "work" }]);
  });

  it("takes the connection an id says when whoever stores it doesn't, and else the one under the tool's own name", async () => {
    await upsertSyncedItems(db, [synced("jira:work/SHOP-1"), synced("gh:acme/shop#12", { source: { system: "github", project: "acme/1", externalId: "acme/shop#12", url: "https://x", type: "Issue", state: "Open", revision: "r1" } })], NOW, "full");
    expect(await connectionOf("jira:work/SHOP-1")).toBe("work");
    expect(await connectionOf("gh:acme/shop#12")).toBe("github");
  });

  it("keeps one project key in two connections of a tool apart: counted, marked removed and read by connection", async () => {
    await upsertSyncedItems(db, [synced("jira:work/SHOP-1"), synced("jira:work/SHOP-2")], NOW, "full", "work");
    await upsertSyncedItems(db, [synced("jira:home/SHOP-1")], NOW, "full", "home");
    expect(await countActiveItems(db, "work", "SHOP")).toBe(2);
    expect(await countActiveItems(db, "home", "SHOP")).toBe(1);
    expect(await countItemsByType(db, "home", "SHOP")).toEqual({ Task: 1 });
    expect(await markMissingRemoved(db, { connection: "work", project: "SHOP", seenIds: new Set(["jira:work/SHOP-1"]), now: NOW })).toEqual(["jira:work/SHOP-2"]);
    expect(await countActiveItems(db, "home", "SHOP")).toBe(1);
    expect((await readRawValues(db, { connection: "home", paths: { id: ["id"] } })).map((row) => row.id)).toEqual(["jira:home/SHOP-1"]);
  });

  it("keeps each connection's last reads, types, fields and boards for itself", async () => {
    await saveSyncState(db, { source: "jira", connection: "work" }, "SHOP", { cursor: "2026-11-01T00:00:00.000Z" });
    await saveSyncState(db, { source: "jira", connection: "home" }, "SHOP", { cursor: "2026-11-02T00:00:00.000Z" });
    await saveSyncState(db, { source: "jira", connection: "work" }, "SHOP", { lastError: "No access" });
    expect(await readSyncState(db, "work", "SHOP")).toMatchObject({ source: "jira", connection: "work", cursor: "2026-11-01T00:00:00.000Z", lastError: "No access" });
    expect(await readSyncState(db, "home", "SHOP")).toMatchObject({ cursor: "2026-11-02T00:00:00.000Z", lastError: null });
    expect(await db.select().from(syncState)).toHaveLength(2);

    await saveTypes(db, "work", [type("Story"), type("Spike")]);
    await saveTypes(db, "home", [type("Story")]);
    await saveTypes(db, "work", [type("Story")]);
    expect((await db.select({ connection: workItemTypes.connection, name: workItemTypes.name }).from(workItemTypes)).map((row) => `${row.connection}/${row.name}`).sort()).toEqual(["home/Story", "work/Story"]);

    const field = (id: string): ToolField => ({ source: "jira", project: "SHOP", type: "Story", id, name: "Team", fieldType: "text", toolType: "string", options: null, writable: true, required: false });
    await saveToolFields(db, "work", [{ source: "jira", project: "SHOP", fields: [field("customfield_1")] }]);
    await saveToolFields(db, "home", [{ source: "jira", project: "SHOP", fields: [field("customfield_1")] }]);
    // The same number is another field on another site, so its key says the connection.
    expect([...(await readToolFieldLabels(db)).keys()].sort()).toEqual(["jira:home/customfield_1", "jira:work/customfield_1"]);

    await saveBoards(db, "work", [board("jira:work/1"), board("jira:work/2")], { complete: true });
    await saveBoards(db, "home", [board("jira:home/1")], { complete: true });
    await saveBoards(db, "work", [board("jira:work/1")], { complete: true });
    expect((await readBoards(db, "work")).map((one) => one.id)).toEqual(["jira:work/1"]);
    expect((await readBoards(db, "home")).map((one) => one.id)).toEqual(["jira:home/1"]);
  });

  it("counts a tag in each connection's project", async () => {
    await upsertSyncedItems(db, [synced("jira:work/SHOP-1", { labels: ["checkout"] })], NOW, "full", "work");
    await upsertSyncedItems(db, [synced("jira:home/SHOP-1", { labels: ["checkout"] }), synced("jira:home/SHOP-2", { labels: ["checkout"] })], NOW, "full", "home");
    await rebuildTags(db);
    expect((await db.select({ connection: tags.connection, project: tags.project, name: tags.name, items: tags.items }).from(tags)).sort((a, b) => a.connection.localeCompare(b.connection))).toEqual([
      { connection: "home", project: "SHOP", name: "checkout", items: 2 },
      { connection: "work", project: "SHOP", name: "checkout", items: 1 },
    ]);
  });
});

describe("safeErrorText", () => {
  it("keeps what Postgres said and drops the query's parameters, which hold item content", async () => {
    const failure = await upsertSyncedItems(db, [synced("jira:jira/A-1", { title: "private customer text", kind: "task", createdAt: "not a date" })], NOW, "poll").then(
      () => undefined,
      (error: unknown) => error,
    );
    // Whichever step refuses it, the text must not carry the content.
    expect(safeErrorText(failure)).not.toContain("private customer text");

    const query = await db.execute(sql`SELECT ${"private customer text"}::text FROM no_such_table`).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(query).toBeInstanceOf(Error);
    expect((query as Error).message).toContain("private customer text");
    const text = safeErrorText(query);
    expect(text).not.toContain("private customer text");
    expect(text).toContain("no_such_table");
    expect(text).toContain("sluis runs its migrations when it starts");
  });

  it("leaves other errors as they are", () => {
    expect(safeErrorText(new Error("Jira rejected JIRA_READ_TOKEN"))).toBe("Jira rejected JIRA_READ_TOKEN");
    expect(safeErrorText("just text")).toBe("just text");
  });
});

describe("readRawValues", () => {
  it("reads nested values, including keys with dots in them", async () => {
    await upsertSyncedItems(db, [synced("jira:jira/A-1", { raw: { fields: { status: { id: "3" }, "WEF_A_Kanban.Column": "Dev", "WEF_A_Kanban.Column.Done": true } } })], NOW, "poll");
    const rows = await readRawValues(db, {
      connection: "jira",
      paths: { status: ["fields", "status", "id"], column: ["fields", "WEF_A_Kanban.Column"], done: ["fields", "WEF_A_Kanban.Column.Done"], absent: ["fields", "nope"] },
    });
    expect(rows).toEqual([{ id: "jira:jira/A-1", values: { status: "3", column: "Dev", done: "true", absent: null } }]);
  });

  it("limits to projects, and leaves out removed items", async () => {
    await upsertSyncedItems(
      db,
      [
        synced("jira:jira/A-1"),
        synced("jira:jira/A-2", { status: "removed" }),
        synced("jira:jira/B-1", { source: { system: "jira", project: "OTHER", externalId: "B-1", url: "https://x", type: "Task", state: "To Do", revision: "r1" } }),
      ],
      NOW,
      "poll",
    );
    const rows = await readRawValues(db, { connection: "jira", projects: ["SHOP"], paths: { id: ["id"] } });
    expect(rows.map((row) => row.id)).toEqual(["jira:jira/A-1"]);
  });
});
