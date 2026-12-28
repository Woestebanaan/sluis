import { describe, expect, it } from "vitest";
import type { DraftOp, Relation } from "../schemas";
import { closeStates, conflictRows, earliestDate, itemToFocus, opProblem, replaceTempId, systemOfOp, targetItemId } from "../index";
import { sampleItems } from "../sample";

const link = (from: string, to: string, type: Relation["type"] = "blocks", system: Relation["source"]["system"] = "jira"): Relation => ({
  from,
  to,
  type,
  source: { system, rawType: type },
});

describe("what an op is about", () => {
  it("names the item a change is written to, with links on their from end", () => {
    expect(targetItemId({ kind: "update", itemId: "jira:jira/SHOP-1", fields: { title: "x" } })).toBe("jira:jira/SHOP-1");
    expect(targetItemId({ kind: "add-link", relation: link("ado:azureDevOps/1", "ado:azureDevOps/2", "blocks", "azure-devops") })).toBe("ado:azureDevOps/1");
    expect(targetItemId({ kind: "local-link", relation: link("ado:azureDevOps/1", "jira:jira/A-1", "relates", "app") })).toBeNull();
    expect(targetItemId({ kind: "remove-link", relation: link("ado:azureDevOps/1", "jira:jira/A-1", "relates", "app") })).toBeNull();
  });

  it("sends each op to its tool, and local ones to this app", () => {
    expect(systemOfOp({ kind: "delete", itemId: "ado:azureDevOps/7" })).toBe("azure-devops");
    expect(systemOfOp({ kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "t" } })).toBe("jira");
    expect(systemOfOp({ kind: "duplicate-decision", pairId: "a::b", decision: "same" })).toBe("app");
  });
});

describe("itemToFocus", () => {
  const create: DraftOp = { kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "t" } };

  it("opens the item a change is about, and a new item once it's there", () => {
    expect(itemToFocus({ kind: "update", itemId: "jira:jira/SHOP-1", fields: { title: "x" } }, { status: "applied", itemId: "jira:jira/SHOP-1" })).toBe("jira:jira/SHOP-1");
    expect(itemToFocus({ kind: "move", itemId: "ado:azureDevOps/7", boardId: "b", column: "Done" }, { status: "failed" })).toBe("ado:azureDevOps/7");
    expect(itemToFocus({ kind: "local-link", relation: link("ado:azureDevOps/1", "jira:jira/A-1", "relates", "app") }, { status: "applied", itemId: "ado:azureDevOps/1" })).toBe("ado:azureDevOps/1");
    expect(itemToFocus(create, { status: "applied", itemId: "jira:jira/SHOP-99" })).toBe("jira:jira/SHOP-99");
    expect(itemToFocus(create, { status: "failed" })).toBeUndefined();
  });

  it("opens nothing for a deleted item or a duplicate decision, so the toast opens the activity", () => {
    expect(itemToFocus({ kind: "delete", itemId: "ado:azureDevOps/7" }, { status: "applied", itemId: "ado:azureDevOps/7" })).toBeUndefined();
    expect(itemToFocus({ kind: "delete", itemId: "ado:azureDevOps/7" }, { status: "skipped" })).toBe("ado:azureDevOps/7");
    expect(itemToFocus({ kind: "duplicate-decision", pairId: "a::b", decision: "same" }, { status: "applied", itemId: "a::b" })).toBeUndefined();
  });
});

describe("replaceTempId", () => {
  it("swaps a new item's temporary id everywhere a later draft names it", () => {
    const ops: DraftOp[] = [
      { kind: "update", itemId: "new:1", fields: { parentId: "new:1" } },
      { kind: "add-link", relation: link("jira:jira/SHOP-2", "new:1") },
      { kind: "rank", itemId: "jira:jira/SHOP-2", beforeId: "new:1" },
      { kind: "create", tempId: "new:2", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "child", parentId: "new:1" } },
    ];
    expect(ops.map((op) => replaceTempId(op, "new:1", "jira:jira/SHOP-99"))).toEqual([
      { kind: "update", itemId: "jira:jira/SHOP-99", fields: { parentId: "jira:jira/SHOP-99" } },
      { kind: "add-link", relation: link("jira:jira/SHOP-2", "jira:jira/SHOP-99") },
      { kind: "rank", itemId: "jira:jira/SHOP-2", beforeId: "jira:jira/SHOP-99" },
      { kind: "create", tempId: "new:2", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "child", parentId: "jira:jira/SHOP-99" } },
    ]);
  });
});

describe("opProblem", () => {
  it("stops any change that names a draft item, and says so for a parent", () => {
    expect(opProblem({ kind: "add-link", relation: link("jira:jira/SHOP-2", "new:1") })).toMatch(/^new:1 is a draft item, and a draft item can't be linked or changed/);
    expect(opProblem({ kind: "local-link", relation: link("new:1", "ado:azureDevOps/3", "relates", "app") })).toMatch(/new:1 is a draft item/);
    expect(opProblem({ kind: "update", itemId: "new:1", fields: { title: "x" } })).toMatch(/new:1 is a draft item/);
    // Not "a parent has to be in the same tool", which it used to say.
    expect(opProblem({ kind: "update", itemId: "jira:jira/SHOP-2", fields: { parentId: "new:1" } })).toMatch(/^new:1 is a draft item, and a draft item can't be a parent/);
    expect(opProblem({ kind: "create", tempId: "new:2", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "child", parentId: "new:1" } })).toMatch(
      /can't be a parent/,
    );
  });

  it("keeps parents, ranks and tool links within one tool", () => {
    expect(opProblem({ kind: "update", itemId: "jira:jira/SHOP-2", fields: { parentId: "ado:azureDevOps/3" } })).toMatch(/same tool/);
    expect(opProblem({ kind: "rank", itemId: "jira:jira/SHOP-2", afterId: "ado:azureDevOps/3" })).toMatch(/same tool/);
    expect(opProblem({ kind: "add-link", relation: link("jira:jira/SHOP-2", "ado:azureDevOps/3") })).toMatch(/can't link/);
    expect(opProblem({ kind: "add-link", relation: { ...link("jira:jira/SHOP-2", "https://dev.azure.com/x/_workitems/edit/3"), type: "link" } })).toBeNull();
    expect(opProblem({ kind: "update", itemId: "jira:jira/SHOP-2", fields: { parentId: "jira:jira/SHOP-1", title: "ok" } })).toBeNull();
  });

  it("keeps them within one connection of a tool too: two connections are two sites (PLAN.md M40)", () => {
    expect(opProblem({ kind: "update", itemId: "jira:jira/SHOP-2", fields: { parentId: "jira:work/SHOP-1" } })).toBe(
      "A parent has to be in the item's own connection of Jira, and SHOP-1 is in another one. Link the two in this app instead.",
    );
    // A new item's connection is the one its target names; one that names none is the validator's to say.
    const create = (connection?: string) => ({ kind: "create" as const, tempId: "new:1", target: { system: "jira" as const, ...(connection ? { connection } : {}), project: "SHOP", type: "Story" }, fields: { title: "child", parentId: "jira:work/SHOP-1" } });
    expect(opProblem(create("jira"))).toMatch(/item's own connection of Jira/);
    expect(opProblem(create("work"))).toBeNull();
    expect(opProblem(create())).toBeNull();
    expect(opProblem({ kind: "rank", itemId: "ado:azureDevOps/2", afterId: "ado:other/3" })).toBe("Cards can only be ordered against cards of the same connection. Each connection of Azure DevOps keeps its own order.");
    expect(opProblem({ kind: "add-link", relation: link("jira:jira/SHOP-2", "jira:work/SHOP-2") })).toBe(
      "Two connections of Jira can't link to each other's items. Link them in this app, or add a web link to the other item.",
    );
    // Kept in this app, it's fine; and GitHub's issues are the same whichever connection reads them.
    expect(opProblem({ kind: "local-link", relation: link("jira:jira/SHOP-2", "jira:work/SHOP-2", "relates", "app") })).toBeNull();
    expect(opProblem({ kind: "update", itemId: "gh:acme/shop#2", fields: { parentId: "gh:acme/web#1" } })).toBeNull();
  });
});

describe("closeStates", () => {
  it("offers done states first, then removed ones, and nothing else", () => {
    expect(
      closeStates([
        { name: "New", category: "todo" },
        { name: "Removed", category: "removed" },
        { name: "Active", category: "in_progress" },
        { name: "Closed", category: "done" },
      ]).map((s) => s.name),
    ).toEqual(["Closed", "Removed"]);
  });
});

describe("conflictRows", () => {
  it("puts what the tool has now next to what the draft sets", () => {
    const item = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;
    expect(
      conflictRows({ kind: "update", itemId: item.id, fields: { title: "Mine", assigneeId: null, priority: 1, points: 5 } }, item),
    ).toEqual([
      { label: "Title", current: item.title, draft: "Mine" },
      { label: "Assignee", current: "Sanne de Vries", draft: "None" },
      { label: "Priority", current: "Medium", draft: "Critical" },
      { label: "Points", current: "None", draft: "5" },
    ]);
  });
});

describe("earliestDate", () => {
  it("picks the token that expires first, skipping empty and unreadable dates", () => {
    expect(earliestDate("2027-03-01", null, "2026-12-04", "soon")).toBe("2026-12-04");
    expect(earliestDate(null, undefined)).toBeNull();
  });
});
