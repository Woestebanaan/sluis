import { describe, expect, it } from "vitest";
import { draftOpSchema, querySchema, viewSpecSchema, workItemSchema } from "./schemas";
import { sampleItems } from "./sample";

describe("workItemSchema", () => {
  it("accepts every sample item", () => {
    for (const item of sampleItems) expect(workItemSchema.safeParse(item).success).toBe(true);
  });
});

describe("draftOpSchema", () => {
  it("accepts each kind of op", () => {
    const relation = { from: "jira:jira/SHOP-1", to: "jira:jira/SHOP-2", type: "blocks", source: { system: "jira", rawType: "Blocks" } };
    const ops = [
      { kind: "update", itemId: "jira:jira/SHOP-1", fields: { title: "New", assigneeId: null, points: 3 } },
      { kind: "move", itemId: "jira:jira/SHOP-1", boardId: "jira:jira/42", column: "Done" },
      { kind: "rank", itemId: "jira:jira/SHOP-1", beforeId: "jira:jira/SHOP-2" },
      { kind: "create", tempId: "t1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "New" } },
      { kind: "delete", itemId: "jira:jira/SHOP-1" },
      { kind: "add-link", relation },
      { kind: "remove-link", relation },
      { kind: "local-link", relation: { ...relation, source: { system: "app", rawType: "blocks" } } },
      { kind: "duplicate-decision", pairId: "a~b", decision: "same" },
    ];
    for (const op of ops) expect(draftOpSchema.safeParse(op).success, JSON.stringify(op)).toBe(true);
  });

  it("rejects a field that doesn't exist instead of dropping it", () => {
    expect(draftOpSchema.safeParse({ kind: "update", itemId: "a", fields: { status: "Done" } }).success).toBe(false);
  });

  it("requires a title on a new item", () => {
    const op = { kind: "create", tempId: "t1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: {} };
    expect(draftOpSchema.safeParse(op).success).toBe(false);
  });

  it("requires a neighbor on a rank change, and says so", () => {
    const parsed = draftOpSchema.safeParse({ kind: "rank", itemId: "a" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toContain("beforeId or afterId");
  });

  it("rejects a priority outside 1 to 4", () => {
    expect(draftOpSchema.safeParse({ kind: "update", itemId: "a", fields: { priority: 5 } }).success).toBe(false);
  });

  it("has no op that applies anything", () => {
    expect(draftOpSchema.safeParse({ kind: "apply", draftId: "d1" }).success).toBe(false);
  });
});

describe("querySchema and viewSpecSchema", () => {
  it("rejects an unknown filter", () => {
    expect(querySchema.safeParse({ owner: "me" }).success).toBe(false);
  });

  it("only allows traversal depths 1 to 3", () => {
    expect(querySchema.safeParse({ around: { id: "a", depth: 3 } }).success).toBe(true);
    expect(querySchema.safeParse({ around: { id: "a", depth: 4 } }).success).toBe(false);
  });

  it("parses each view", () => {
    for (const spec of [
      { view: "graph", query: {}, focus: "jira:jira/SHOP-1" },
      { view: "board", query: { sources: ["jira"] }, focus: "jira:jira/SHOP-1", groupBy: "assignee" },
      { view: "list", query: {}, focus: "ado:azureDevOps/1207", columns: ["title"], sort: [{ field: "title", dir: "asc" }], groupBy: "kind" },
    ]) {
      expect(viewSpecSchema.safeParse(spec).success, spec.view).toBe(true);
    }
    expect(viewSpecSchema.safeParse({ view: "timeline", query: {} }).success).toBe(false);
  });

  it("refuses the graph's old link and duplicate settings, which a tree of parents doesn't have", () => {
    for (const extra of [{ merge: true }, { strictness: "loose" }, { links: ["blocks"] }]) {
      expect(viewSpecSchema.safeParse({ view: "graph", query: {}, ...extra }).success).toBe(false);
    }
  });
});
