import { describe, expect, it } from "vitest";
import type { DraftOp } from "../schemas";
import { draftItemProblem } from "./draft-item";
import { agentChangingFields, draftEditSchema, editedOp, isTrimmedCopy } from "./edit";

const update: DraftOp = { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Active", assigneeId: "sanne@example.com" } };
const create: DraftOp = {
  kind: "create",
  tempId: "new:dft_1",
  target: { system: "azure-devops", project: "Phoenix", type: "User Story" },
  fields: { title: "Export the report as CSV", sprintId: "ado:azureDevOps/Phoenix\\Sprint 3" },
};

describe("editedOp", () => {
  it("sets and takes out fields in a draft that changes an item", () => {
    expect(editedOp(update, { fields: { priority: 2, assigneeId: null }, remove: ["state"] })).toEqual({ op: { ...update, fields: { assigneeId: null, priority: 2 } } });
  });

  it("keeps a field the edit sets, also when the same edit lists it to take out", () => {
    // As the chat's model wrote it on 2026-12-05, with every field of the tool filled in.
    const edited = editedOp(create, {
      fields: { title: "Export the report as CSV", description: "Acceptance criteria: …", assigneeId: null, parentId: "ado:azureDevOps/101" },
      remove: ["title", "description", "state", "assigneeId", "sprintId", "labels"],
    });
    expect(edited).toEqual({ op: { ...create, fields: { title: "Export the report as CSV", description: "Acceptance criteria: …", parentId: "ado:azureDevOps/101" } } });
    // Cleared and taken out is taken out: the item keeps its assignee.
    expect(editedOp(update, { fields: { assigneeId: null, priority: 2 }, remove: ["assigneeId", "priority"] })).toEqual({ op: { ...update, fields: { state: "Active", priority: 2 } } });
  });

  it("gives a draft item a parent, another type, and leaves out what's cleared", () => {
    expect(editedOp(create, { fields: { parentId: "ado:azureDevOps/2001", sprintId: null }, type: "Task" })).toEqual({
      op: { ...create, target: { ...(create.kind === "create" ? create.target : {}), type: "Task" }, fields: { title: "Export the report as CSV", parentId: "ado:azureDevOps/2001" } },
    });
  });

  it("says what's wrong instead of a draft that would change nothing, or a new item without a title", () => {
    expect(editedOp(update, { remove: ["state", "assigneeId"] })).toEqual({ problem: expect.stringMatching(/^That leaves the draft changing nothing/) });
    expect(editedOp(create, { remove: ["title"] })).toEqual({ problem: expect.stringMatching(/^A new item needs a title/) });
    expect(editedOp({ kind: "delete", itemId: "ado:azureDevOps/1207" }, { fields: { title: "x" } })).toEqual({ problem: expect.stringMatching(/^Only a draft that changes an item's fields/) });
  });

  it("changes an item's type, given on its own or among the fields, and a new item's where the draft makes it", () => {
    expect(editedOp(update, { type: "Bug" })).toEqual({ op: { ...update, fields: { ...(update.kind === "update" ? update.fields : {}), type: "Bug" } } });
    expect(editedOp(update, { fields: { type: "Task", state: "Doing" } })).toEqual({ op: { ...update, fields: { assigneeId: "sanne@example.com", type: "Task", state: "Doing" } } });
    const retyped = editedOp(create, { fields: { type: "Bug" } });
    expect(retyped).toMatchObject({ op: { target: { type: "Bug" } } });
    if ("op" in retyped && retyped.op.kind === "create") expect(retyped.op.fields).not.toHaveProperty("type");
  });

  it("changes only the reason of any other draft", () => {
    const remove: DraftOp = { kind: "delete", itemId: "ado:azureDevOps/1207" };
    expect(editedOp(remove, { reason: "Duplicate of #1211." })).toEqual({ op: remove });
  });
});

describe("draftEditSchema", () => {
  it("needs something to change", () => {
    expect(draftEditSchema.safeParse({}).success).toBe(false);
    expect(draftEditSchema.safeParse({ fields: {} }).success).toBe(false);
    expect(draftEditSchema.safeParse({ remove: ["owner"] }).success).toBe(false);
    expect(draftEditSchema.safeParse({ fields: { parentId: "ado:azureDevOps/1" } }).success).toBe(true);
  });
});

describe("draftItemProblem", () => {
  it("points at the draft that makes a draft item, to change it there", () => {
    expect(draftItemProblem("new:dft_1")).toMatch(/To change its fields, parent or type, edit the draft that makes it, dft_1, instead\.$/);
    expect(draftItemProblem("new:dft_1", "parent")).not.toMatch(/edit the draft/);
    expect(draftItemProblem("new:1")).not.toMatch(/edit the draft/);
  });
});

describe("agentChangingFields", () => {
  const item = {
    id: "ado:azureDevOps/2001",
    kind: "feature" as const,
    title: "Broker access",
    description: `${"Long text. ".repeat(200)}The end.`,
    status: "in_progress" as const,
    assignee: { id: "me@example.com", name: "Me" },
    priority: 2 as const,
    labels: ["Eventing", "Messaging"],
    parentId: "ado:azureDevOps/394650",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    source: { system: "azure-devops" as const, project: "Phoenix", externalId: "2001", url: "https://x", type: "Feature", state: "Active", revision: "3" },
  };

  it("leaves out every field the model filled in with what the item has, and keeps the change", () => {
    const filled = {
      title: "Read access to the report export",
      description: `${item.description.slice(0, 1_500)}…`,
      state: "Active",
      assigneeId: "me@example.com",
      priority: 2 as const,
      sprintId: null,
      labels: ["Messaging", "Eventing"],
      points: null,
      parentId: "ado:azureDevOps/394650",
    };
    expect(agentChangingFields(filled, item)).toEqual({ title: "Read access to the report export" });
  });

  it("keeps a real change of each field, a cleared one included", () => {
    const change = { state: "Closed", assigneeId: null, sprintId: "ado:azureDevOps/Phoenix\\Sprint 3", labels: ["Eventing"], points: 3, parentId: null, description: "Shorter, on purpose." };
    expect(agentChangingFields(change, item)).toEqual(change);
  });

  it("compares a new item's fields with its draft", () => {
    expect(agentChangingFields({ title: "Same", assigneeId: null, parentId: "ado:azureDevOps/1" }, { title: "Same" })).toEqual({ parentId: "ado:azureDevOps/1" });
  });

  it("tells a trimmed copy from a description that only ends with an ellipsis", () => {
    expect(isTrimmedCopy("The start of it…", "The start of it, and much more.")).toBe(true);
    expect(isTrimmedCopy("Wait for it…", "Wait for it…")).toBe(false);
    expect(isTrimmedCopy("Something else…", "The start of it, and much more.")).toBe(false);
  });
});
