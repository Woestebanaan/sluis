import { compileQuery, matchesQuery, UNASSIGNED, type Draft, type DraftOp, type EdgeType, type Query, type Relation, type Where } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isSuggestion } from "./duplicate-store";
import { filtersOf, neighborhood, possibleDuplicateIds, runQuery, type FilterIds, type QueryResult } from "./query";
import { draftBatches, drafts, duplicateCandidates, localLinks, relations, sprints, workItemTypes, workItems } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const ids = (result: QueryResult) => result.items.map((item) => item.id);
const sorted = (values: Iterable<string>) => [...values].sort();

describe("runQuery", () => {
  let test: TestDb;
  let counter = 0;

  beforeAll(async () => {
    test = await createTestDb();
    await seedSampleData(test.db);
    await test.db.insert(draftBatches).values({ id: "batch", author: "agent" });
  });
  afterAll(() => test.close());
  afterEach(async () => {
    await test.db.delete(drafts);
  });

  const query = (q: Query) => runQuery(test.db, q);

  async function addDraft(op: DraftOp, extra: Partial<Draft> = {}) {
    counter += 1;
    const id = `d${String(counter).padStart(5, "0")}`;
    await test.db.insert(drafts).values({
      id,
      batchId: "batch",
      author: "agent",
      createdAt: new Date(Date.UTC(2026, 1, 1, 0, 0, counter)),
      reason: "",
      op,
      state: extra.state ?? "open",
    });
    return id;
  }

  /** Runs `body`, then puts a changed sample row back. */
  async function withItemChange(id: string, change: Partial<typeof workItems.$inferInsert>, body: () => Promise<void>) {
    const [before] = await test.db.select().from(workItems).where(eq(workItems.id, id));
    await test.db.update(workItems).set(change).where(eq(workItems.id, id));
    try {
      await body();
    } finally {
      const { search: _search, rankKey: _rankKey, ...row } = before!;
      await test.db.update(workItems).set(row).where(eq(workItems.id, id));
    }
  }

  describe("filters", () => {
    it("returns everything, newest first, without filters", async () => {
      expect(ids(await query({}))).toEqual(sampleItems.map((item) => item.id));
    });

    it("filters by tool", async () => {
      const result = await query({ sources: ["azure-devops"] });
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items.every((item) => item.source.system === "azure-devops")).toBe(true);
    });

    it("filters by connection: of two sites with a project of one key, only the one asked for (PLAN.md M40)", async () => {
      const moved = "jira:jira/SHOP-18";
      const allJira = ids(await query({ sources: ["jira"] }));
      await withItemChange(moved, { connection: "work" }, async () => {
        expect(ids(await query({ connections: ["work"] }))).toEqual([moved]);
        expect(ids(await query({ connections: ["jira"] }))).toEqual(allJira.filter((id) => id !== moved));
        expect(ids(await query({ connections: ["work", "jira"] }))).toEqual(allJira);
        // The project's key alone takes both sites'; with the connection, one.
        expect(ids(await query({ projects: ["SHOP"] }))).toContain(moved);
        expect(ids(await query({ projects: ["SHOP"], connections: ["jira"] }))).not.toContain(moved);
        // As a condition, and turned around.
        expect(ids(await query({ where: { field: "connection", in: ["work"] } }))).toEqual([moved]);
        expect(ids(await query({ sources: ["jira"], where: { not: { field: "connection", in: ["work"] } } }))).toEqual(allJira.filter((id) => id !== moved));
        expect(ids(await query({ connections: ["nope"] }))).toEqual([]);
      });
      // Nothing picked doesn't filter.
      expect(await query({ connections: [] })).toEqual(await query({}));
    });

    it("filters by project", async () => {
      const result = await query({ projects: ["SHOP"] });
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items.every((item) => item.source.project === "SHOP")).toBe(true);
    });

    it("filters by kind", async () => {
      expect(sorted(ids(await query({ kinds: ["bug"] })))).toEqual(["ado:azureDevOps/1215", "ado:azureDevOps/1216", "jira:jira/SHOP-18", "jira:jira/SHOP-25"]);
    });

    it("filters by status", async () => {
      const result = await query({ status: ["done"] });
      expect(sorted(ids(result))).toEqual(["ado:azureDevOps/1189", "ado:azureDevOps/1198", "jira:jira/SHOP-9"]);
    });

    it("filters by assignee", async () => {
      const result = await query({ assigneeIds: ["priya@example.com"] });
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items.every((item) => item.assignee?.name === "Priya Nair")).toBe(true);
    });

    it("filters by no assignee, alone or with people", async () => {
      const unassigned = sampleItems.filter((item) => !item.assignee && item.status !== "removed").map((item) => item.id);
      expect(unassigned.length).toBeGreaterThan(0);
      expect(sorted(ids(await query({ assigneeIds: [UNASSIGNED] })))).toEqual(sorted(unassigned));
      const priya = sampleItems.filter((item) => item.assignee?.id === "priya@example.com").map((item) => item.id);
      expect(sorted(ids(await query({ assigneeIds: ["priya@example.com", UNASSIGNED] })))).toEqual(sorted([...priya, ...unassigned]));
    });

    it("filters by tags: any of them, all of them, or none, as written", async () => {
      const tagged = (test: (labels: string[]) => boolean) => sorted(sampleItems.filter((item) => test(item.labels)).map((item) => item.id));
      expect(sorted(ids(await query({ labels: ["coupons", "refunds"] })))).toEqual(tagged((l) => l.includes("coupons") || l.includes("refunds")));
      expect(sorted(ids(await query({ labels: ["payments", "refunds"], labelsMatch: "all" })))).toEqual(["ado:azureDevOps/1211"]);
      // Tags are as written: "Reliability" isn't "reliability".
      expect(sorted(ids(await query({ labels: ["reliability"] })))).toEqual(["ado:azureDevOps/1207"]);
      expect(sorted(ids(await query({ unlabeled: true })))).toEqual(tagged((l) => l.length === 0));
      expect(sorted(ids(await query({ labels: ["ux"], unlabeled: true })))).toEqual(tagged((l) => l.length === 0 || l.includes("ux")));
    });

    it("filters by parent", async () => {
      expect(sorted(ids(await query({ parentId: "ado:azureDevOps/140" })))).toEqual(["ado:azureDevOps/1189", "ado:azureDevOps/1216", "ado:azureDevOps/1230", "ado:azureDevOps/1231"]);
    });

    it("filters by when it last changed", async () => {
      const newest = sampleItems[0]!;
      expect(ids(await query({ updatedSince: newest.updatedAt }))).toEqual([newest.id]);
    });

    it("filters by sprint and shows its name", async () => {
      await test.db.insert(sprints).values({ id: "s1", source: "jira", connection: "jira", name: "Sprint 12" });
      await withItemChange("jira:jira/SHOP-14", { sprintId: "s1" }, async () => {
        const result = await query({ sprintIds: ["s1"] });
        expect(ids(result)).toEqual(["jira:jira/SHOP-14"]);
        expect(result.items[0]?.sprint).toEqual({ id: "s1", name: "Sprint 12" });
      });
      // Only its own: the sample's sprints plan an item further down.
      await test.db.delete(sprints).where(eq(sprints.id, "s1"));
    });

    it("combines filters", async () => {
      expect(ids(await query({ sources: ["jira"], kinds: ["bug"], status: ["todo"] }))).toEqual(["jira:jira/SHOP-25"]);
    });

    it("limits the results", async () => {
      expect(ids(await query({ limit: 2 }))).toEqual(sampleItems.slice(0, 2).map((item) => item.id));
    });

    it("treats an empty list as no filter", async () => {
      expect(await query({ sources: [] })).toEqual(await query({}));
    });

    it("rejects an invalid query", async () => {
      await expect(query({ limit: -1 })).rejects.toThrow();
    });

    it("leaves removed items out unless asked", async () => {
      await withItemChange("jira:jira/SHOP-14", { status: "removed" }, async () => {
        expect(ids(await query({}))).not.toContain("jira:jira/SHOP-14");
        expect(ids(await query({ status: ["removed"] }))).toEqual(["jira:jira/SHOP-14"]);
      });
    });
  });

  describe("full-text search", () => {
    it("finds words in titles, ignoring case and word forms", async () => {
      expect(sorted(ids(await query({ text: "COUPONS" })))).toEqual(["ado:azureDevOps/1216", "jira:jira/SHOP-18", "jira:jira/SHOP-25"]);
    });

    it("finds words in descriptions", async () => {
      await withItemChange("jira:jira/SHOP-14", { description: "Needs the warehouse feed" }, async () => {
        expect(ids(await query({ text: "warehouse" }))).toEqual(["jira:jira/SHOP-14"]);
      });
    });

    it("needs every word", async () => {
      expect(ids(await query({ text: "coupon delivery" }))).toEqual([]);
    });

    it("ranks a match in the title above one in the description", async () => {
      await withItemChange("jira:jira/SHOP-23", { description: "This mentions settlement in passing." }, async () => {
        expect(ids(await query({ text: "settlement" }))).toEqual(["ado:azureDevOps/1198", "jira:jira/SHOP-23"]);
      });
    });

    it("finds a title with a dash in it by the whole title", async () => {
      await withItemChange("jira:jira/SHOP-14", { title: "Task 1 - test2" }, async () => {
        expect(ids(await query({ text: "Task 1 - test2" }))).toEqual(["jira:jira/SHOP-14"]);
        expect(ids(await query({ text: "task 1 -- test2 -" }))).toEqual(["jira:jira/SHOP-14"]);
      });
    });

    it("finds a word inside a title, joined to others, as in camel case or a Dutch compound", async () => {
      await withItemChange("jira:jira/SHOP-14", { title: "Connect NorthGateDock (Data Hub) to Redis-cluster" }, async () => {
        for (const text of ["northgate", "NorthGate", "dock", "northgate redis", '"data hub"', "gate cluster"]) {
          expect(ids(await query({ text })), text).toEqual(["jira:jira/SHOP-14"]);
        }
        expect(ids(await query({ text: "northgate -redis" }))).toEqual([]);
        // % and _ are letters here, not wildcards.
        expect(ids(await query({ text: "north%dock" }))).toEqual([]);
        expect(ids(await query({ text: "northgate_dock" }))).toEqual([]);
      });
    });

    it("leaves out a word with a dash against it", async () => {
      expect(sorted(ids(await query({ text: "coupon -discount" })))).toEqual(["ado:azureDevOps/1216", "jira:jira/SHOP-18"]);
    });

    it("treats punctuation as text, not as SQL or search syntax", async () => {
      for (const text of ["o'brien'; DROP TABLE work_items; --", "(((", 'a:b & | ! "', "\\"]) {
        await expect(query({ text })).resolves.toBeDefined();
      }
      expect((await query({})).items).toHaveLength(24);
    });
  });

  describe("relations", () => {
    it("returns links from the tools and from this app", async () => {
      const result = await query({ parentId: "ado:azureDevOps/101" });
      const systems = new Set(result.relations.map((r) => r.source.system));
      expect(systems).toEqual(new Set(["azure-devops", "app"]));
    });

    it("includes links with only one end in the results", async () => {
      const result = await query({ sources: ["jira"], kinds: ["story"], text: "guest" });
      const link = result.relations.find((r) => r.from === "ado:azureDevOps/1189");
      expect(link).toMatchObject({ to: "jira:jira/SHOP-9", type: "duplicates", comment: "Built once, tracked by both teams." });
    });

    it("returns none when nothing matches", async () => {
      expect((await query({ text: "nothing-matches-this" })).relations).toEqual([]);
    });
  });

  describe("around", () => {
    const around = (id: string, depth: 1 | 2 | 3, links?: EdgeType[]) => query({ around: { id, depth, ...(links ? { links } : {}) } });

    it("follows parents and children one step", async () => {
      const result = await around("jira:jira/SHOP-15", 1, ["parent"]);
      expect(sorted(ids(result))).toEqual(["jira:jira/SHOP-1", "jira:jira/SHOP-15"]);
    });

    it("goes further with more depth", async () => {
      const result = await around("jira:jira/SHOP-15", 2, ["parent"]);
      expect(ids(result)).toEqual(expect.arrayContaining(["jira:jira/SHOP-14", "jira:jira/SHOP-23", "jira:jira/SHOP-21", "jira:jira/SHOP-9"]));
      expect(ids(result)).not.toContain("ado:azureDevOps/101");
    });

    it("follows links in both directions", async () => {
      expect(sorted(ids(await around("jira:jira/SHOP-14", 1, ["blocks"])))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15"]);
      expect(sorted(ids(await around("jira:jira/SHOP-15", 1, ["blocks"])))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15"]);
    });

    it("only follows the link types asked for", async () => {
      expect(sorted(ids(await around("jira:jira/SHOP-14", 1, ["relates"])))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-23"]);
    });

    it("crosses tools through links this app stores", async () => {
      expect(sorted(ids(await around("jira:jira/SHOP-9", 1, ["duplicates"])))).toEqual(["ado:azureDevOps/1189", "jira:jira/SHOP-9"]);
    });

    it("crosses tools through duplicate suggestions", async () => {
      expect(sorted(ids(await around("jira:jira/SHOP-14", 1, ["possible-duplicate"])))).toEqual(["ado:azureDevOps/1231", "jira:jira/SHOP-14"]);
    });

    it("stops following a suggestion once the pair is decided", async () => {
      const pair = "ado:azureDevOps/1231~jira:jira/SHOP-14";
      await test.db.update(duplicateCandidates).set({ decision: "different" }).where(eq(duplicateCandidates.pairId, pair));
      expect(ids(await around("jira:jira/SHOP-14", 1, ["possible-duplicate"]))).toEqual(["jira:jira/SHOP-14"]);
      await test.db.update(duplicateCandidates).set({ decision: null }).where(eq(duplicateCandidates.pairId, pair));
    });

    it("skips suggestions the AI judge called unrelated", async () => {
      const pair = "ado:azureDevOps/1231~jira:jira/SHOP-14";
      await test.db.update(duplicateCandidates).set({ verdict: "different" }).where(eq(duplicateCandidates.pairId, pair));
      expect(ids(await around("jira:jira/SHOP-14", 1, ["possible-duplicate"]))).toEqual(["jira:jira/SHOP-14"]);
      await test.db.update(duplicateCandidates).set({ verdict: "overlap" }).where(eq(duplicateCandidates.pairId, pair));
      expect(sorted(ids(await around("jira:jira/SHOP-14", 1, ["possible-duplicate"])))).toEqual(["ado:azureDevOps/1231", "jira:jira/SHOP-14"]);
      await test.db.update(duplicateCandidates).set({ verdict: null }).where(eq(duplicateCandidates.pairId, pair));
    });

    it("doesn't follow plain URLs", async () => {
      const link = { id: "url", fromId: "jira:jira/SHOP-14", toId: "https://example.com/x", type: "link", sourceSystem: "jira", rawType: "link" };
      await test.db.insert(relations).values(link);
      const found = await neighborhood(test.db, compileQuery({ around: { id: "jira:jira/SHOP-14", depth: 3 } }).around!);
      expect(found).not.toContain("https://example.com/x");
      await test.db.delete(relations).where(eq(relations.id, "url"));
    });

    it("survives a cycle", async () => {
      const row = (id: string, fromId: string, toId: string) => ({ id, fromId, toId, type: "blocks", sourceSystem: "jira", rawType: "Blocks" });
      await test.db.insert(relations).values([row("c1", "jira:jira/SHOP-14", "jira:jira/SHOP-23"), row("c2", "jira:jira/SHOP-23", "jira:jira/SHOP-15")]);
      expect(sorted(ids(await around("jira:jira/SHOP-14", 3, ["blocks"])))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-23"]);
      await test.db.delete(relations).where(inArray(relations.id, ["c1", "c2"]));
    });

    it("doesn't step through a removed item", async () => {
      await withItemChange("jira:jira/SHOP-1", { status: "removed" }, async () => {
        expect(ids(await around("jira:jira/SHOP-15", 3, ["parent"]))).toEqual(["jira:jira/SHOP-15"]);
      });
    });

    it("applies filters to everything it finds", async () => {
      const result = await query({ around: { id: "jira:jira/SHOP-15", depth: 2, links: ["parent"] }, status: ["done"] });
      expect(ids(result)).toEqual(["jira:jira/SHOP-9"]);
    });

    it("finds nothing around an item that doesn't exist", async () => {
      expect(ids(await around("jira:jira/NOPE-1", 3))).toEqual([]);
    });
  });

  describe("drafts overlay", () => {
    const shop14 = "jira:jira/SHOP-14";
    const withDrafts = (q: Query = {}) => query({ ...q, includeDrafts: true });
    const item = (result: QueryResult, id: string) => result.items.find((item) => item.id === id);
    const blocks: Relation = { from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1198", type: "blocks", source: { system: "app", rawType: "blocks" } };

    it("reads every kind of op back from the database intact", async () => {
      const ops: DraftOp[] = [
        { kind: "update", itemId: shop14, fields: { title: "x", assigneeId: null, labels: ["a"], points: 1 } },
        { kind: "move", itemId: shop14, boardId: "jira:jira/42", column: "Done" },
        { kind: "rank", itemId: shop14, beforeId: "jira:jira/SHOP-23" },
        { kind: "create", tempId: "t", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "x" } },
        { kind: "delete", itemId: shop14 },
        { kind: "add-link", relation: blocks },
        { kind: "remove-link", relation: blocks },
        { kind: "local-link", relation: blocks },
        { kind: "duplicate-decision", pairId: "a~b", decision: "same" },
      ];
      for (const op of ops) await addDraft(op);
      const rows = await test.db.select().from(drafts);
      expect(rows.map((r) => r.op).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([...ops].sort((a, b) => a.kind.localeCompare(b.kind)));
      await expect(withDrafts()).resolves.toBeDefined();
    });

    it("ignores drafts unless asked", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { title: "Changed" } });
      const plain = await query({});
      expect(item(plain, shop14)?.title).toBe("Show the delivery date on the cart page");
      expect(item(plain, shop14)?.draft).toBeUndefined();
    });

    it("shows the same as without drafts when there are none", async () => {
      expect(await withDrafts()).toEqual(await query({}));
    });

    it("shows a drafted change, marked", async () => {
      const id = await addDraft({ kind: "update", itemId: shop14, fields: { title: "Changed" } });
      const found = item(await withDrafts(), shop14);
      expect(found?.title).toBe("Changed");
      expect(found?.draft).toMatchObject({ draftIds: [id], changed: ["title"], isNew: false });
    });

    it("doesn't touch the snapshot", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { title: "Changed" } });
      await withDrafts();
      const [row] = await test.db.select({ title: workItems.title }).from(workItems).where(eq(workItems.id, shop14));
      expect(row?.title).toBe("Show the delivery date on the cart page");
    });

    it("ignores drafts that aren't open", async () => {
      const op: DraftOp = { kind: "update", itemId: shop14, fields: { title: "Changed" } };
      await addDraft(op, { state: "applied" });
      await addDraft(op, { state: "discarded" });
      expect(item(await withDrafts(), shop14)?.title).toBe("Show the delivery date on the cart page");
    });

    it("looks up names for drafted people, and states for drafted changes", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { assigneeId: "daan@example.com", state: "Done" } });
      const found = item(await withDrafts(), shop14);
      expect(found?.assignee).toEqual({ id: "daan@example.com", name: "Daan Bakker", email: "daan@example.com" });
      expect(found?.source.state).toBe("Done");
      expect(found?.status).toBe("done");
    });

    it("learns a state's category from other types in the project", async () => {
      // No epic is Done in the sample, but stories are.
      await addDraft({ kind: "update", itemId: "jira:jira/SHOP-1", fields: { state: "Done" } });
      expect(item(await withDrafts(), "jira:jira/SHOP-1")?.status).toBe("done");
    });

    it("keeps the status when the state isn't known or the types disagree on it", async () => {
      await addDraft({ kind: "update", itemId: "jira:jira/SHOP-1", fields: { state: "Parked" } });
      expect(item(await withDrafts(), "jira:jira/SHOP-1")?.status).toBe("in_progress");
      await test.db.delete(drafts);

      // "Done" now means two things among SHOP's types, so an epic can't tell which applies.
      await withItemChange("jira:jira/SHOP-18", { state: "Done", status: "in_progress" }, async () => {
        await addDraft({ kind: "update", itemId: "jira:jira/SHOP-1", fields: { state: "Done" } });
        expect(item(await withDrafts(), "jira:jira/SHOP-1")?.status).toBe("in_progress");
      });
    });

    it("gives an item a drafted type's kind, from the project's types", async () => {
      // A type whose name says nothing about its kind: only the project's types know it's a story.
      await test.db.insert(workItemTypes).values({ source: "jira", connection: "jira", project: "SHOP", name: "Spike", kind: "story", states: [{ name: "To Do", category: "todo" }] });
      try {
        await addDraft({ kind: "update", itemId: shop14, fields: { type: "Spike" } });
        expect(item(await withDrafts(), shop14)).toMatchObject({ kind: "story", source: { type: "Spike" } });
        await addDraft({ kind: "update", itemId: "jira:jira/SHOP-21", fields: { type: "Bug" } });
        expect(ids(await withDrafts({ kinds: ["bug"] }))).toContain("jira:jira/SHOP-21");
      } finally {
        await test.db.delete(workItemTypes).where(eq(workItemTypes.name, "Spike"));
      }
    });

    it("drops an item a draft moves out of the filter", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { state: "Done" } });
      expect(ids(await withDrafts({ status: ["todo"] }))).not.toContain(shop14);
    });

    it("adds an item a draft moves into the filter", async () => {
      expect(ids(await query({ status: ["done"] }))).not.toContain(shop14);
      await addDraft({ kind: "update", itemId: shop14, fields: { state: "Done" } });
      expect(ids(await withDrafts({ status: ["done"] }))).toContain(shop14);
    });

    it("filters on drafted text", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { title: "Warehouse feed" } });
      expect(ids(await withDrafts({ text: "warehouse" }))).toEqual([shop14]);
      expect(ids(await withDrafts({ text: "cart" }))).not.toContain(shop14);
    });

    it("doesn't pull in an item a draft touches without making it match", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { title: "Changed" } });
      expect(ids(await withDrafts({ sources: ["azure-devops"] }))).not.toContain(shop14);
    });

    it("shows draft items, first, and filters them", async () => {
      const op: DraftOp = {
        kind: "create",
        tempId: "draft:1",
        target: { system: "jira", project: "SHOP", type: "Story" },
        fields: { title: "Show stored cards at checkout", parentId: "jira:jira/SHOP-26" },
      };
      await addDraft(op);
      const all = await withDrafts();
      expect(all.items).toHaveLength(25);
      expect(all.items[0]).toMatchObject({ id: "draft:1", kind: "story", draft: { isNew: true } });
      expect(ids(await withDrafts({ parentId: "jira:jira/SHOP-26" }))).toContain("draft:1");
      expect(ids(await withDrafts({ sources: ["azure-devops"] }))).not.toContain("draft:1");
      expect(ids(await query({}))).not.toContain("draft:1");
    });

    it("keeps only what drafts change or make for drafted, with the other filters on top", async () => {
      await addDraft({ kind: "update", itemId: shop14, fields: { title: "Retitled in a draft" } });
      await addDraft({ kind: "create", tempId: "draft:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Made in a draft" } });
      const drafted = await query({ drafted: true });
      expect(ids(drafted).sort()).toEqual(["draft:1", shop14]);
      expect(item(drafted, shop14)?.title).toBe("Retitled in a draft");
      expect(ids(await query({ drafted: true, kinds: ["story"], text: "made" }))).toEqual(["draft:1"]);
      expect(ids(await query({ drafted: true, sources: ["azure-devops"] }))).toEqual([]);
    });

    it("finds nothing for drafted without open drafts", async () => {
      expect(ids(await query({ drafted: true }))).toEqual([]);
    });

    it("still fills the limit when a draft drops an item from the page", async () => {
      await addDraft({ kind: "update", itemId: sampleItems[0]!.id, fields: { state: "Done" } });
      const result = await withDrafts({ status: ["in_progress"], limit: 3 });
      expect(result.items).toHaveLength(3);
      expect(ids(result)).not.toContain(sampleItems[0]!.id);
    });

    it("marks an item a draft wants deleted", async () => {
      await addDraft({ kind: "delete", itemId: shop14 });
      expect(item(await withDrafts(), shop14)?.draft?.pendingDelete).toBe(true);
    });

    it("shows drafted links and hides nothing removed", async () => {
      const added = await addDraft({ kind: "local-link", relation: blocks });
      const stored: Relation = { from: "jira:jira/SHOP-15", to: "jira:jira/SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } };
      const gone = await addDraft({ kind: "remove-link", relation: stored });
      const result = await withDrafts();
      expect(result.relations.find((r) => r.to === "ado:azureDevOps/1198" && r.from === shop14)?.draft).toEqual({ draftId: added, change: "added" });
      expect(result.relations.find((r) => r.from === "jira:jira/SHOP-15" && r.to === shop14)?.draft).toEqual({ draftId: gone, change: "removed" });
    });

    describe("with around", () => {
      const aroundDrafts = (id: string, links: EdgeType[], depth: 1 | 2 | 3 = 1) => withDrafts({ around: { id, depth, links } });

      it("follows a drafted link", async () => {
        expect(ids(await aroundDrafts(shop14, ["blocks"]))).not.toContain("ado:azureDevOps/1198");
        await addDraft({ kind: "local-link", relation: blocks });
        expect(sorted(ids(await aroundDrafts(shop14, ["blocks"])))).toEqual(["ado:azureDevOps/1198", "jira:jira/SHOP-14", "jira:jira/SHOP-15"]);
      });

      it("doesn't follow a link a draft removes", async () => {
        const stored: Relation = { from: "jira:jira/SHOP-15", to: "jira:jira/SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } };
        await addDraft({ kind: "remove-link", relation: stored });
        expect(ids(await aroundDrafts(shop14, ["blocks"]))).toEqual([shop14]);
      });

      it("follows a drafted parent instead of the stored one", async () => {
        await addDraft({ kind: "update", itemId: shop14, fields: { parentId: "jira:jira/SHOP-26" } });
        expect(sorted(ids(await aroundDrafts(shop14, ["parent"])))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-26"]);
      });

      it("reaches a draft item through its parent", async () => {
        await addDraft({
          kind: "create",
          tempId: "draft:2",
          target: { system: "jira", project: "SHOP", type: "Story" },
          fields: { title: "New child", parentId: "jira:jira/SHOP-26" },
        });
        expect(ids(await aroundDrafts("jira:jira/SHOP-26", ["parent"]))).toContain("draft:2");
      });

      it("drops a suggestion for a pair drafted as different", async () => {
        await addDraft({ kind: "duplicate-decision", pairId: "ado:azureDevOps/1231~jira:jira/SHOP-14", decision: "different" });
        expect(ids(await aroundDrafts(shop14, ["possible-duplicate"]))).toEqual([shop14]);
      });

      it("ignores drafted links without includeDrafts", async () => {
        await addDraft({ kind: "local-link", relation: blocks });
        expect(ids(await query({ around: { id: shop14, depth: 1, links: ["blocks"] } }))).not.toContain("ado:azureDevOps/1198");
      });
    });
  });

  describe("exceptions (also)", () => {
    it("adds the named items and the children of the named ones to what the filters find", async () => {
      const bugs = ids(await query({ kinds: ["bug"] }));
      expect(bugs).not.toContain("jira:jira/SHOP-14");
      expect(sorted(ids(await query({ kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"] } })))).toEqual(sorted([...bugs, "jira:jira/SHOP-14"]));
      const underEpic = sampleItems.filter((item) => item.parentId === "jira:jira/SHOP-26" && item.status !== "removed").map((item) => item.id);
      expect(sorted(ids(await query({ kinds: ["bug"], also: { childrenOf: ["jira:jira/SHOP-26"] } })))).toEqual(sorted([...bugs, ...underEpic]));
      // A graph group's members are its children: Jira's bugs without a parent.
      expect(ids(await query({ text: "iDEAL", also: { childrenOf: ["group:jira:bug"] } }))).toEqual(expect.arrayContaining(["jira:jira/SHOP-18", "jira:jira/SHOP-25"]));
    });

    it("beats the words and the neighborhood, but not parentId or a removed item", async () => {
      expect(ids(await query({ text: "no item has these words", also: { ids: ["ado:azureDevOps/1220"] } }))).toEqual(["ado:azureDevOps/1220"]);
      expect(ids(await query({ around: { id: "jira:jira/SHOP-26", depth: 1, links: ["parent"] }, also: { ids: ["ado:azureDevOps/1220"] } }))).toContain("ado:azureDevOps/1220");
      expect(ids(await query({ parentId: "jira:jira/SHOP-1", kinds: ["bug"], also: { ids: ["ado:azureDevOps/1220", "jira:jira/SHOP-14"] } }))).toEqual(["jira:jira/SHOP-14"]);
      await withItemChange("ado:azureDevOps/1220", { status: "removed" }, async () => {
        expect(ids(await query({ kinds: ["bug"], also: { ids: ["ado:azureDevOps/1220"] } }))).not.toContain("ado:azureDevOps/1220");
        expect(ids(await query({ status: ["removed"], kinds: ["bug"], also: { ids: ["ado:azureDevOps/1220"] } }))).not.toContain("ado:azureDevOps/1220");
      });
    });

    it("keeps an item a draft moves under a parent whose children show", async () => {
      await addDraft({ kind: "update", itemId: "ado:azureDevOps/1224", fields: { parentId: "ado:azureDevOps/140" } });
      expect(ids(await query({ kinds: ["bug"], includeDrafts: true, also: { childrenOf: ["ado:azureDevOps/140"] } }))).toContain("ado:azureDevOps/1224");
      expect(ids(await query({ kinds: ["bug"], includeDrafts: true, also: { childrenOf: ["ado:azureDevOps/101"] } }))).not.toContain("ado:azureDevOps/1224");
    });
  });

  describe("where", () => {
    const live = sampleItems.filter((item) => item.status !== "removed");
    const expected = (test: (item: (typeof live)[number]) => boolean) => sorted(live.filter(test).map((item) => item.id));

    it("finds what its conditions say, as the check in memory does", async () => {
      const cases: Where[] = [
        { or: [{ field: "assignee", in: ["sanne@example.com"] }, { field: "tag", in: ["tech debt"] }] },
        { not: { field: "assignee", in: ["priya@example.com"] } },
        { and: [{ field: "assignee", empty: true }, { not: { field: "kind", in: ["epic", "feature"] } }] },
        { or: [{ field: "sprint", in: ["ado:azureDevOps/Phoenix\\Sprint 12"] }, { and: [{ field: "tag", empty: true }, { field: "status", in: ["done"] }] }] },
        { not: { or: [{ field: "tool", in: ["jira"] }, { field: "parent", empty: true }] } },
        { and: [{ field: "text", has: "refund" }, { not: { field: "project", in: ["SHOP"] } }] },
        { or: [{ field: "id", in: ["jira:jira/SHOP-9", "ado:azureDevOps/100"] }, { field: "parent", in: ["jira:jira/SHOP-26"] }] },
        { field: "updated", before: "2000-01-01T00:00:00Z" },
        { not: { field: "updated", before: "2000-01-01T00:00:00Z" } },
      ];
      for (const where of cases) {
        const plan = compileQuery({ where });
        expect(sorted(ids(await query({ where }))), JSON.stringify(where)).toEqual(expected((item) => matchesQuery(item, plan)));
      }
      expect(ids(await query({ where: cases[0]! })).length).toBeGreaterThan(0);
    });

    it("counts together with the flat fields, and exceptions still show", async () => {
      const where: Where = { not: { field: "tag", in: ["ux"] } };
      expect(sorted(ids(await query({ kinds: ["story"], sources: ["jira"], where })))).toEqual(
        expected((item) => item.kind === "story" && item.source.system === "jira" && !item.labels.includes("ux")),
      );
      expect(ids(await query({ kinds: ["story"], sources: ["jira"], where, also: { ids: ["jira:jira/SHOP-14"] } }))).toContain("jira:jira/SHOP-14");
    });

    it("knows which items drafts touch", async () => {
      await addDraft({ kind: "update", itemId: "ado:azureDevOps/1224", fields: { title: "Renamed" } });
      expect(ids(await query({ where: { field: "drafted", is: true } }))).toEqual(["ado:azureDevOps/1224"]);
      expect(ids(await query({ kinds: ["story"], where: { not: { field: "drafted", is: true } } }))).not.toContain("ado:azureDevOps/1224");
    });

    it("compares the first and the last day of an item's bar on the plan chart, as the check in memory does", async () => {
      const cases: Where[] = [
        { field: "end", compare: "<", day: "2026-02-14" },
        { field: "end", compare: "<=", day: "2026-02-13" },
        { field: "end", compare: "=", day: "2026-02-13" },
        { field: "end", compare: ">=", day: "2026-02-14" },
        { field: "start", compare: ">", day: "2026-02-01" },
        { not: { field: "end", compare: "<", day: "2026-02-14" } },
        { field: "end", empty: true },
        { and: [{ field: "start", empty: true }, { not: { field: "end", empty: true } }] },
      ];
      for (const where of cases) {
        const plan = compileQuery({ where });
        expect(sorted(ids(await query({ where }))), JSON.stringify(where)).toEqual(expected((item) => matchesQuery(item, plan)));
      }
      // Late and not done: SHOP-14 is, with its last day on 13 February.
      const late = ids(await query({ status: ["todo", "in_progress"], where: { field: "end", compare: "<", day: "2026-02-14" } }));
      expect(late).toContain("jira:jira/SHOP-14");
      // #1232 has no dates of its own: its sprint ends that day.
      expect(late).toContain("ado:azureDevOps/1232");
      // An item with no last day matches no comparison, and its "not" does.
      expect(ids(await query({ where: cases[0]! }))).not.toContain("jira:jira/SHOP-23");
      expect(ids(await query({ where: cases[5]! }))).toContain("jira:jira/SHOP-23");
    });

    it("takes a sprint's days for an item without dates of its own, and the later of two dates the wrong way round as the last", async () => {
      const on = (field: "start" | "end", day: string): Where => ({ field, compare: "=", day });
      await test.db.insert(sprints).values({ id: "s2", source: "jira", connection: "jira", name: "Sprint 5", start: new Date("2027-03-01T09:00:00Z"), end: new Date("2027-03-12T15:00:00Z") });
      try {
        await withItemChange("jira:jira/SHOP-23", { sprintId: "s2", startDate: null, endDate: null }, async () => {
          expect(ids(await query({ where: on("end", "2027-03-12") }))).toEqual(["jira:jira/SHOP-23"]);
          expect(ids(await query({ where: on("start", "2027-03-01") }))).toEqual(["jira:jira/SHOP-23"]);
        });
        // Its own date goes before its sprint's, also when it has only one.
        await withItemChange("jira:jira/SHOP-23", { sprintId: "s2", startDate: null, endDate: "2027-04-01" }, async () => {
          expect(ids(await query({ where: on("end", "2027-04-01") }))).toEqual(["jira:jira/SHOP-23"]);
          expect(ids(await query({ where: { and: [{ field: "start", empty: true }, { field: "id", in: ["jira:jira/SHOP-23"] }] } }))).toEqual(["jira:jira/SHOP-23"]);
        });
        await withItemChange("jira:jira/SHOP-23", { startDate: "2027-05-10", endDate: "2027-05-01" }, async () => {
          expect(ids(await query({ where: on("end", "2027-05-10") }))).toEqual(["jira:jira/SHOP-23"]);
          expect(ids(await query({ where: on("start", "2027-05-01") }))).toEqual(["jira:jira/SHOP-23"]);
        });
      } finally {
        await test.db.delete(sprints).where(eq(sprints.id, "s2"));
      }
    });

    const blocked: Where = { field: "blocked", is: true };
    const blocking: Where = { field: "blocking", is: true };

    it("knows which items are blocked and which block, by the tools' links and the ones kept here", async () => {
      // SHOP-21 is blocked by #1220 through a link between the tools, which only this app holds.
      expect(sorted(ids(await query({ where: blocked })))).toEqual(["ado:azureDevOps/1207", "ado:azureDevOps/1211", "ado:azureDevOps/1230", "jira:jira/SHOP-14", "jira:jira/SHOP-21"]);
      expect(sorted(ids(await query({ where: blocking })))).toEqual(["ado:azureDevOps/1215", "ado:azureDevOps/1220", "jira:jira/SHOP-15"]);
      expect(sorted(ids(await query({ sources: ["jira"], where: { or: [blocked, blocking] } })))).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-21"]);
      const others = sorted(ids(await query({ where: { not: blocked } })));
      expect(others).not.toContain("jira:jira/SHOP-14");
      expect(others).toHaveLength(sampleItems.filter((item) => item.status !== "removed").length - 5);
    });

    it("stops counting a blocker once it's done, as the details do", async () => {
      await withItemChange("jira:jira/SHOP-15", { status: "done", state: "Done" }, async () => {
        expect(ids(await query({ where: blocked }))).not.toContain("jira:jira/SHOP-14");
        expect(ids(await query({ where: blocking }))).not.toContain("jira:jira/SHOP-15");
      });
      // And an item doesn't block what's done already.
      await withItemChange("jira:jira/SHOP-14", { status: "done", state: "Done" }, async () => {
        expect(ids(await query({ where: blocking }))).not.toContain("jira:jira/SHOP-15");
      });
    });

    it("says the same of an item a draft changed, which is checked in memory", async () => {
      await addDraft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Renamed" } });
      await addDraft({ kind: "update", itemId: "jira:jira/SHOP-23", fields: { title: "Renamed too" } });
      const shown = ids(await query({ includeDrafts: true, sources: ["jira"], where: blocked }));
      expect(sorted(shown)).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-21"]);
    });
  });

  describe("possible duplicates", () => {
    /** The items the details suggest a duplicate for: a pair isSuggestion takes, whose other item is in its tool. */
    async function suggested(): Promise<string[]> {
      const live = new Set((await test.db.select({ id: workItems.id }).from(workItems).where(sql`${workItems.status} <> 'removed' AND ${workItems.removedAt} IS NULL`)).map((row) => row.id));
      const pairs = (await test.db.select().from(duplicateCandidates)).filter(isSuggestion);
      return sorted(new Set(pairs.flatMap((pair) => [[pair.aId, pair.bId], [pair.bId, pair.aId]]).filter(([item, other]) => live.has(item!) && live.has(other!)).map(([item]) => item!)));
    }

    it("keeps only the items with possible duplicates, or only those without, as their details say", async () => {
      const expected = await suggested();
      expect(expected.length).toBeGreaterThan(2);
      expect(sorted(ids(await query({ duplicates: true })))).toEqual(expected);
      expect(sorted(ids(await query({ where: { field: "duplicates", is: true } })))).toEqual(expected);
      const without = ids(await query({ duplicates: false }));
      expect(without.some((id) => expected.includes(id))).toBe(false);
      expect(without).toHaveLength(sampleItems.filter((item) => item.status !== "removed").length - expected.length);
      expect(sorted(ids(await query({ where: { not: { field: "duplicates", is: true } } })))).toEqual(sorted(without));
    });

    it("stops counting a pair once I decide it, or the judge calls it different", async () => {
      const [pair] = (await test.db.select().from(duplicateCandidates)).filter(isSuggestion);
      const before = await suggested();
      try {
        await test.db.update(duplicateCandidates).set({ decision: "different" }).where(eq(duplicateCandidates.pairId, pair!.pairId));
        expect(sorted(ids(await query({ duplicates: true })))).toEqual(await suggested());
        await test.db.update(duplicateCandidates).set({ decision: null, verdict: "different" }).where(eq(duplicateCandidates.pairId, pair!.pairId));
        expect(sorted(ids(await query({ duplicates: true })))).toEqual(await suggested());
        expect(await suggested()).not.toEqual(before);
      } finally {
        await test.db.update(duplicateCandidates).set({ decision: pair!.decision, verdict: pair!.verdict }).where(eq(duplicateCandidates.pairId, pair!.pairId));
      }
    });

    it("reads their ids once for a request, and its queries find the same with them as without", async () => {
      expect(await possibleDuplicateIds(test.db, compileQuery({ kinds: ["bug"] }))).toBeUndefined();
      const expected = await suggested();
      const queries: Query[] = [{ duplicates: true }, { duplicates: false }, { kinds: ["bug", "story"], where: { or: [{ field: "duplicates", is: true }, { field: "status", in: ["done"] }] } }, { where: { not: { field: "duplicates", is: true } } }];
      for (const query of queries) {
        const plan = compileQuery(query);
        const once = await possibleDuplicateIds(test.db, plan);
        expect(sorted(once ?? [])).toEqual(expected);
        const read = async (ids: FilterIds) => sorted((await test.db.select({ id: workItems.id }).from(workItems).where(filtersOf(plan, ids))).map((row) => row.id));
        expect(await read({ duplicates: once }), JSON.stringify(query)).toEqual(await read({}));
      }
    });

    it("says the same of an item a draft changed, which is checked in memory", async () => {
      const [withOne] = await suggested();
      await addDraft({ kind: "update", itemId: withOne!, fields: { title: "Renamed" } });
      expect(ids(await query({ includeDrafts: true, duplicates: true }))).toContain(withOne);
      expect(ids(await query({ includeDrafts: true, duplicates: false }))).not.toContain(withOne);
    });
  });

  it("leaves the stored local links as the seed wrote them", async () => {
    const rows = await test.db.select().from(localLinks);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.sourceSystem === "app")).toBe(true);
  });
});
