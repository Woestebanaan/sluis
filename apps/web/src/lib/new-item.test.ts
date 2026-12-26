import type { Meta, WorkItem } from "@planner/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { childChoice, fieldsForTarget, newItemSubject, readLastChoice, rememberChoice, startingChoice, targetWith, typeFor } from "./new-item";

const type = (name: string, kind: "epic" | "feature" | "story" | "task" | "bug") => ({ name, kind, states: [] });
const meta = {
  projects: [
    { source: "jira", key: "SHOP", types: [type("Epic", "epic"), type("Bug", "bug"), type("Story", "story"), type("Task", "task")], lastPollAt: null, lastFullAt: null, lastError: null },
    { source: "jira", key: "OPS", types: [type("Epic", "epic"), type("Task", "task")], lastPollAt: null, lastFullAt: null, lastError: null },
    { source: "azure-devops", key: "Phoenix", types: [type("Epic", "epic"), type("Feature", "feature"), type("User Story", "story")], lastPollAt: null, lastFullAt: null, lastError: null },
  ],
} as unknown as Meta;

describe("what the New item dialog starts with", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });

  it("is the last tool, project and type used", () => {
    rememberChoice({ system: "azure-devops", project: "Phoenix", type: "Feature" });
    expect(startingChoice(meta, readLastChoice())).toEqual({ system: "azure-devops", project: "Phoenix", type: "Feature" });
  });

  it("starts with the first tool and project, and the most everyday type, the first time", () => {
    expect(readLastChoice()).toBeUndefined();
    expect(startingChoice(meta, undefined)).toEqual({ system: "jira", project: "SHOP", type: "Story" });
  });

  it("falls back where the last choice doesn't exist any more, as Jira does", () => {
    // A project that's gone: the tool's first, with the remembered type if it has it.
    expect(startingChoice(meta, { system: "jira", project: "GONE", type: "Bug" })).toEqual({ system: "jira", project: "SHOP", type: "Bug" });
    // A type the project doesn't have: the project's own default.
    expect(startingChoice(meta, { system: "jira", project: "OPS", type: "Story" })).toEqual({ system: "jira", project: "OPS", type: "Task" });
    expect(typeFor(meta, "jira", "OPS", "Epic")).toBe("Epic");
  });

  it("ignores something stored that isn't a choice, and has nothing to offer without projects", () => {
    localStorage.setItem("planner.newItem.last", "{not json");
    expect(readLastChoice()).toBeUndefined();
    expect(startingChoice(undefined, { system: "jira", project: "SHOP", type: "Story" })).toEqual({ system: "", project: "", type: "" });
  });
});

describe("a new item under a graph card", () => {
  const under = (system: "jira" | "azure-devops", project: string, kind: "epic" | "feature" | "story" | "task" | "bug") => ({ kind, source: { system, project, type: kind } }) as unknown as WorkItem;

  it("goes in the card's tool and project, as the most everyday type that can sit under it", () => {
    expect(childChoice(meta, under("azure-devops", "Phoenix", "epic"))).toEqual({ system: "azure-devops", project: "Phoenix", type: "Feature" });
    expect(childChoice(meta, under("azure-devops", "Phoenix", "feature"))).toEqual({ system: "azure-devops", project: "Phoenix", type: "User Story" });
    // Jira without Features: a story goes under an epic before a bug does.
    expect(childChoice(meta, under("jira", "SHOP", "epic"))).toEqual({ system: "jira", project: "SHOP", type: "Story" });
  });

  it("goes under any GitHub issue, whatever its type: they have no levels", () => {
    const github = { projects: [{ source: "github", key: "acme/1", types: [type("Bug", "bug"), type("Feature", "feature"), type("Issue", "task")], lastPollAt: null, lastFullAt: null, lastError: null }] } as unknown as Meta;
    for (const kind of ["task", "bug", "feature"] as const) {
      const issue = { kind, source: { system: "github", project: "acme/1", type: "Issue" } } as unknown as WorkItem;
      expect(childChoice(github, issue)).toEqual({ system: "github", project: "acme/1", type: "Issue" });
      expect(childChoice(github, issue, { system: "github", project: "acme/1", type: "Feature" })?.type).toBe("Feature");
    }
  });

  it("keeps the type used last when it can sit under the card", () => {
    expect(childChoice(meta, under("jira", "SHOP", "epic"), { system: "jira", project: "OPS", type: "Bug" })).toEqual({ system: "jira", project: "SHOP", type: "Bug" });
    // An epic can't go under an epic.
    expect(childChoice(meta, under("jira", "SHOP", "epic"), { system: "jira", project: "SHOP", type: "Epic" })?.type).toBe("Story");
  });

  it("has nothing for a card nothing can go under, or a project whose types the sync hasn't found", () => {
    expect(childChoice(meta, under("jira", "OPS", "task"))).toBeUndefined();
    // OPS has no story or bug type to put under its epics, and its tasks go under stories.
    expect(childChoice(meta, under("jira", "OPS", "epic"))).toBeUndefined();
    expect(childChoice(meta, under("jira", "GONE", "epic"))).toBeUndefined();
  });

  it("tells the hierarchy rules what kind the new item is", () => {
    expect(newItemSubject(meta, { system: "azure-devops", project: "Phoenix", type: "User Story" })).toEqual({ kind: "story", source: { system: "azure-devops", project: "Phoenix", type: "User Story" } });
    expect(newItemSubject(meta, { system: "jira", project: "SHOP", type: "Feature" })).toBeUndefined();
    expect(newItemSubject(meta, { system: "", project: "", type: "" })).toBeUndefined();
  });
});

describe("a draft item moving to another tool, project or type", () => {
  const states = (...names: string[]) => names.map((name) => ({ name, category: "todo" }));
  const moving = {
    ...meta,
    projects: [
      { ...meta.projects[0]!, types: [{ name: "Story", kind: "story", states: states("To Do", "In Progress") }, { name: "Bug", kind: "bug", states: states("Open") }, { name: "Epic", kind: "epic", states: [] }] },
      meta.projects[1]!,
      { ...meta.projects[2]!, types: [{ name: "Feature", kind: "feature", states: states("New") }, { name: "User Story", kind: "story", states: states("New", "Active") }] },
    ],
    people: [
      { id: "sanne@example.com", name: "Sanne", tools: ["jira"] },
      { id: "both@example.com", name: "Both", tools: ["jira", "azure-devops"] },
    ],
  } as unknown as Meta;
  const story = { system: "jira", project: "SHOP", type: "Story" } as const;

  it("takes the others along: a tool's first project, and the same type where there is one", () => {
    expect(targetWith(moving, story, { system: "azure-devops" })).toEqual({ system: "azure-devops", project: "Phoenix", type: "User Story" });
    expect(targetWith(moving, story, { project: "OPS" })).toEqual({ system: "jira", project: "OPS", type: "Task" });
    expect(targetWith(moving, story, { type: "Bug" })).toEqual({ ...story, type: "Bug" });
  });

  it("keeps the fields that still mean something there", () => {
    const fields = { title: "Stored cards", description: "Pay faster.", state: "In Progress", assigneeId: "sanne@example.com", sprintId: "jira:jira/7", priority: 2 as const, parentId: "jira:jira/SHOP-1" };
    // Another type in the same project: the state goes when it doesn't have it, the parent when it can't sit under it.
    expect(fieldsForTarget(moving, fields, story, { ...story, type: "Bug" }, "epic")).toEqual({ title: "Stored cards", description: "Pay faster.", assigneeId: "sanne@example.com", sprintId: "jira:jira/7", priority: 2, parentId: "jira:jira/SHOP-1" });
    expect(fieldsForTarget(moving, fields, story, { ...story, type: "Epic" }, "epic")).not.toHaveProperty("parentId");
    // Another tool: its people only, no iteration or parent from the old one.
    const moved = fieldsForTarget(moving, { ...fields, assigneeId: "both@example.com" }, story, { system: "azure-devops", project: "Phoenix", type: "User Story" }, "epic");
    expect(moved).toEqual({ title: "Stored cards", description: "Pay faster.", assigneeId: "both@example.com", priority: 2 });
    expect(fieldsForTarget(moving, fields, story, { system: "azure-devops", project: "Phoenix", type: "User Story" })).not.toHaveProperty("assigneeId");
  });
});
