import type { BoardSnapshot } from "@planner/core";
import { describe, expect, it } from "vitest";
import { placementPlan } from "./placements";

const jiraBoard: BoardSnapshot = {
  id: "jira:jira/42",
  source: "jira",
  name: "SHOP board",
  config: {
    tool: "jira",
    type: "scrum",
    projects: ["SHOP"],
    columns: [
      { name: "To Do", category: "todo", statusIds: ["1", "99"] },
      { name: "Done", category: "done", statusIds: ["5"] },
    ],
  },
};

const adoBoard: BoardSnapshot = {
  id: "ado:azureDevOps/phoenix-team-stories",
  source: "azure-devops",
  name: "Team: Stories",
  config: {
    tool: "azure-devops",
    project: "Phoenix",
    team: "Team",
    backlog: "Stories",
    columns: [
      { name: "Dev", category: "in_progress", stateMappings: {}, isSplit: true },
      { name: "Done", category: "done", stateMappings: {}, isSplit: false },
    ],
    fields: { column: "WEF_A.Column", done: "WEF_A.Column.Done" },
  },
};

describe("Jira placements", () => {
  const plan = placementPlan(jiraBoard);

  it("reads the status id, from the projects on the board", () => {
    expect(plan.paths).toEqual({ status: ["fields", "status", "id"] });
    expect(plan.projects).toEqual(["SHOP"]);
  });

  it("finds the column from the status, including several statuses in one column", () => {
    expect(plan.toPlacement("jira:jira/SHOP-1", { status: "1" })).toEqual({ itemId: "jira:jira/SHOP-1", boardId: "jira:jira/42", column: "To Do" });
    expect(plan.toPlacement("jira:jira/SHOP-2", { status: "99" })?.column).toBe("To Do");
  });

  it("leaves a status with no column off the board", () => {
    expect(plan.toPlacement("jira:jira/SHOP-3", { status: "3" })).toBeNull();
    expect(plan.toPlacement("jira:jira/SHOP-4", { status: null })).toBeNull();
  });
});

describe("Azure DevOps placements", () => {
  const plan = placementPlan(adoBoard);

  it("reads the board's own fields", () => {
    expect(plan.paths).toEqual({ column: ["fields", "WEF_A.Column"] });
    expect(plan.projects).toEqual(["Phoenix"]);
  });

  it("uses the column from the item, and no swimlane or half of a split column", () => {
    expect(plan.toPlacement("ado:azureDevOps/1", { column: "Dev" })).toEqual({ itemId: "ado:azureDevOps/1", boardId: "ado:azureDevOps/phoenix-team-stories", column: "Dev" });
  });

  it("leaves an item that has never been on this board off it", () => {
    expect(plan.toPlacement("ado:azureDevOps/1", { column: null })).toBeNull();
  });

  it("leaves an item of a type the board doesn't show off it, though its column field has a value", () => {
    // A Stories board maps states for User Story and Bug; a task turned from a story keeps its column.
    const stories: BoardSnapshot = {
      ...adoBoard,
      config: {
        ...adoBoard.config,
        columns: adoBoard.config.tool === "azure-devops" ? adoBoard.config.columns.map((column) => ({ ...column, stateMappings: { "User Story": "Active", Bug: "Active" } })) : [],
      } as BoardSnapshot["config"],
    };
    const typed = placementPlan(stories);
    expect(typed.paths).toMatchObject({ type: ["fields", "System.WorkItemType"] });
    expect(typed.toPlacement("ado:azureDevOps/1", { column: "Dev", type: "User Story" })).toMatchObject({ column: "Dev" });
    expect(typed.toPlacement("ado:azureDevOps/2", { column: "Dev", type: "Bug" })).toMatchObject({ column: "Dev" });
    expect(typed.toPlacement("ado:azureDevOps/3", { column: "Dev", type: "Task" })).toBeNull();
    expect(typed.toPlacement("ado:azureDevOps/4", { column: "Dev", type: null })).toBeNull();
  });
});
