import { describe, expect, it } from "vitest";
import { NO_BOARD, nativeColumnsFor, resolveColumn, unifiedConfigFor, type NativeBoard } from "./board";

const jira: NativeBoard = {
  id: "jira:42",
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
const ado: NativeBoard = { id: "ado:stories", system: "azure-devops", name: "Stories", columns: [{ name: "New", category: "todo" }, { name: "Closed", category: "done" }] };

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
