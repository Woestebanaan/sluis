import { describe, expect, it } from "vitest";
import { displayId, displayIdOf, NO_BOARD, nativeColumnsFor, resolveColumn, SOURCE_ORDER, sprintGroup, sprintGroupKeyOf, sprintIsFor, unifiedConfigFor, type NativeBoard } from "./board";
import { OFFERED_SOURCES, sourceSchema, systemOfItemId } from "./schemas";
import { toolFieldKey } from "./tool-fields";

const jira: NativeBoard = {
  id: "jira:jira/42",
  system: "jira",
  name: "Shop",
  columns: [
    { name: "Backlog", category: "todo" },
    { name: "To Do", category: "todo" },
    { name: "In Progress", category: "in_progress" },
    { name: "In Review", category: "in_progress" },
    { name: "Done", category: "done" },
  ],
};
const ado: NativeBoard = { id: "ado:azureDevOps/stories", system: "azure-devops", name: "Stories", columns: [{ name: "New", category: "todo" }, { name: "Closed", category: "done" }] };

describe("an item on no board", () => {
  it("goes to To do, In progress or Done by its status when several boards share them", () => {
    const config = unifiedConfigFor([jira, ado]);
    expect(resolveColumn(config, NO_BOARD, "todo")?.id).toBe("todo");
    expect(resolveColumn(config, NO_BOARD, "in_progress")?.id).toBe("in_progress");
    expect(resolveColumn(config, NO_BOARD, "done")?.id).toBe("done");
    expect(nativeColumnsFor(config, NO_BOARD, "in_progress")).toEqual(["in_progress"]);
  });

  it("goes to the first of one board's own columns for its status", () => {
    const config = unifiedConfigFor([jira]);
    expect(resolveColumn(config, NO_BOARD, "todo")?.id).toBe("Backlog");
    expect(resolveColumn(config, NO_BOARD, "in_progress")?.id).toBe("In Progress");
    expect(nativeColumnsFor(config, NO_BOARD, "Backlog")).toEqual(["todo"]);
    expect(nativeColumnsFor(config, NO_BOARD, "To Do")).toEqual([]);
    expect(nativeColumnsFor(config, NO_BOARD, "In Review")).toEqual([]);
  });

  it("has nowhere to go when no column holds its status", () => {
    const config = unifiedConfigFor([ado]);
    expect(resolveColumn(config, NO_BOARD, "in_progress")).toBeUndefined();
    expect(nativeColumnsFor(config, NO_BOARD, "New")).toEqual(["todo"]);
  });

  it("goes to the three status columns when only items on no board show", () => {
    const config = unifiedConfigFor([]);
    expect(config.columns.map((column) => column.id)).toEqual(["todo", "in_progress", "done"]);
    expect(resolveColumn(config, NO_BOARD, "done")?.id).toBe("done");
  });
});

describe("three tools (PLAN.md M34)", () => {
  it("knows an item's tool by how its id starts, and writes the id as that tool does", () => {
    expect(["jira:jira/SHOP-14", "ado:azureDevOps/1207", "gh:acme/shop#12"].map(systemOfItemId)).toEqual(["jira", "azure-devops", "github"]);
    // Not a tool's: an address, a draft's new item, and a tool's name where its prefix goes.
    expect(["https://example.com/x", "draft-1", "github:acme/shop#12"].map(systemOfItemId)).toEqual([undefined, undefined, undefined]);
    expect(["jira:jira/SHOP-14", "ado:azureDevOps/1207", "gh:acme/shop#12", "https://example.com/x"].map(displayIdOf)).toEqual(["SHOP-14", "#1207", "acme/shop#12", "https://example.com/x"]);
    expect(displayId({ source: { system: "github", project: "acme/1", externalId: "acme/shop#12", url: "", type: "Bug", state: "Todo", revision: "1" } })).toBe("acme/shop#12");
    expect(toolFieldKey("github", "github", "PVTSSF_1")).toBe("gh:PVTSSF_1");
  });

  it("gives every tool a place of its own in the order, Jira's first", () => {
    const places = sourceSchema.options.map((tool) => SOURCE_ORDER[tool]);
    expect(new Set(places).size).toBe(sourceSchema.options.length);
    expect([...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b])).toEqual(["jira", "azure-devops", "github"]);
  });

  it("offers every tool that can be connected, GitHub among them since its reader", () => {
    expect(OFFERED_SOURCES).toEqual(["jira", "azure-devops", "github"]);
  });

  it("keeps an iteration to its own project in Azure DevOps and GitHub, and Jira's sprints to all of Jira", () => {
    const jira = { id: "jira:jira/sprint:5", source: "jira" as const };
    const ado = { id: "ado:azureDevOps/Phoenix\\Sprint 1", source: "azure-devops" as const };
    const github = { id: "gh:acme/1\\Iteration 3", source: "github" as const };
    expect([sprintIsFor(jira, "jira", "SHOP"), sprintIsFor(jira, "jira", "OPS")]).toEqual([true, true]);
    expect([sprintIsFor(ado, "azure-devops", "Phoenix"), sprintIsFor(ado, "azure-devops", "Atlas")]).toEqual([true, false]);
    expect([sprintIsFor(github, "github", "acme/1"), sprintIsFor(github, "github", "acme/2")]).toEqual([true, false]);
    // Never another tool's.
    expect([sprintIsFor(jira, "github", "SHOP"), sprintIsFor(github, "azure-devops", "acme/1"), sprintIsFor(ado, "jira", "Phoenix")]).toEqual([false, false, false]);

    expect([jira, ado, github].map((sprint) => sprintGroup(sprint))).toEqual([
      { key: "jira:jira", label: "Jira" },
      { key: "azure-devops:azureDevOps:Phoenix", label: "Phoenix" },
      { key: "github:acme/1", label: "acme/1" },
    ]);
    // An item's key is its sprints' group's: by the connection it says, or its tool's own where it says none.
    expect(sprintGroupKeyOf({ system: "github", project: "acme/1", connection: "mine" })).toBe(sprintGroup(github).key);
    expect(sprintGroupKeyOf({ system: "azure-devops", project: "Phoenix", connection: "azureDevOps" })).toBe(sprintGroup(ado).key);
    expect(sprintGroupKeyOf({ system: "jira", project: "SHOP" })).toBe(sprintGroup(jira).key);
  });

  it("keeps the sprints of two connections of one tool apart, and says whose each is while the tool has two (PLAN.md M40)", () => {
    const here = { id: "jira:jira/sprint:5", source: "jira" as const };
    const atWork = { id: "jira:work/sprint:5", source: "jira" as const };
    const iteration = { id: "ado:client/Phoenix\\Sprint 1", source: "azure-devops" as const };
    const connections = [
      { name: "jira", tool: "jira" as const, title: "Jira" },
      { name: "work", tool: "jira" as const, title: "Work" },
      { name: "client", tool: "azure-devops" as const, title: "Client" },
    ];
    expect(sprintGroup(here, connections)).toEqual({ key: "jira:jira", label: "Jira" });
    expect(sprintGroup(atWork, connections)).toEqual({ key: "jira:work", label: "Work" });
    // A tool with one connection is called by its project, or its tool, as before.
    expect(sprintGroup(iteration, connections)).toEqual({ key: "azure-devops:client:Phoenix", label: "Phoenix" });
    expect(sprintGroup(iteration, [...connections, { name: "azureDevOps", tool: "azure-devops", title: "Azure DevOps" }]).label).toBe("Phoenix · Client");
    expect(sprintGroup(atWork).label).toBe("Jira");
    // An item is in the group of its own connection's sprints.
    expect(sprintGroupKeyOf({ system: "jira", project: "SHOP", connection: "work" })).toBe("jira:work");
    expect(sprintGroupKeyOf({ system: "azure-devops", project: "Phoenix", connection: "client" })).toBe("azure-devops:client:Phoenix");
  });
});
