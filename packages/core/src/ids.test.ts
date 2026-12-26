/** An id says its connection, and the short form of before is still read (PLAN.md M40, "In the ids"). */
import { describe, expect, it } from "vitest";
import { opWithIdsNow } from "./drafts/apply";
import { connectionOfId, exampleItemId, externalIdOf, idConnectionsOf, idNow, idParts, ITEM_ID_EXAMPLES, toolId, typedItemId } from "./ids";
import { compileQuery, queryWithIdsNow } from "./query";
import type { Query } from "./schemas";

const work = [{ name: "work", tool: "jira" as const }];

describe("an id with its connection", () => {
  it("says the connection where the tool's own ids are one site's, and not for GitHub", () => {
    expect(toolId("jira", "work", "SHOP-14")).toBe("jira:work/SHOP-14");
    expect(toolId("azure-devops", "client-acme", "1207")).toBe("ado:client-acme/1207");
    expect(toolId("github", "github", "acme/shop#12")).toBe("gh:acme/shop#12");
    expect(ITEM_ID_EXAMPLES).toBe("jira:jira/SHOP-14, ado:azureDevOps/1207, gh:acme/shop#12");
    expect(exampleItemId("jira")).toBe("jira:jira/SHOP-14");
  });

  it("reads an id's tool, connection and the tool's own id", () => {
    expect(idParts("jira:work/SHOP-14")).toEqual({ tool: "jira", connection: "work", own: "SHOP-14" });
    expect(idParts("ado:azureDevOps/Phoenix\\Sprint 12")).toEqual({ tool: "azure-devops", connection: "azureDevOps", own: "Phoenix\\Sprint 12" });
    expect(idParts("gh:acme/shop#12")).toEqual({ tool: "github", connection: undefined, own: "acme/shop#12" });
    expect(idParts("new:dft_1")).toBeUndefined();
    expect(idParts("https://example.com/a")).toBeUndefined();
    expect(connectionOfId("jira:work/SHOP-14")).toBe("work");
    expect(connectionOfId("gh:acme/shop#12")).toBeUndefined();
    expect(externalIdOf("jira:work/SHOP-14")).toBe("SHOP-14");
    expect(externalIdOf("ado:azureDevOps/1207")).toBe("1207");
    expect(externalIdOf("gh:acme/shop#12")).toBe("acme/shop#12");
    expect(externalIdOf("new:dft_1")).toBe("dft_1");
  });

  it("takes the short form of before as it was: no connection, whatever follows a slash", () => {
    expect(idParts("jira:SHOP-14")).toEqual({ tool: "jira", connection: undefined, own: "SHOP-14" });
    // A comment's and a file's id hold their item's, and a Jira key starts with a capital, an Azure DevOps number with a digit.
    expect(idParts("jira:SHOP-14/10001")).toEqual({ tool: "jira", connection: undefined, own: "SHOP-14/10001" });
    expect(idParts("ado:1207/3")).toEqual({ tool: "azure-devops", connection: undefined, own: "1207/3" });
    expect(externalIdOf("jira:SHOP-14")).toBe("SHOP-14");
  });
});

describe("the short form, read for good", () => {
  it("is the connection under the tool's own name, which is what it was when it was written", () => {
    expect(idNow("jira:SHOP-14")).toBe("jira:jira/SHOP-14");
    expect(idNow("ado:1207")).toBe("ado:azureDevOps/1207");
    expect(idNow("ado:Phoenix\\Sprint 12")).toBe("ado:azureDevOps/Phoenix\\Sprint 12");
    expect(idNow("jira:SHOP-14/10001")).toBe("jira:jira/SHOP-14/10001");
    expect(idNow("jira:customfield_10016")).toBe("jira:jira/customfield_10016");
  });

  it("leaves what is whole already, and what is no tool's id", () => {
    for (const id of ["jira:work/SHOP-14", "ado:azureDevOps/1207", "gh:acme/shop#12", "new:dft_1", "group:jira:bug", "https://example.com/a", "current", "unassigned", ""]) {
      expect(idNow(id), id).toBe(id);
    }
  });

  it("writes a typed id with the connection its tool is read from", () => {
    expect(typedItemId("SHOP-14")).toBe("jira:jira/SHOP-14");
    expect(typedItemId("shop-14", work)).toBe("jira:work/SHOP-14");
    expect(typedItemId("#1207", work)).toBe("ado:azureDevOps/1207");
    expect(idNow("jira:SHOP-14", work)).toBe("jira:work/SHOP-14");
    expect(typedItemId("acme/shop#12", work)).toBe("gh:acme/shop#12");
  });

  it("lists the connections of what's read, each once and in order", () => {
    expect(
      idConnectionsOf([
        { source: "jira", connection: "work" },
        { source: "jira", connection: "work" },
        { source: "azure-devops", connection: "azureDevOps" },
      ]),
    ).toEqual([
      { name: "work", tool: "jira" },
      { name: "azureDevOps", tool: "azure-devops" },
    ]);
  });

  it("finds its items from a query written before", () => {
    const query: Query = {
      sprintIds: ["jira:37", "current"],
      parentId: "ado:1207",
      around: { id: "jira:SHOP-14", depth: 1 },
      also: { ids: ["jira:SHOP-1", "new:dft_1"], childrenOf: ["group:jira:bug", "ado:1300"] },
      where: { and: [{ field: "parent" as const, in: ["jira:SHOP-10"] }, { not: { field: "id" as const, in: ["gh:acme/shop#12", "ado:1207"] } }, { field: "tag" as const, in: ["jira:not-an-id"] }] },
    };
    expect(queryWithIdsNow(query)).toEqual({
      sprintIds: ["jira:jira/37", "current"],
      parentId: "ado:azureDevOps/1207",
      around: { id: "jira:jira/SHOP-14", depth: 1 },
      also: { ids: ["jira:jira/SHOP-1", "new:dft_1"], childrenOf: ["group:jira:bug", "ado:azureDevOps/1300"] },
      where: { and: [{ field: "parent", in: ["jira:jira/SHOP-10"] }, { not: { field: "id", in: ["gh:acme/shop#12", "ado:azureDevOps/1207"] } }, { field: "tag", in: ["jira:not-an-id"] }] },
    });
    expect(compileQuery({ parentId: "jira:SHOP-10" }).parentId).toBe("jira:jira/SHOP-10");
    expect(compileQuery({ parentId: "jira:work/SHOP-10" }).parentId).toBe("jira:work/SHOP-10");
  });

  it("means the same items in a draft written before", () => {
    expect(opWithIdsNow({ kind: "update", itemId: "jira:SHOP-14", fields: { parentId: "jira:SHOP-10", sprintId: "jira:37", title: "jira:SHOP-1 stays in a title" } })).toEqual({
      kind: "update",
      itemId: "jira:jira/SHOP-14",
      fields: { parentId: "jira:jira/SHOP-10", sprintId: "jira:jira/37", title: "jira:SHOP-1 stays in a title" },
    });
    expect(opWithIdsNow({ kind: "update", itemId: "ado:1207", fields: { parentId: null, sprintId: null } })).toEqual({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { parentId: null, sprintId: null } });
    expect(opWithIdsNow({ kind: "move", itemId: "jira:SHOP-14", boardId: "jira:42", column: "Done" })).toMatchObject({ itemId: "jira:jira/SHOP-14", boardId: "jira:jira/42" });
    expect(opWithIdsNow({ kind: "rank", itemId: "ado:1207", beforeId: "ado:1208" })).toEqual({ kind: "rank", itemId: "ado:azureDevOps/1207", beforeId: "ado:azureDevOps/1208" });
    expect(
      opWithIdsNow({ kind: "local-link", relation: { from: "jira:SHOP-14", to: "https://example.com/jira:SHOP-1", type: "link", source: { system: "app", rawType: "link" } } }).relation,
    ).toMatchObject({ from: "jira:jira/SHOP-14", to: "https://example.com/jira:SHOP-1" });
    expect(opWithIdsNow({ kind: "duplicate-decision", pairId: "ado:1207~jira:SHOP-14", decision: "same" })).toMatchObject({ pairId: "ado:azureDevOps/1207~jira:jira/SHOP-14" });
    expect(opWithIdsNow({ kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "New", parentId: "new:dft_1" } }).fields.parentId).toBe("new:dft_1");
  });
});
