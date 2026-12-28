import { createFixtureReaders, type ToolReader } from "@planner/connectors";
import { SOURCE_SLOT, type ItemPage, type Source, type SyncedItem, type ToolCatalog } from "@planner/core";
import { boards, people, personAccounts, placements, readDrafts, readSyncState, readToolFields, relations, saveDrafts, sprints, workItemTypes, workItems, workItemVersions, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { asc, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compareCounts } from "./counts";
import { failureMessage, rebuildPlacements, reconcileDrafts, syncFull, syncLine, syncPoll, type ProjectResult } from "./jobs";

const NOW = new Date("2026-11-06T10:00:00.000Z");
const now = () => NOW;

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

const fixtureReaders = () => createFixtureReaders({ now, sleep: async () => {} }).readers;

const item = async (id: string) => (await db.select().from(workItems).where(eq(workItems.id, id)))[0];

/** A small stand-in for a tool, for situations the fixtures can't stage. */
function fakeItem(id: number, overrides: { updatedAt?: string; revision?: string; title?: string; status?: "todo" | "done" } = {}): SyncedItem {
  const updatedAt = overrides.updatedAt ?? "2026-11-01T09:00:00.000Z";
  return {
    workItem: {
      id: `ado:azureDevOps/${id}`,
      kind: "task",
      title: overrides.title ?? `Item ${id}`,
      status: overrides.status ?? "todo",
      labels: [],
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt,
      source: {
        system: "azure-devops",
        project: "P",
        externalId: String(id),
        url: `https://dev.azure.com/x/P/_workitems/edit/${id}`,
        type: "Task",
        state: "New",
        revision: overrides.revision ?? "1",
      },
    },
    relations: [],
    raw: { id, fields: {} },
    people: [],
    sprints: [],
  };
}

function fakeReader(options: {
  pages?: (since: Date | null) => ItemPage[] | Error;
  item?: SyncedItem | null;
  catalog?: Partial<ToolCatalog> | Error;
  system?: Source;
  projects?: string[];
}): ToolReader & { sinces: (Date | null)[] } {
  const sinces: (Date | null)[] = [];
  return {
    system: options.system ?? "azure-devops",
    connection: SOURCE_SLOT[options.system ?? "azure-devops"],
    projects: options.projects ?? ["P"],
    sinces,
    async *readItems(_project, since) {
      sinces.push(since);
      const pages = options.pages?.(since) ?? [];
      if (pages instanceof Error) throw pages;
      yield* pages;
    },
    readItem: async () => options.item ?? null,
    readCatalog: async () => {
      if (options.catalog instanceof Error) throw options.catalog;
      return { types: [], fields: [], boards: [], sprints: [], boardsComplete: true, errors: [], ...options.catalog };
    },
    countByType: async () => ({}),
    discover: async () => ({ checks: [], found: {} }),
    whoAmI: async () => undefined,
  };
}

const page = (...items: SyncedItem[]): ItemPage => ({ items, skipped: [], ignored: 0 });

describe("sync.full with SYNC_DONE_DAYS", () => {
  it("forgets finished items the read leaves out, rather than calling them removed", async () => {
    let items = [fakeItem(1, { status: "done" }), fakeItem(2), fakeItem(3, { status: "done" })];
    const reader = { ...fakeReader({ pages: () => [page(...items)] }), doneDays: 90 };
    await syncFull({ db, readers: [reader], now });
    // Item 1 got done long ago, so the read leaves it out; item 2 was deleted in the tool.
    items = [fakeItem(3, { status: "done" })];
    const summary = await syncFull({ db, readers: [reader], now });
    expect(summary.projects[0]).toMatchObject({ forgotten: 1, removed: 1 });
    expect(await item("ado:azureDevOps/1")).toBeUndefined();
    expect(await item("ado:azureDevOps/2")).toMatchObject({ status: "removed" });
    expect(await item("ado:azureDevOps/3")).toMatchObject({ status: "done" });
  });

  it("marks them removed as before when every finished item is read", async () => {
    let items = [fakeItem(1, { status: "done" }), fakeItem(2)];
    const reader = fakeReader({ pages: () => [page(...items)] });
    await syncFull({ db, readers: [reader], now });
    items = [fakeItem(2)];
    expect((await syncFull({ db, readers: [reader], now })).projects[0]).toMatchObject({ forgotten: 0, removed: 1 });
    expect(await item("ado:azureDevOps/1")).toMatchObject({ status: "removed" });
  });
});

describe("two connections of one tool (PLAN.md M40)", () => {
  /** An item as the reader of another organization hands it on: the same number, another connection in its id. */
  const inOther = (id: number, overrides: Parameters<typeof fakeItem>[1] = {}): SyncedItem => {
    const one = fakeItem(id, overrides);
    return { ...one, workItem: { ...one.workItem, id: `ado:other/${id}` }, people: [{ id: "sanne@example.com", name: "Sanne", account: "sanne@other.example" }] };
  };

  it("are each read into their own items, sync state and accounts, though project and number are the same", async () => {
    const mine = fakeReader({ pages: () => [page({ ...fakeItem(1, { title: "Mine" }), people: [{ id: "sanne@example.com", name: "Sanne", account: "sanne@example.com" }] })] });
    const other = { ...fakeReader({ pages: () => [page(inOther(1, { title: "The other's" }), inOther(2))] }), connection: "other" };
    const summary = await syncFull({ db, readers: [mine, other], now });
    expect(summary.projects.map((project) => [project.connection, project.project, project.read])).toEqual([
      ["azureDevOps", "P", 1],
      ["other", "P", 2],
    ]);
    const rows = await db.select({ id: workItems.id, connection: workItems.connection, title: workItems.title }).from(workItems).orderBy(workItems.id);
    expect(rows).toEqual([
      { id: "ado:azureDevOps/1", connection: "azureDevOps", title: "Mine" },
      { id: "ado:other/1", connection: "other", title: "The other's" },
      { id: "ado:other/2", connection: "other", title: "Item 2" },
    ]);
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastFullAt).toEqual(NOW);
    expect((await readSyncState(db, "other", "P"))?.lastFullAt).toEqual(NOW);
    const accounts = await db.select().from(personAccounts).orderBy(personAccounts.connection);
    expect(accounts.map((row) => [row.connection, row.account])).toEqual([
      ["azureDevOps", "sanne@example.com"],
      ["other", "sanne@other.example"],
    ]);
  });

  it("each call removed only what its own read no longer has", async () => {
    let others = [inOther(1), inOther(2)];
    const mine = fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] });
    const other = { ...fakeReader({ pages: () => [page(...others)] }), connection: "other" };
    await syncFull({ db, readers: [mine, other], now });
    others = [inOther(1)];
    const summary = await syncFull({ db, readers: [mine, other], now });
    expect(summary.projects.map((project) => [project.connection, project.removed])).toEqual([
      ["azureDevOps", 0],
      ["other", 1],
    ]);
    expect(await item("ado:other/2")).toMatchObject({ status: "removed" });
    expect(await item("ado:azureDevOps/2")).toMatchObject({ status: "todo" });
  });
});

describe("sync.full on the fixtures", () => {
  it("loads both tools, and counts match what the tools report", async () => {
    const readers = fixtureReaders();
    const summary = await syncFull({ db, readers, now });
    expect(failureMessage(summary)).toBeNull();
    expect(summary.projects.map((p) => [p.source, p.project, p.read, p.removed])).toEqual([
      ["jira", "SHOP", 5, 0],
      ["azure-devops", "Phoenix", 6, 0],
    ]);

    const rows = await compareCounts(db, readers);
    expect(rows.filter((row) => row.tool !== row.database)).toEqual([]);
    expect(rows).toContainEqual({ source: "jira", project: "SHOP", type: "Story", tool: 2, database: 2 });
    expect(rows).toContainEqual({ source: "azure-devops", project: "Phoenix", type: "User Story", tool: 3, database: 3 });
  });

  it("stores the fields a view needs, and keeps the raw response", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    expect(await item("jira:jira/SHOP-14")).toMatchObject({
      project: "SHOP",
      kind: "story",
      status: "todo",
      state: "To Do",
      parentId: "jira:jira/SHOP-1",
      assigneeId: "jira-account:70121:hidden-email",
      sprintId: "jira:jira/37",
      points: 5,
      remainingHours: 2,
      removedAt: null,
      syncedAt: NOW,
    });
    const raw = (await item("ado:azureDevOps/1207"))?.raw as { fields: Record<string, unknown> };
    expect(raw.fields["WEF_ABC_Kanban.Column"]).toBe("Dev");
  });

  it("stores links once, even though both ends report them", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    const blocks = await db.select().from(relations).where(eq(relations.type, "blocks"));
    expect(blocks.map((row) => `${row.fromId}>${row.toId}`).sort()).toEqual(["ado:azureDevOps/1207>ado:azureDevOps/1208", "jira:jira/SHOP-14>jira:jira/SHOP-15"]);
  });

  it("joins people by email across tools", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    expect(await db.select().from(people).where(eq(people.id, "sanne@example.com"))).toEqual([{ id: "sanne@example.com", name: "Sanne de Vries" }]);
    // What each connection knows her by is that connection's own.
    const accounts = await db.select().from(personAccounts).where(eq(personAccounts.personId, "sanne@example.com")).orderBy(personAccounts.connection);
    expect(accounts.map((row) => [row.connection, row.source, row.account])).toEqual([
      ["azureDevOps", "azure-devops", "SANNE@example.com"],
      ["jira", "jira", "5b10a2844c20165700ede21g"],
    ]);
  });

  it("refreshes types, boards and sprints", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    expect((await db.select().from(workItemTypes)).map((row) => `${row.source}/${row.project}/${row.name}`).sort()).toEqual([
      "azure-devops/Phoenix/Bug",
      "azure-devops/Phoenix/Epic",
      "azure-devops/Phoenix/Feature",
      "azure-devops/Phoenix/Task",
      "azure-devops/Phoenix/User Story",
      "jira/SHOP/Bug",
      "jira/SHOP/Epic",
      "jira/SHOP/Story",
      "jira/SHOP/Sub-task",
    ]);
    expect((await db.select().from(boards).orderBy(asc(boards.id))).map((row) => row.id)).toEqual(["ado:azureDevOps/phoenix-phoenix-team-stories", "jira:jira/42"]);
    const sprint = (await db.select().from(sprints).where(eq(sprints.id, "jira:jira/37")))[0];
    // Dates come from the board even though items reported this sprint first.
    expect(sprint?.start).toEqual(new Date("2026-10-15T08:00:00.000Z"));
    expect(sprint?.state).toBe("active");
  });

  it("refreshes each project's own fields with the types (PLAN.md M35), and keeps them when a read of them fails", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    const jira = await readToolFields(db, "jira", "SHOP");
    expect(jira.find((field) => field.id === "customfield_10050" && field.type === "Story")).toMatchObject({ name: "Team", fieldType: "oneOf" });
    expect((await readToolFields(db, "azureDevOps", "Phoenix")).map((field) => field.id)).toContain("Custom.Team");

    const failing = fakeReader({ system: "jira", projects: ["SHOP"], catalog: { fields: [], errors: ["Couldn't read the fields of Jira project SHOP: Jira answered 403."] } });
    await syncFull({ db, readers: [failing], now }).catch(() => undefined);
    await expect(readToolFields(db, "jira", "SHOP")).resolves.toHaveLength(jira.length);
  });

  it("reads each item's own fields' values once the catalog has the project's fields, without a version for it (PLAN.md M35)", async () => {
    const readers = createFixtureReaders({ now, sleep: async () => {}, toolFields: (connection, project) => readToolFields(db, connection, project) }).readers;
    await syncFull({ db, readers, now });
    // The catalog is read after the items: the first full sync keeps the fields, the next reads their values.
    expect((await item("jira:jira/SHOP-14"))?.fields).toBeNull();
    await syncFull({ db, readers, now });
    expect((await item("jira:jira/SHOP-14"))?.fields).toMatchObject({ "jira:jira/customfield_10050": { id: "10300", name: "Kassa" } });
    expect((await item("ado:azureDevOps/1207"))?.fields).toMatchObject({ "ado:azureDevOps/Custom.Team": { id: "Kassa", name: "Kassa" }, "ado:azureDevOps/Custom.Blocked": false });
    const stored = await db.select().from(workItemVersions).where(eq(workItemVersions.itemId, "jira:jira/SHOP-14"));
    expect(stored).toHaveLength(1);
    expect((stored[0]?.data as { fields?: unknown }).fields).toMatchObject({ "jira:jira/customfield_10050": { name: "Kassa" } });
  });

  it("is safe to run twice", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    const second = await syncFull({ db, readers, now });
    expect(second.projects.map((p) => p.changed)).toEqual([0, 0]);
    expect(await db.select().from(workItemVersions).where(eq(workItemVersions.itemId, "jira:jira/SHOP-14"))).toHaveLength(1);
  });

  it("sets the cursor from the latest change, minus the overlap, and never past when the query ran", async () => {
    await syncFull({ db, readers: fixtureReaders(), now });
    const jira = await readSyncState(db, "jira", "SHOP");
    // SHOP-23 is the latest: 2026-11-05T09:00:00Z.
    expect(jira?.cursor).toBe("2026-11-05T08:59:00.000Z");
    expect(jira?.lastFullAt).toEqual(NOW);
    expect(jira?.lastError).toBeNull();
    const ado = await readSyncState(db, "azureDevOps", "Phoenix");
    // 1402 is the latest it mapped, and it's older than the query time.
    expect(ado?.cursor).toBe("2026-11-05T10:59:00.000Z");
  });
});

describe("sync.poll on the fixtures", () => {
  it("reads only changes, updates the item and records a new version", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    const summary = await syncPoll({ db, readers, now });
    expect(summary.changed).toBe(true);
    expect(summary.projects.map((p) => [p.project, p.read, p.changed])).toEqual([
      ["SHOP", 1, 1],
      ["Phoenix", 1, 1],
    ]);

    expect(await item("jira:jira/SHOP-16")).toMatchObject({ title: "Add delivery date to the cart API (renamed)", status: "done" });
    expect(await item("ado:azureDevOps/1300")).toMatchObject({ title: "Call the carrier API (renamed)", status: "in_progress", revision: "2" });

    const versions = await db.select().from(workItemVersions).where(eq(workItemVersions.itemId, "ado:azureDevOps/1300")).orderBy(asc(workItemVersions.revision));
    expect(versions.map((v) => [v.revision, v.validFrom.toISOString()])).toEqual([
      ["1", "2026-11-04T09:00:00.000Z"],
      ["2", "2026-11-06T08:15:00.000Z"],
    ]);
    // Which job stored each, for the activity's icons; and who changed an item, where Azure DevOps says.
    expect(versions.map((v) => v.syncedBy)).toEqual(["full", "poll"]);
    expect(versions.at(-1)?.changedBy).toBeNull();
    const [named] = await db.select().from(workItemVersions).where(eq(workItemVersions.itemId, "ado:azureDevOps/1207"));
    expect(named?.changedBy).toEqual({ id: "priya@example.com", name: "Priya Shah" });
  });

  it("removes a link the tool no longer reports", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    expect((await db.select().from(relations).where(eq(relations.fromId, "ado:azureDevOps/1207"))).some((row) => row.toId === "ado:azureDevOps/1300")).toBe(true);
    await syncPoll({ db, readers, now }); // 1300 now reports no links at all.
    expect((await db.select().from(relations).where(eq(relations.fromId, "ado:azureDevOps/1207"))).some((row) => row.toId === "ado:azureDevOps/1300")).toBe(false);
  });

  it("moves the cursor to the latest change, capped at when the tool ran the query", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    await syncPoll({ db, readers, now });
    // 1300 changed at 08:15, the query ran at 08:30: the change wins, minus the overlap.
    expect((await readSyncState(db, "azureDevOps", "Phoenix"))?.cursor).toBe("2026-11-06T08:14:00.000Z");
  });
});

describe("the cursor", () => {
  it("starts with everything, then asks for what changed since the cursor", async () => {
    const reader = fakeReader({ pages: () => [page(fakeItem(1, { updatedAt: "2026-11-05T12:00:00.000Z" }))] });
    await syncPoll({ db, readers: [reader], now });
    await syncPoll({ db, readers: [reader], now });
    expect(reader.sinces).toEqual([null, new Date("2026-11-05T11:59:00.000Z")]);
  });

  it("doesn't pass the moment the tool ran the query, because an item could change right after", async () => {
    const reader = fakeReader({
      pages: () => [{ ...page(fakeItem(1, { updatedAt: "2026-11-05T12:00:00.000Z" })), asOf: "2026-11-05T11:30:00.000Z" }],
    });
    await syncPoll({ db, readers: [reader], now });
    expect((await readSyncState(db, "azureDevOps", "P"))?.cursor).toBe("2026-11-05T11:29:00.000Z");
  });

  it("stays put when nothing changed", async () => {
    let first = true;
    const reader = fakeReader({
      pages: () => {
        if (!first) return [];
        first = false;
        return [page(fakeItem(1, { updatedAt: "2026-11-05T12:00:00.000Z" }))];
      },
    });
    await syncPoll({ db, readers: [reader], now });
    const cursor = (await readSyncState(db, "azureDevOps", "P"))?.cursor;
    const summary = await syncPoll({ db, readers: [reader], now });
    expect(summary.changed).toBe(false);
    expect((await readSyncState(db, "azureDevOps", "P"))?.cursor).toBe(cursor);
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastPollAt).toEqual(NOW);
  });

  it("never goes backwards, for instance when a full sync finishes after a poll", async () => {
    const newer = fakeReader({ pages: () => [page(fakeItem(1, { updatedAt: "2026-11-05T12:00:00.000Z" }))] });
    await syncPoll({ db, readers: [newer], now });
    const older = fakeReader({ pages: () => [page(fakeItem(1, { updatedAt: "2026-11-01T12:00:00.000Z" }))] });
    await syncPoll({ db, readers: [older], now });
    expect((await readSyncState(db, "azureDevOps", "P"))?.cursor).toBe("2026-11-05T11:59:00.000Z");
  });

  it("doesn't move at all when the read fails partway, so nothing is lost", async () => {
    const good = fakeReader({ pages: () => [page(fakeItem(1, { updatedAt: "2026-11-05T12:00:00.000Z" }))] });
    await syncPoll({ db, readers: [good], now });
    const cursor = (await readSyncState(db, "azureDevOps", "P"))?.cursor;

    const failing: ToolReader = {
      ...good,
      async *readItems() {
        yield page(fakeItem(2, { updatedAt: "2026-11-06T09:00:00.000Z" }));
        throw new Error("Azure DevOps answered 500");
      },
    };
    const summary = await syncPoll({ db, readers: [failing], now });
    expect(summary.projects[0]?.error).toContain("answered 500");
    expect((await readSyncState(db, "azureDevOps", "P"))?.cursor).toBe(cursor);
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastError).toContain("answered 500");
  });
});

describe("a failing project", () => {
  it("doesn't stop the others, and clears its error once it works again", async () => {
    let fail = true;
    const flaky = fakeReader({
      system: "jira",
      projects: ["BAD"],
      pages: () => (fail ? new Error("Jira rejected the read token") : []),
    });
    const fine = fakeReader({ pages: () => [page(fakeItem(1))] });

    const summary = await syncPoll({ db, readers: [flaky, fine], now });
    expect(summary.projects.map((p) => [p.project, p.error ?? null, p.read])).toEqual([
      ["BAD", "Jira rejected the read token", 0],
      ["P", null, 1],
    ]);
    expect((await readSyncState(db, "jira", "BAD"))?.lastError).toBe("Jira rejected the read token");

    fail = false;
    await syncPoll({ db, readers: [flaky, fine], now });
    expect((await readSyncState(db, "jira", "BAD"))?.lastError).toBeNull();
  });

  it("reports failures as one message for the job to fail with", async () => {
    const summary = await syncFull({ db, readers: [fakeReader({ pages: () => new Error("boom") })], now });
    expect(failureMessage(summary)).toBe("azure-devops P: boom");
  });
});

describe("a database failure", () => {
  it("doesn't copy item content from the failed query into sync_state", async () => {
    const reader = fakeReader({
      pages: () => [page(fakeItem(1, { title: "private customer text" }))],
    });
    // A connection whose inserts into work_items fail, the way a full disk or a bad migration would.
    await db.execute(sql`ALTER TABLE work_items ADD CONSTRAINT refuse_all CHECK (false) NOT VALID`);
    const summary = await syncPoll({ db, readers: [reader], now });
    const message = summary.projects[0]?.error ?? "";
    expect(message).toContain("refuse_all");
    expect(message).not.toContain("private customer text");
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastError).not.toContain("private customer text");
  });
});

describe("items it can't read", () => {
  it("keeps going, says which one in sync_state, and leaves out the content", async () => {
    const reader = fakeReader({
      pages: () => [{ items: [fakeItem(1)], skipped: [{ externalId: "2", itemId: "ado:azureDevOps/2", reason: "Doesn't match, at: fields.status." }], ignored: 0 }],
    });
    const summary = await syncPoll({ db, readers: [reader], now });
    expect(summary.projects[0]?.read).toBe(1);
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastError).toBe("Couldn't read 2: Doesn't match, at: fields.status.");
  });

  it("doesn't mark a skipped item removed: it still exists in the tool", async () => {
    await syncFull({ db, readers: [fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] })], now });
    const reader = fakeReader({
      pages: () => [{ items: [fakeItem(1)], skipped: [{ externalId: "2", itemId: "ado:azureDevOps/2", reason: "x" }], ignored: 0 }],
    });
    const summary = await syncFull({ db, readers: [reader], now });
    expect(summary.projects[0]?.removed).toBe(0);
    expect((await item("ado:azureDevOps/2"))?.removedAt).toBeNull();
  });
});

describe("removed items", () => {
  const twoThenOne = () => {
    let read = 0;
    return fakeReader({
      pages: () => (read++ === 0 ? [page(fakeItem(1), fakeItem(2))] : [page(fakeItem(1))]),
    });
  };

  it("marks an item the full sync no longer finds as removed", async () => {
    const reader = twoThenOne();
    await syncFull({ db, readers: [reader], now });
    const summary = await syncFull({ db, readers: [reader], now: () => new Date("2026-11-07T03:17:00.000Z") });
    expect(summary.projects[0]?.removed).toBe(1);
    expect(await item("ado:azureDevOps/2")).toMatchObject({ status: "removed", removedAt: new Date("2026-11-07T03:17:00.000Z") });
    expect((await item("ado:azureDevOps/1"))?.removedAt).toBeNull();
  });

  it("a poll never marks anything removed", async () => {
    const reader = fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] });
    await syncFull({ db, readers: [reader], now });
    await syncPoll({ db, readers: [fakeReader({ pages: () => [] })], now });
    expect((await item("ado:azureDevOps/1"))?.removedAt).toBeNull();
    expect((await item("ado:azureDevOps/2"))?.removedAt).toBeNull();
  });

  it("marks nothing removed when the read fails partway", async () => {
    await syncFull({ db, readers: [fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] })], now });
    const failing: ToolReader = {
      ...fakeReader({}),
      async *readItems() {
        yield page(fakeItem(1));
        throw new Error("Connection reset");
      },
    };
    const summary = await syncFull({ db, readers: [failing], now });
    expect(summary.projects[0]?.error).toBe("Connection reset");
    expect((await item("ado:azureDevOps/2"))?.removedAt).toBeNull();
  });

  it("refuses to mark a whole project removed when a read finds nothing: that's lost access, not deletion", async () => {
    await syncFull({ db, readers: [fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] })], now });
    const summary = await syncFull({ db, readers: [fakeReader({ pages: () => [] })], now });
    expect(summary.projects[0]?.error).toContain("Check that the token can still see this project");
    expect((await item("ado:azureDevOps/1"))?.removedAt).toBeNull();
    expect((await readSyncState(db, "azureDevOps", "P"))?.lastError).toContain("found nothing");
  });

  it("brings an item back when the tool has it again", async () => {
    const reader = twoThenOne();
    await syncFull({ db, readers: [reader], now });
    await syncFull({ db, readers: [reader], now });
    expect((await item("ado:azureDevOps/2"))?.status).toBe("removed");

    await syncFull({ db, readers: [fakeReader({ pages: () => [page(fakeItem(1), fakeItem(2))] })], now });
    expect(await item("ado:azureDevOps/2")).toMatchObject({ status: "todo", removedAt: null });
  });

  it("leaves other projects alone", async () => {
    const shop = fakeReader({ pages: () => [page(fakeItem(1))], projects: ["P"] });
    await syncFull({ db, readers: [shop], now });
    await syncFull({ db, readers: [fakeReader({ pages: () => [page({ ...fakeItem(9), workItem: { ...fakeItem(9).workItem, source: { ...fakeItem(9).workItem.source, project: "Q" } } })], projects: ["Q"] })], now });
    expect((await item("ado:azureDevOps/1"))?.removedAt).toBeNull();
  });
});

describe("the catalog", () => {
  it("a failed catalog read doesn't undo the item sync, and makes the job fail so it retries", async () => {
    const reader = fakeReader({ pages: () => [page(fakeItem(1))], catalog: new Error("Boards are down") });
    const summary = await syncFull({ db, readers: [reader], now });
    expect(summary.projects[0]?.read).toBe(1);
    expect(failureMessage(summary)).toContain("Boards are down");
    expect(await item("ado:azureDevOps/1")).toBeDefined();
  });

  it("keeps a board it couldn't re-read, with its placements", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    await rebuildPlacements({ db, readers });
    expect(await db.select().from(placements).where(eq(placements.boardId, "jira:jira/42"))).not.toEqual([]);

    const reader = fakeReader({
      system: "jira",
      projects: [],
      catalog: { boards: [], boardsComplete: false, errors: ["Couldn't read Jira board 42: it's down"] },
    });
    await syncFull({ db, readers: [reader], now });
    expect(await db.select().from(boards).where(eq(boards.id, "jira:jira/42"))).toHaveLength(1);
    expect(await db.select().from(placements).where(eq(placements.boardId, "jira:jira/42"))).not.toEqual([]);
  });

  it("deletes a board that left the mapping, with its placements", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    await rebuildPlacements({ db, readers });

    await syncFull({ db, readers: [fakeReader({ system: "jira", projects: [] })], now });
    expect(await db.select().from(boards).where(eq(boards.id, "jira:jira/42"))).toEqual([]);
    expect(await db.select().from(placements).where(eq(placements.boardId, "jira:jira/42"))).toEqual([]);
    // The other tool's board isn't touched.
    expect(await db.select().from(boards).where(eq(boards.id, "ado:azureDevOps/phoenix-phoenix-team-stories"))).toHaveLength(1);
  });
});

describe("a job holding a project", () => {
  it("makes another job skip that project instead of racing it", async () => {
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: ToolReader = {
      ...fakeReader({}),
      async *readItems() {
        await blocked;
        yield page(fakeItem(1));
      },
    };
    const first = syncFull({ db, readers: [slow], now });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await syncPoll({ db, readers: [slow], now });
    expect(second.projects[0]?.busy).toBe(true);
    release();
    expect((await first).projects[0]?.read).toBe(1);
    const third = await syncPoll({ db, readers: [slow], now });
    expect(third.projects[0]?.busy).toBeUndefined();
  });
});

describe("placements.rebuild", () => {
  const placed = async (itemId: string) => (await db.select().from(placements).where(eq(placements.itemId, itemId)))[0];

  beforeEach(async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    await rebuildPlacements({ db, readers });
  });

  it("places Jira issues from their status", async () => {
    expect(await placed("jira:jira/SHOP-14")).toMatchObject({ boardId: "jira:jira/42", column: "To Do" });
    expect(await placed("jira:jira/SHOP-16")).toMatchObject({ column: "In Review" });
  });

  it("leaves a Jira issue off the board when its status has no column", async () => {
    expect(await placed("jira:jira/SHOP-23")).toBeUndefined();
  });

  it("places Azure DevOps items from the board's own fields", async () => {
    expect(await placed("ado:azureDevOps/1207")).toMatchObject({ boardId: "ado:azureDevOps/phoenix-phoenix-team-stories", column: "Dev" });
    expect(await placed("ado:azureDevOps/1208")).toMatchObject({ column: "Done" });
  });

  it("leaves an item that's never been on the board off it", async () => {
    expect(await placed("ado:azureDevOps/101")).toBeUndefined();
  });

  it("follows a status change, and is safe to run again", async () => {
    const readers = fixtureReaders();
    await syncPoll({ db, readers, now }); // SHOP-16 moved to Done.
    await rebuildPlacements({ db, readers });
    await expect(rebuildPlacements({ db, readers })).resolves.toMatchObject({ boards: 2 });
    expect(await placed("jira:jira/SHOP-16")).toMatchObject({ column: "Done" });
  });

  it("takes a removed item off the board", async () => {
    await syncFull({
      db,
      readers: [
        fakeReader({
          system: "jira",
          projects: ["SHOP"],
          pages: () => [page({ ...fakeItem(1), workItem: { ...fakeItem(1).workItem, id: "jira:jira/SHOP-1", source: { ...fakeItem(1).workItem.source, system: "jira", project: "SHOP" } } })],
        }),
      ],
      now,
    });
    expect((await item("jira:jira/SHOP-14"))?.status).toBe("removed");
    await rebuildPlacements({ db, readers: fixtureReaders() });
    expect(await placed("jira:jira/SHOP-14")).toBeUndefined();
  });
});

describe("drafts.reconcile", () => {
  it("marks a draft applied once a poll finds the tool already matches it, and one that no longer fits out of date", async () => {
    const readers = fixtureReaders();
    await syncFull({ db, readers, now });
    let ids = 0;
    const clock = { now, newId: (prefix: string) => `${prefix}_${++ids}` };
    const matching = await saveDrafts(db, { author: "agent", drafts: [{ op: { kind: "update", itemId: "jira:jira/SHOP-16", fields: { title: "Add delivery date to the cart API (renamed)" } } }] }, clock);
    const stale = await saveDrafts(db, { author: "agent", drafts: [{ op: { kind: "update", itemId: "ado:azureDevOps/1300", fields: { title: "Call the carrier's API" } } }] }, clock);
    if (!matching.ok || !stale.ok) throw new Error("The drafts weren't stored.");

    expect(await reconcileDrafts({ db })).toEqual({ applied: 0, outOfDate: 0 });
    await syncPoll({ db, readers, now });
    await rebuildPlacements({ db, readers });
    expect(await reconcileDrafts({ db })).toEqual({ applied: 1, outOfDate: 1 });

    const [done, outdated] = await readDrafts(db, [matching.drafts[0]!.id, stale.drafts[0]!.id]);
    expect(done).toMatchObject({ state: "applied", error: expect.stringMatching(/^Done in Jira by hand/) });
    expect(outdated).toMatchObject({ state: "out_of_date", error: "Someone changed the title in Azure DevOps since this was drafted." });
  });
});

describe("a sync's line on the settings page", () => {
  const project = (overrides: Partial<ProjectResult>): ProjectResult => ({ source: "azure-devops", connection: "azureDevOps", project: "P", read: 0, changed: 0, removed: 0, forgotten: 0, ignored: 0, skipped: [], notifications: [], ...overrides });

  it("adds up the projects it read, and names removals and failures only when there are some", () => {
    expect(syncLine({ projects: [project({ read: 3, changed: 1 }), project({ read: 2 })], catalogErrors: [], changed: true })).toBe("Read 5, changed 1.");
    expect(syncLine({ projects: [project({ read: 40, changed: 2, removed: 1, forgotten: 3 }), project({ error: "503" })], catalogErrors: [], changed: true })).toBe(
      "Read 40, changed 2, removed 1, forgot 3 finished long ago. 1 of 2 projects failed.",
    );
  });

  it("says so when another sync held every project", () => {
    expect(syncLine({ projects: [project({ busy: true })], catalogErrors: [], changed: false })).toMatch(/^Another sync/);
  });
});
