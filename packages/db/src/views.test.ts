import { PLANNER_EVENTS_CHANNEL, resolvedViewSchema, itemDetailSchema, plannerEventSchema, type DraftOp, type EditableFields, type ResolvedView, type WorkItem } from "@planner/core";
import { sampleDuplicates, sampleItems } from "@planner/core/sample";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import { notifyEvent } from "./events";
import { runQuery } from "./query";
import { appliedChanges, draftBatches, drafts, duplicateCandidates, sprints, workItems, workItemVersions } from "./schema";
import { seedSampleData } from "./seed";
import { upsertSyncedItems } from "./sync";
import { createTestDb } from "./test-support";
import { readDraftItemDetail, readItemDetail } from "./items";
import { BoardViewError, resolveView, VIEW_LIMITS } from "./views";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeAll(async () => {
  connection = await createTestDb();
  await seedSampleData(db());
});

afterAll(async () => {
  await connection.close();
});

const resolve = async (spec: Parameters<typeof resolveView>[1]) => resolvedViewSchema.parse(JSON.parse(JSON.stringify(await resolveView(db(), spec))));
const only = <V extends ResolvedView["view"]>(view: ResolvedView, kind: V) => {
  if (view.view !== kind) throw new Error(`Expected a ${kind} view`);
  return view as Extract<ResolvedView, { view: V }>;
};

describe("resolveView", () => {
  it("gives a graph its items, which carry their own parents, and nothing else", async () => {
    const graph = only(await resolve({ view: "graph", query: {} }), "graph");
    expect(graph.items).toHaveLength(24);
    expect(graph.items.filter((item) => item.parentId).length).toBeGreaterThan(0);
    expect(Object.keys(await resolveView(db(), { view: "graph", query: {} })).sort()).toEqual(["items", "limit", "truncated", "view"]);
  });

  it("sends the board to its own routes", async () => {
    await expect(resolveView(db(), { view: "board", query: {} })).rejects.toThrow(BoardViewError);
  });

  it("leaves descriptions out of every view", async () => {
    await db().update(workItems).set({ description: "A long description" }).where(eq(workItems.id, sampleItems[0]!.id));
    for (const view of ["graph", "list"] as const) {
      const resolved = await resolve({ view, query: {} });
      expect(resolved.items.every((item) => item.description === undefined)).toBe(true);
    }
  });

  it("still searches descriptions when it leaves them out", async () => {
    const list = await resolve({ view: "list", query: { text: "long description" } });
    expect(list.items.map((item) => item.id)).toEqual([sampleItems[0]!.id]);
  });

  it("has a limit per view, and a query can set its own", async () => {
    expect((await resolve({ view: "list", query: {} })).limit).toBe(VIEW_LIMITS.list);
    expect((await resolve({ view: "graph", query: {} })).limit).toBe(VIEW_LIMITS.graph);
    expect((await resolve({ view: "list", query: { limit: 3 } })).items).toHaveLength(3);
  });

  it("says when it left items out, and not when it didn't", async () => {
    expect((await resolve({ view: "list", query: { limit: 3 } })).truncated).toBe(true);
    expect((await resolve({ view: "list", query: { limit: 24 } })).truncated).toBe(false);
    expect((await resolve({ view: "list", query: {} })).truncated).toBe(false);
  });
});

describe("runQuery", () => {
  it("finds an item by its id, first, ignoring case and a leading #", async () => {
    const jira = sampleItems.find((item) => item.source.system === "jira")!;
    const ado = sampleItems.find((item) => item.source.system === "azure-devops")!;
    expect((await runQuery(db(), { text: jira.source.externalId.toLowerCase() })).items[0]?.id).toBe(jira.id);
    expect((await runQuery(db(), { text: `#${ado.source.externalId}` })).items[0]?.id).toBe(ado.id);
  });

  it("reports truncated with drafts on too", async () => {
    expect((await runQuery(db(), { limit: 2, includeDrafts: true })).truncated).toBe(true);
    expect((await runQuery(db(), { limit: 100, includeDrafts: true })).truncated).toBe(false);
  });
});

describe("readItemDetail", () => {
  const detail = async (id: string) => itemDetailSchema.parse(JSON.parse(JSON.stringify(await readItemDetail(db(), id))));

  it("is null for an item that was never synced", async () => {
    expect(await readItemDetail(db(), "jira:jira/NOPE-1")).toBeNull();
  });

  it("includes the description, which views leave out", async () => {
    expect((await detail(sampleItems[0]!.id)).item.description).toBe("A long description");
  });

  it("returns the parent and children", async () => {
    const child = sampleItems.find((item) => item.parentId)!;
    const found = await detail(child.id);
    expect(found.linked.map((item) => item.id)).toContain(child.parentId);
    const parent = await detail(child.parentId!);
    expect(parent.linked.map((item) => item.id)).toContain(child.id);
  });

  it("returns the items at the other end of its links, without their descriptions", async () => {
    const relation = (await runQuery(db(), {})).relations.find((r) => r.type === "blocks")!;
    const found = await detail(relation.from);
    expect(found.relations).toContainEqual(expect.objectContaining({ from: relation.from, to: relation.to }));
    expect(found.linked.map((item) => item.id)).toContain(relation.to);
    expect(found.linked.every((item) => item.description === undefined)).toBe(true);
  });

  // SHOP-14 "Show the delivery date on the cart page" and #1231 "Show expected delivery date in the cart".
  const suggestedPair = () => sampleDuplicates.find((c) => c.status === "suggested" && [c.a.id, c.b.id].includes("jira:jira/SHOP-14"))!;

  it("finds possible duplicates among the other tool's items, with the other item included", async () => {
    const pair = suggestedPair();
    const found = await detail("jira:jira/SHOP-14");
    expect(found.candidates.map((c) => c.id)).toContain(pair.id);
    expect(found.linked.map((item) => item.id)).toContain(pair.a.id === "jira:jira/SHOP-14" ? pair.b.id : pair.a.id);
    expect(found.candidates.every((c) => c.aId === "jira:jira/SHOP-14" || c.bId === "jira:jira/SHOP-14")).toBe(true);
  });

  it("stops suggesting a pair I decided isn't the same work", async () => {
    const pair = suggestedPair();
    await db().update(duplicateCandidates).set({ decision: "different" }).where(eq(duplicateCandidates.pairId, pair.id));
    expect((await detail("jira:jira/SHOP-14")).candidates.map((c) => c.id)).not.toContain(pair.id);
    await db().update(duplicateCandidates).set({ decision: null }).where(eq(duplicateCandidates.pairId, pair.id));
  });

  it("describes history newest first, and what each version changed", async () => {
    const original = sampleItems[1]!;
    const changed: WorkItem = {
      ...original,
      title: `${original.title} (renamed)`,
      updatedAt: "2026-03-01T00:00:00.000Z",
      source: { ...original.source, revision: "rev-2" },
    };
    await upsertSyncedItems(db(), [{ workItem: changed, relations: [], raw: {}, people: [], sprints: [] }], new Date("2026-03-01T00:00:00.000Z"), "poll");
    const { history } = await detail(original.id);
    expect(history.map((h) => h.revision)).toEqual(["rev-2", original.source.revision]);
    expect(history[0]?.changes).toEqual([{ label: "Title", from: original.title, to: changed.title }]);
    expect(history[1]?.changes).toEqual([]);
  });

  it("keeps a version in an older shape in the history, without changes", async () => {
    const id = sampleItems[2]!.id;
    await db().insert(workItemVersions).values({ itemId: id, revision: "ancient", data: { nothing: "useful" }, validFrom: new Date("2000-01-01T00:00:00.000Z") });
    const { history } = await detail(id);
    expect(history.at(-1)).toEqual({ revision: "ancient", at: "2000-01-01T00:00:00.000Z", changes: [] });
    expect(history.at(-2)?.changes).toEqual([]);
  });

  it("lists drafts about this item, in words, and no others", async () => {
    const [mine, other] = [sampleItems[3]!, sampleItems[4]!];
    await db().insert(draftBatches).values({ id: "b1", author: "me" });
    await db().insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "Because", op: { kind: "update", itemId: mine.id, fields: { title: "Better" } } },
      { id: "d2", batchId: "b1", author: "me", reason: "Other", op: { kind: "delete", itemId: other.id } },
      {
        id: "d3",
        batchId: "b1",
        author: "agent",
        reason: "Linked",
        op: { kind: "local-link", relation: { from: other.id, to: mine.id, type: "relates", source: { system: "app", rawType: "relates" } } },
      },
    ]);
    const found = await detail(mine.id);
    expect(found.drafts.map((d) => d.id).sort()).toEqual(["d1", "d3"]);
    expect(found.drafts.find((d) => d.id === "d1")?.summary).toContain("Better");
  });

  it("lists the drafts that wait to move an item under it or a child out, with the items they name", async () => {
    // SHOP-1 has SHOP-14 under it; SHOP-27 isn't, and #1231 is in the other tool.
    await db().insert(draftBatches).values({ id: "b2", author: "me" });
    await db().insert(drafts).values([
      { id: "c1", batchId: "b2", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { parentId: "jira:jira/SHOP-1" } } },
      { id: "c2", batchId: "b2", author: "agent", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: null, points: 3 } } },
      { id: "c3", batchId: "b2", author: "me", reason: "", state: "discarded", op: { kind: "update", itemId: "jira:jira/SHOP-25", fields: { parentId: "jira:jira/SHOP-1" } } },
      { id: "c4", batchId: "b2", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-15", fields: { points: 8 } } },
      {
        id: "c5",
        batchId: "b2",
        author: "me",
        reason: "",
        op: { kind: "local-link", relation: { from: "jira:jira/SHOP-1", to: "ado:azureDevOps/1231", type: "relates", source: { system: "app", rawType: "relates" } } },
      },
    ]);
    const found = await detail("jira:jira/SHOP-1");
    expect(found.drafts.map((d) => d.id).sort()).toEqual(["c1", "c2", "c5"]);
    expect(found.drafts.find((d) => d.id === "c1")?.summary).toMatch(/^SHOP-27 \S/);
    expect(found.linked.map((item) => item.id)).toEqual(expect.arrayContaining(["jira:jira/SHOP-27", "ado:azureDevOps/1231"]));
    // Only its own drafts make the item as drafted.
    expect(found.drafted).toBeUndefined();
    await db().delete(drafts).where(eq(drafts.batchId, "b2"));
  });
});

describe("readDraftItemDetail", () => {
  const detail = async (id: string) => {
    const found = await readDraftItemDetail(db(), id);
    return found && itemDetailSchema.parse(JSON.parse(JSON.stringify(found)));
  };
  const create = (tempId: string, fields: Partial<EditableFields>): DraftOp => ({ kind: "create", tempId, target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: tempId, ...fields } });

  beforeAll(async () => {
    await db().insert(draftBatches).values([{ id: "nb1", author: "agent" }, { id: "nb2", author: "agent" }]);
    await db().insert(drafts).values([
      { id: "n1", batchId: "nb1", author: "agent" as const, reason: "Asked for", op: create("new:n1", { title: "Pay with stored cards", parentId: "jira:jira/SHOP-1", assigneeId: "sanne@example.com", state: "In Progress" }) },
      { id: "n2", batchId: "nb1", author: "agent" as const, reason: "", op: create("new:n2", { title: "Store the card token" }) },
      // Stored before each new item got its own id: another turn's new:1, applied as SHOP-14 long before, and one that waits.
      { id: "n0", batchId: "nb2", author: "agent" as const, reason: "", state: "applied" as const, appliedChangeId: "cn0", createdAt: new Date("2026-01-01T00:00:00Z"), op: create("new:1", { title: "Older" }) },
      { id: "n3", batchId: "nb1", author: "agent" as const, reason: "", op: create("new:1", { title: "Newer" }) },
    ]);
  });

  it("is the item its draft makes, named the way views name it, under its parent", async () => {
    const found = (await detail("new:n1"))!;
    expect(found.item).toMatchObject({
      id: "new:n1",
      title: "Pay with stored cards",
      parentId: "jira:jira/SHOP-1",
      assignee: { name: "Sanne de Vries" },
      status: "in_progress",
      draft: { isNew: true, draftIds: ["n1"] },
    });
    expect(found.linked.map((item) => item.id)).toEqual(["jira:jira/SHOP-1"]);
    // Its draft waits in its activity, in words, with what it makes, which the details edit in place.
    expect(found.drafts).toEqual([expect.objectContaining({ id: "n1", state: "open", author: "agent", reason: "Asked for", summary: expect.stringContaining("Pay with stored cards") })]);
    expect(found.drafts[0]?.op).toMatchObject({ kind: "create", tempId: "new:n1", fields: { title: "Pay with stored cards", parentId: "jira:jira/SHOP-1" } });
    expect([found.relations, found.history, found.changes, found.candidates]).toEqual([[], [], [], []]);
  });

  it("is the waiting one of older drafts that share a tempId", async () => {
    expect((await detail("new:1"))?.item.title).toBe("Newer");
  });

  it("is the item it became once its draft is applied, and nothing once it's discarded", async () => {
    const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;
    await db().insert(appliedChanges).values({ id: "cn0", draftId: "n0", at: new Date(), system: "jira", itemId: shop14.id, op: create("new:1", {}), before: {}, after: {} });
    await db().update(drafts).set({ state: "discarded" }).where(eq(drafts.id, "n3"));
    // The newest is discarded, so the older applied one doesn't count: that was another item.
    expect(await detail("new:1")).toBeNull();
    await db().update(drafts).set({ state: "applied", appliedChangeId: "cn0" }).where(eq(drafts.id, "n1"));
    expect((await detail("new:n1"))?.item.id).toBe(shop14.id);

    await db().update(drafts).set({ state: "discarded" }).where(eq(drafts.id, "n2"));
    expect(await detail("new:n2")).toBeNull();
    expect(await detail("new:9")).toBeNull();
  });
});

describe("live updates", () => {
  it("delivers an event from NOTIFY to a listener", async () => {
    const received = new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("No event within 5 seconds")), 5_000);
      void connection.listen(PLANNER_EVENTS_CHANNEL, (payload) => {
        clearTimeout(timeout);
        resolve(payload);
      });
    });
    // The listener takes a moment on a real server, so keep sending until it arrives.
    const sender = setInterval(() => void notifyEvent(db(), { type: "sync.finished", changed: true }), 50);
    try {
      expect(plannerEventSchema.parse(JSON.parse(await received))).toEqual({ type: "sync.finished", changed: true });
    } finally {
      clearInterval(sender);
    }
  });
});

describe("the migrations", () => {
  it("turns stored sprint states into the shared set", async () => {
    const sprintRows = [
      { id: "s1", source: "azure-devops" as const, connection: "azureDevOps", name: "Past", state: "past" },
      { id: "s2", source: "azure-devops" as const, connection: "azureDevOps", name: "Current", state: "current" },
      { id: "s3", source: "jira" as const, connection: "jira", name: "Active", state: "ACTIVE" },
      { id: "s4", source: "jira" as const, connection: "jira", name: "Odd", state: "paused" },
    ];
    await db().insert(sprints).values(sprintRows as never);
    // Run the statements from the migration file itself.
    const { readFileSync } = await import("node:fs");
    const file = readFileSync(new URL("../migrations/0002_normalize_sprint_states.sql", import.meta.url), "utf8");
    for (const statement of file.split("--> statement-breakpoint")) await db().execute(sql.raw(statement));
    const rows = await db().select({ id: sprints.id, state: sprints.state }).from(sprints);
    expect(Object.fromEntries(rows.filter((r) => r.id.length === 2).map((r) => [r.id, r.state]))).toEqual({ s1: "closed", s2: "active", s3: "active", s4: null });
  });
});
