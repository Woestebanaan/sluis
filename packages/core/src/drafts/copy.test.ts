import { describe, expect, it } from "vitest";
import { sampleItems } from "../sample";
import type { Draft, DraftOp, Relation, WorkItem } from "../schemas";
import { draftLine, type CopyContext } from "./copy";

let counter = 0;
function draft(op: DraftOp, reason = "", extra: Partial<Draft> = {}): Draft {
  counter += 1;
  return {
    id: `d${String(counter).padStart(4, "0")}`,
    batchId: "b1",
    author: "agent",
    createdAt: new Date(Date.UTC(2026, 1, 1, 0, 0, counter)).toISOString(),
    reason,
    op,
    state: "open",
    ...extra,
  };
}

const context: CopyContext = {
  items: new Map<string, WorkItem>(sampleItems.map((item) => [item.id, item])),
  people: new Map([["daan@example.com", { id: "daan@example.com", name: "Daan Bakker" }]]),
  sprints: new Map([["s1", { id: "s1", name: "Sprint 12" }]]),
};

const crossToolLink: Relation = {
  from: "ado:azureDevOps/1231",
  to: "jira:jira/SHOP-14",
  type: "link",
  comment: "same work",
  source: { system: "azure-devops", rawType: "Hyperlink" },
};

const line = (op: DraftOp) => draftLine(draft(op), context);

describe("draftLine", () => {
  it("names the item, then what changes, in each tool's words", () => {
    expect(line({ kind: "update", itemId: "jira:jira/SHOP-21", fields: { state: "Done" } })).toBe("SHOP-21 Add iDEAL to the payment method list: set status to Done.");
    expect(line({ kind: "update", itemId: "ado:azureDevOps/1231", fields: { state: "Active" } })).toContain("set state to Active.");
    expect(line({ kind: "add-link", relation: crossToolLink })).toBe("#1231 Show expected delivery date in the cart: add a hyperlink to Jira SHOP-14 (same work).");
  });

  it("calls the end date what the tool does", () => {
    expect(line({ kind: "update", itemId: "jira:jira/SHOP-21", fields: { endDate: "2026-02-13" } })).toContain("set the due date to 13 Feb 2026.");
    expect(line({ kind: "update", itemId: "ado:azureDevOps/1231", fields: { endDate: "2026-02-13" } })).toContain("set the target date to 13 Feb 2026.");
    expect(line({ kind: "update", itemId: "ado:azureDevOps/1231", fields: { endDate: null } })).toContain("clear the target date.");
  });

  it.each<[string, Extract<DraftOp, { kind: "update" }>["fields"], string]>([
    ["title", { title: "New" }, "change the title to New"],
    ["description", { description: "Long text" }, "rewrite the description"],
    ["assignee", { assigneeId: "daan@example.com" }, "assign to Daan Bakker"],
    ["unknown assignee", { assigneeId: "x@example.com" }, "assign to x@example.com"],
    ["no assignee", { assigneeId: null }, "unassign it"],
    ["priority", { priority: 2 }, "set priority to High"],
    ["sprint", { sprintId: "s1" }, "move to sprint Sprint 12"],
    ["no sprint", { sprintId: null }, "remove it from its sprint"],
    ["labels", { labels: ["a", "b"] }, "set labels to a, b"],
    ["no labels", { labels: [] }, "clear the labels"],
    ["points", { points: 5 }, "set story points to 5"],
    ["zero points", { points: 0 }, "set story points to 0"],
    ["no points", { points: null }, "clear the story points"],
    ["parent", { parentId: "ado:azureDevOps/101" }, "change the parent to #101"],
    ["no parent", { parentId: null }, "remove the parent"],
    ["start date", { startDate: "2026-02-09" }, "set the start date to 9 Feb 2026"],
    ["no start date", { startDate: null }, "clear the start date"],
  ])("describes a change to %s", (_name, fields, words) => {
    expect(line({ kind: "update", itemId: "jira:jira/SHOP-14", fields })).toContain(`: ${words}.`);
  });

  it("lists several changes in one line", () => {
    expect(line({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "New", priority: 1, points: 2 } })).toContain(
      ": change the title to New, set priority to Critical and set story points to 2.",
    );
  });

  it("describes moves and ranks", () => {
    expect(line({ kind: "move", itemId: "jira:jira/SHOP-14", boardId: "b", column: "Done" })).toContain(": move to column Done.");
    expect(line({ kind: "rank", itemId: "jira:jira/SHOP-14", beforeId: "jira:jira/SHOP-23" })).toContain(": rank it before SHOP-23.");
    expect(line({ kind: "rank", itemId: "jira:jira/SHOP-14", afterId: "jira:jira/SHOP-23" })).toContain(": rank it after SHOP-23.");
  });

  it("describes links", () => {
    const blocks: Relation = { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks" } };
    expect(line({ kind: "add-link", relation: blocks })).toContain(': add a "blocks" link to Jira SHOP-23.');
    expect(line({ kind: "remove-link", relation: blocks })).toContain(': remove the "blocks" link to Jira SHOP-23.');
    expect(line({ kind: "add-link", relation: { ...blocks, type: "link", to: "ado:azureDevOps/1231" } })).toContain(": add a remote link to Azure DevOps #1231.");
    expect(line({ kind: "add-link", relation: { ...crossToolLink, to: "https://example.com/x", comment: undefined } })).toContain("add a hyperlink to https://example.com/x.");
  });

  it("describes a new item, in the right tool's words", () => {
    expect(line({ kind: "create", tempId: "draft:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Show stored cards at checkout", parentId: "jira:jira/SHOP-26" } })).toBe(
      'New issue in SHOP (Story): "Show stored cards at checkout", parent SHOP-26.',
    );
    expect(line({ kind: "create", tempId: "t", target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "New one", parentId: "ado:azureDevOps/101", priority: 2 } })).toBe(
      'New work item in Phoenix (User Story): "New one", parent #101; set priority to High.',
    );
  });

  it("describes what stays in this app", () => {
    const local: Relation = { from: "ado:azureDevOps/1231", to: "jira:jira/SHOP-14", type: "duplicates", comment: "Built once", source: { system: "app", rawType: "duplicates" } };
    expect(line({ kind: "duplicate-decision", pairId: "ado:azureDevOps/1231~jira:jira/SHOP-14", decision: "same" })).toBe("Mark #1231 and SHOP-14 as the same work.");
    expect(line({ kind: "duplicate-decision", pairId: "ado:azureDevOps/1230~jira:jira/SHOP-21", decision: "different" })).toBe("Mark #1230 and SHOP-21 as not the same work.");
    expect(line({ kind: "local-link", relation: local })).toBe("Link #1231 duplicates SHOP-14 (Built once).");
  });

  it("still works for an item it has no details for", () => {
    expect(line({ kind: "delete", itemId: "jira:jira/GONE-1" })).toBe("GONE-1: delete it.");
    expect(line({ kind: "delete", itemId: "ado:azureDevOps/9" })).toBe("#9: delete it.");
  });
});
