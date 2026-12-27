import type { Meta } from "@planner/core";
import { describe, expect, it } from "vitest";
import { sprintOptions } from "./sprints";

const sprint = (over: Partial<Meta["sprints"][number]> & { id: string; name: string }): Meta["sprints"][number] => ({
  source: over.id.startsWith("ado:") ? "azure-devops" : "jira",
  start: null,
  end: null,
  state: "active",
  ...over,
});

describe("sprintOptions", () => {
  it("puts both tools' sprints in one order: active, future, closed", () => {
    const options = sprintOptions([
      sprint({ id: "ado:azureDevOps/P\\Old", name: "Old", state: "closed" }),
      sprint({ id: "jira:jira/2", name: "Next", state: "future" }),
      sprint({ id: "jira:jira/1", name: "Now" }),
      sprint({ id: "ado:azureDevOps/P\\Odd", name: "Odd", state: null }),
    ]);
    expect(options.map((o) => [o.group, o.label])).toEqual([
      ["Active", "Now"],
      ["Future", "Next"],
      ["Closed", "Old"],
      ["Unknown", "Odd"],
    ]);
  });

  it("orders upcoming sprints by start, and finished ones newest first", () => {
    const options = sprintOptions([
      sprint({ id: "jira:jira/1", name: "B", state: "future", start: "2026-03-01" }),
      sprint({ id: "jira:jira/2", name: "A", state: "future", start: "2026-02-01" }),
      sprint({ id: "jira:jira/3", name: "Y", state: "closed", end: "2026-01-01" }),
      sprint({ id: "jira:jira/4", name: "Z", state: "closed", end: "2026-01-15" }),
    ]);
    expect(options.map((o) => o.label)).toEqual(["A", "B", "Z", "Y"]);
  });

  it("says where a sprint is from when two share a name", () => {
    const options = sprintOptions([
      sprint({ id: "ado:azureDevOps/sluis\\Sprint 2", name: "Sprint 2" }),
      sprint({ id: "ado:azureDevOps/sluis-agile\\Sprint 2", name: "Sprint 2" }),
      sprint({ id: "jira:jira/7", name: "Sprint 2" }),
      sprint({ id: "jira:jira/8", name: "Only one" }),
    ]);
    expect(options.map((o) => o.label).sort()).toEqual(["Only one", "Sprint 2 (Jira)", "Sprint 2 (sluis)", "Sprint 2 (sluis-agile)"]);
  });

  it("says which connection a sprint is of when two of a tool each have one of that name (PLAN.md M40)", () => {
    const connections = [
      { name: "jira", tool: "jira" as const, title: "Jira", writable: true, tokenExpiry: null },
      { name: "work", tool: "jira" as const, title: "Work", writable: true, tokenExpiry: null },
    ];
    const sprints = [sprint({ id: "jira:jira/7", name: "Sprint 2" }), sprint({ id: "jira:work/7", name: "Sprint 2" }), sprint({ id: "jira:work/8", name: "Only one" })];
    expect(sprintOptions(sprints, connections).map((o) => o.label).sort()).toEqual(["Only one", "Sprint 2 (Jira)", "Sprint 2 (Work)"]);
  });
});
