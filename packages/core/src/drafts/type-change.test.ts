import { describe, expect, it } from "vitest";
import { sampleItems } from "../sample";
import type { WorkItem } from "../schemas";
import type { WorkflowState } from "../sync";
import { checkDrafts, type DraftFacts } from "./validate";
import { stateForNewType, typeChangeProblem } from "./type-change";

const states = (...list: [string, WorkflowState["category"]][]): WorkflowState[] => list.map(([name, category]) => ({ name, category }));

const story = states(["New", "todo"], ["Active", "in_progress"], ["Resolved", "in_progress"], ["Closed", "done"]);
const task = states(["To Do", "todo"], ["Doing", "in_progress"], ["Done", "done"]);
const bug = states(["New", "todo"], ["Active", "in_progress"], ["Closed", "done"]);
const adoTypes = [
  { name: "User Story", states: story },
  { name: "Task", states: task },
  { name: "Bug", states: bug },
];
const jiraTypes = [
  { name: "Story", states: states(["To Do", "todo"], ["In Progress", "in_progress"], ["In Review", "in_progress"], ["Done", "done"]) },
  { name: "Bug", states: states(["To Do", "todo"], ["In Progress", "in_progress"], ["Done", "done"]) },
];

const adoStory = sampleItems.find((item) => item.id === "ado:azureDevOps/1207")!; // User Story, Active
const jiraStory = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!; // Story, To Do
const inReview: WorkItem = { ...jiraStory, status: "in_progress", source: { ...jiraStory.source, state: "In Review" } };

describe("stateForNewType", () => {
  it("keeps the state when the new type has it", () => {
    expect(stateForNewType(bug, { state: "Active", status: "in_progress" })).toBe("Active");
    expect(stateForNewType(bug, { state: "active", status: "in_progress" })).toBe("Active");
  });

  it("keeps work in the same category, or starts it at the first state", () => {
    expect(stateForNewType(task, { state: "Active", status: "in_progress" })).toBe("Doing");
    expect(stateForNewType(task, { state: "Closed", status: "done" })).toBe("Done");
    expect(stateForNewType(states(["Proposed", "todo"]), { state: "Closed", status: "done" })).toBe("Proposed");
  });

  it("has nothing to say when the new type's states aren't known", () => {
    expect(stateForNewType([], { state: "Active", status: "in_progress" })).toBeUndefined();
  });
});

describe("typeChangeProblem", () => {
  it("lets a type change through with a state of the new type, or the item's own when the new type has it", () => {
    expect(typeChangeProblem(adoStory, "Bug", undefined, { types: adoTypes })).toBeNull();
    expect(typeChangeProblem(adoStory, "Task", "Doing", { types: adoTypes })).toBeNull();
    expect(typeChangeProblem(jiraStory, "Bug", undefined, { types: jiraTypes })).toBeNull();
  });

  it("asks for a state of the new type when the item's isn't one", () => {
    expect(typeChangeProblem(adoStory, "Task", undefined, { types: adoTypes })).toBe(
      "Active isn't a state of Task in Phoenix, so changing the type needs a state of Task too. Use one of: To Do, Doing, Done.",
    );
  });

  it("names the types when the new one isn't in the project", () => {
    expect(typeChangeProblem(adoStory, "Epic", "New", { types: adoTypes })).toBe('"Epic" isn\'t a type in Phoenix. Use one of: User Story, Task, Bug.');
  });

  it("says Jira needs the issue's status in the new type's workflow, even with a status drafted", () => {
    expect(typeChangeProblem(inReview, "Bug", "In Progress", { types: jiraTypes })).toBe(
      "Jira changes an issue's type only when the new type's workflow has the issue's status, and Bug's has no In Review. Apply a status that Bug has too first (To Do, In Progress, Done), then change the type; or change it in Jira with Move.",
    );
  });

  it("checks nothing when the type stays or the project's types aren't known", () => {
    expect(typeChangeProblem(adoStory, "User Story", undefined, { types: adoTypes })).toBeNull();
    expect(typeChangeProblem(adoStory, "Anything", undefined, { types: [] })).toBeNull();
  });
});

describe("checkDrafts with a type change", () => {
  const facts: DraftFacts = {
    items: new Map([adoStory, jiraStory, inReview].map((item) => [item.id, item])),
    relations: [],
    projects: [
      { source: "azure-devops", connection: "azureDevOps", key: adoStory.source.project, types: adoTypes },
      { source: "jira", connection: "jira", key: jiraStory.source.project, types: jiraTypes },
    ],
    boards: [],
    placements: [],
    people: new Map(),
    sprints: new Map(),
  };
  const problems = (fields: object, itemId = adoStory.id) => checkDrafts([{ kind: "update", itemId, fields }], facts).map((p) => p.message);

  it("checks the state against the new type's states", () => {
    expect(problems({ type: "Task", state: "Doing" })).toEqual([]);
    expect(problems({ type: "Task", state: "Active" })).toEqual(['"Active" isn\'t a state of Task in Phoenix. Use one of: To Do, Doing, Done.']);
  });

  it("says once that a type isn't one, without a state problem beside it", () => {
    expect(problems({ type: "Epic", state: "Doing" })).toEqual(['"Epic" isn\'t a type in Phoenix. Use one of: User Story, Task, Bug.']);
  });

  it("asks for a state when the new type doesn't have the item's", () => {
    expect(problems({ type: "Task" })).toHaveLength(1);
  });
});
