import { describe, expect, it } from "vitest";
import { ADO_BOARD, JIRA_BOARD, sampleItems, samplePlacements } from "../sample";
import type { Draft, DraftOp } from "../schemas";
import type { BoardSnapshot } from "../sync";
import { columnForState, ghostPlacements } from "./ghosts";
import { overlayDrafts } from "./overlay";

const boards: BoardSnapshot[] = [
  {
    id: JIRA_BOARD,
    source: "jira",
    name: "SHOP board",
    config: {
      tool: "jira",
      type: "scrum",
      projects: ["SHOP"],
      columns: [
        { name: "To Do", category: "todo", statusIds: ["1"] },
        { name: "Doing", category: "in_progress", statusIds: ["3"] },
        { name: "In Review", category: "in_progress", statusIds: ["4"] },
        { name: "Done", category: "done", statusIds: ["10"] },
      ],
    },
  },
  {
    id: ADO_BOARD,
    source: "azure-devops",
    name: "Phoenix stories",
    config: {
      tool: "azure-devops",
      project: "Phoenix",
      team: "Phoenix Team",
      backlog: "Stories",
      columns: [
        { name: "New", category: "todo", stateMappings: { "User Story": "New", Bug: "New" }, isSplit: false },
        { name: "Dev", category: "in_progress", stateMappings: { "User Story": "Active", Bug: "Active" }, isSplit: false },
        { name: "Closed", category: "done", stateMappings: { "User Story": "Closed", Bug: "Closed" }, isSplit: false },
      ],
      fields: { column: "WEF_1_Kanban.Column" },
    },
  },
];

let counter = 0;
const draft = (op: DraftOp): Draft => ({
  id: `d${++counter}`,
  batchId: "b1",
  author: "me",
  createdAt: new Date(Date.UTC(2026, 1, 1, 0, 0, counter)).toISOString(),
  reason: "",
  op,
  state: "open",
});

const statusOfState = (_target: unknown, state: string) =>
  ({ "To Do": "todo", "In Progress": "in_progress", Doing: "in_progress", "In Review": "in_progress", Done: "done", New: "todo", Active: "in_progress", Closed: "done" })[state] as
    | "todo"
    | "in_progress"
    | "done"
    | undefined;

function ghostsFor(...ops: DraftOp[]) {
  const overlay = overlayDrafts({ items: sampleItems, relations: [], placements: samplePlacements }, ops.map(draft), { statusOfState });
  return ghostPlacements(overlay.items, boards, samplePlacements, overlay.placements);
}

describe("ghostPlacements", () => {
  it("puts a faded card where a move draft takes it", () => {
    const [ghost] = ghostsFor({ kind: "move", itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "Done" });
    expect(ghost).toMatchObject({ itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "Done" });
    expect(ghost?.draftId).toMatch(/^d/);
  });

  it("follows a drafted state to its column: Azure DevOps by mapping, Jira by name, then by category", () => {
    expect(ghostsFor({ kind: "update", itemId: "ado:azureDevOps/1224", fields: { state: "Closed" } }).map((g) => g.column)).toEqual(["Closed"]);
    expect(ghostsFor({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "In Review" } }).map((g) => g.column)).toEqual(["In Review"]);
    expect(ghostsFor({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "In Progress" } }).map((g) => g.column)).toEqual(["Doing"]);
  });

  it("adds no ghost when a draft leaves the card in its column", () => {
    expect(ghostsFor({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Renamed" } })).toEqual([]);
    expect(ghostsFor({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "To Do" } })).toEqual([]);
  });

  it("puts a draft item on the first board that holds its project and type", () => {
    const ghosts = ghostsFor(
      { kind: "create", tempId: "new:1", target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "Stored cards" } },
      { kind: "create", tempId: "new:2", target: { system: "azure-devops", project: "Phoenix", type: "Epic" }, fields: { title: "Not on the board" } },
      { kind: "create", tempId: "new:3", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "In Review already", state: "In Review" } },
    );
    expect(ghosts.map(({ itemId, boardId, column }) => ({ itemId, boardId, column }))).toEqual([
      { itemId: "new:1", boardId: ADO_BOARD, column: "New" },
      { itemId: "new:3", boardId: JIRA_BOARD, column: "In Review" },
    ]);
  });

  describe("with two team boards for one project", () => {
    // Another team's board in Phoenix, after the first in board order.
    const second: BoardSnapshot = { ...boards[1]!, id: "ado:azureDevOps/board:second", name: "Platform stories", config: { ...(boards[1]!.config as Extract<BoardSnapshot["config"], { tool: "azure-devops" }>), team: "Platform" } };
    const both = [...boards, second];
    const onBoth = [...samplePlacements, ...samplePlacements.filter((p) => p.itemId === "ado:azureDevOps/1224").map((p) => ({ ...p, boardId: second.id }))];
    const ghosts = (cardBoards?: Map<string, string>, ...ops: DraftOp[]) => {
      const overlay = overlayDrafts({ items: sampleItems, relations: [], placements: onBoth }, ops.map(draft), { statusOfState });
      return ghostPlacements(overlay.items, both, onBoth, overlay.placements, cardBoards).map(({ itemId, boardId, column }) => ({ itemId, boardId, column }));
    };

    it("shows a draft item once, not on every team's board", () => {
      expect(ghosts(undefined, { kind: "create", tempId: "new:1", target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "Test" } })).toEqual([
        { itemId: "new:1", boardId: ADO_BOARD, column: "New" },
      ]);
    });

    it("shows a drafted state once, on the card's board", () => {
      const close = { kind: "update" as const, itemId: "ado:azureDevOps/1224", fields: { state: "Closed" } };
      expect(ghosts(undefined, close)).toEqual([{ itemId: "ado:azureDevOps/1224", boardId: ADO_BOARD, column: "Closed" }]);
      expect(ghosts(new Map([["ado:azureDevOps/1224", second.id]]), close)).toEqual([{ itemId: "ado:azureDevOps/1224", boardId: second.id, column: "Closed" }]);
    });

    it("shows a move on the board it's for", () => {
      expect(ghosts(undefined, { kind: "move", itemId: "ado:azureDevOps/1224", boardId: second.id, column: "Dev" })).toEqual([{ itemId: "ado:azureDevOps/1224", boardId: second.id, column: "Dev" }]);
    });
  });

  it("leaves items a draft deletes alone", () => {
    expect(ghostsFor({ kind: "update", itemId: "ado:azureDevOps/1224", fields: { state: "Closed" } }, { kind: "delete", itemId: "ado:azureDevOps/1224" })).toEqual([]);
  });
});

describe("columnForState", () => {
  it("has no column for a state of unknown category that no column is named after", () => {
    const item = { source: { ...sampleItems[0]!.source, state: "Parked" } };
    expect(columnForState(boards[0]!, item, undefined)).toBeUndefined();
  });
});

describe("a GitHub Project's board (PLAN.md M34)", () => {
  const board: BoardSnapshot = {
    id: "gh:acme/1",
    source: "github",
    name: "Shop work",
    config: {
      tool: "github",
      project: "acme/1",
      field: { id: "3", name: "Status" },
      columns: [
        { name: "Todo", category: "todo", optionId: "f75ad846" },
        { name: "In review", category: "in_progress", optionId: "47fc9ee4" },
        { name: "Done", category: "done", optionId: "98236657" },
      ],
    },
  };
  const issue = (state: string) => ({ source: { system: "github" as const, project: "acme/1", externalId: "acme/shop#2", url: "", type: "Issue", state, revision: "1" } });

  it("puts a drafted state in the column of the Status option it names, else in the first of its category", () => {
    expect(columnForState(board, issue("In review"), "in_progress")?.name).toBe("In review");
    // A state that isn't an option, such as an item without a Status: by what the state means.
    expect(columnForState(board, issue("No Status"), "todo")?.name).toBe("Todo");
    expect(columnForState(board, issue("No Status"), undefined)).toBeUndefined();
  });
});
