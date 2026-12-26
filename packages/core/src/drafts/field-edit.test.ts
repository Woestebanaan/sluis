import { describe, expect, it } from "vitest";
import { sampleItems } from "../sample";
import type { Draft, EditableFields, WorkItem } from "../schemas";
import { draftedFields, fieldEditRequestSchema, planFieldEdit, sameFieldValue, toolValue } from "./field-edit";

const base = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;
const item: WorkItem = {
  ...base,
  title: "Show the delivery date",
  source: { ...base.source, state: "To Do" },
  assignee: { id: "jira:jira/ann", name: "Ann" },
  labels: ["checkout"],
  estimate: { points: 3 },
};

let counter = 0;
function draft(fields: EditableFields, extra: Partial<Draft> = {}): Draft {
  counter += 1;
  return {
    id: `d${String(counter).padStart(4, "0")}`,
    batchId: "b1",
    author: "me",
    createdAt: new Date(Date.UTC(2026, 10, 12, 0, 0, counter)).toISOString(),
    reason: "",
    op: { kind: "update", itemId: item.id, fields },
    state: "open",
    ...extra,
  };
}

describe("planFieldEdit", () => {
  it("makes my draft when none waits", () => {
    expect(planFieldEdit(item, [], { fields: { state: "In Progress", points: 5 } })).toEqual({ updates: [], discards: [], create: { state: "In Progress", points: 5 } });
  });

  it("adds a field to my draft, so my edits to one item are one draft", () => {
    const mine = draft({ state: "In Progress" });
    expect(planFieldEdit(item, [mine], { fields: { points: 5 } })).toEqual({
      updates: [{ draftId: mine.id, fields: { state: "In Progress", points: 5 } }],
      discards: [],
      mineId: mine.id,
    });
  });

  it("changes a field in the draft that sets it, also the agent's, and the rest in mine", () => {
    const agents = draft({ state: "Done", assigneeId: "jira:jira/bob" }, { author: "agent" });
    const mine = draft({ points: 5 });
    const plan = planFieldEdit(item, [mine, agents], { fields: { state: "In Progress", labels: ["checkout", "web"] } });
    expect(plan.updates).toEqual([
      { draftId: agents.id, fields: { state: "In Progress", assigneeId: "jira:jira/bob" } },
      { draftId: mine.id, fields: { points: 5, labels: ["checkout", "web"] } },
    ]);
    expect(plan.create).toBeUndefined();
  });

  it("puts a new type and its state in one draft, even when another draft sets the state", () => {
    const agents = draft({ state: "In Progress" }, { author: "agent" });
    const mine = draft({ points: 5 });
    expect(planFieldEdit(item, [agents, mine], { fields: { type: "Bug", state: "In Review" } })).toEqual({
      updates: [{ draftId: mine.id, fields: { points: 5, type: "Bug", state: "In Review" } }],
      discards: [agents.id],
      mineId: mine.id,
    });
    // A type someone drafted keeps its state beside it.
    const retyped = draft({ type: "Task", state: "Doing" }, { author: "agent" });
    const other = draft({ state: "Done" }, { author: "agent" });
    expect(planFieldEdit(item, [retyped, other], { fields: { type: "Bug", state: "In Progress" } }).updates).toEqual([{ draftId: retyped.id, fields: { type: "Bug", state: "In Progress" } }]);
  });

  it("drops a type set back to the tool's, and plans its state like any other", () => {
    const retyped = draft({ type: "Bug", state: "In Progress", points: 5 });
    expect(planFieldEdit(item, [retyped], { fields: { type: item.source.type, state: "To Do" } })).toEqual({
      updates: [{ draftId: retyped.id, fields: { points: 5 } }],
      discards: [],
      mineId: retyped.id,
    });
  });

  it("keeps a field set by several drafts in the newest one only", () => {
    const older = draft({ state: "Done" }, { author: "agent" });
    const newer = draft({ state: "In Review", points: 1 });
    expect(planFieldEdit(item, [older, newer], { fields: { state: "In Progress" } })).toEqual({
      updates: [{ draftId: newer.id, fields: { state: "In Progress", points: 1 } }],
      discards: [older.id],
      mineId: newer.id,
    });
  });

  it("takes a field set back to the tool's value out, and discards a draft with nothing left", () => {
    const agents = draft({ state: "Done" }, { author: "agent" });
    const mine = draft({ assigneeId: null, points: 5 });
    const plan = planFieldEdit(item, [agents, mine], { fields: { state: "To Do", assigneeId: "jira:jira/ann" } });
    expect(plan).toEqual({ updates: [{ draftId: mine.id, fields: { points: 5 } }], discards: [agents.id], mineId: mine.id });
  });

  it("keeps what the tool has for the fields named", () => {
    const agents = draft({ state: "Done", points: 8 }, { author: "agent" });
    expect(planFieldEdit(item, [agents], { keep: ["points"] })).toEqual({ updates: [{ draftId: agents.id, fields: { state: "Done" } }], discards: [] });
    expect(planFieldEdit(item, [agents], { keep: ["points", "state"] })).toEqual({ updates: [], discards: [agents.id] });
  });

  it("does nothing for a value the tool already has and no draft sets", () => {
    expect(planFieldEdit(item, [], { fields: { title: "Show the delivery date", labels: ["checkout"], points: 3 } })).toEqual({ updates: [], discards: [] });
  });

  it("leaves out drafts that don't wait, other items' drafts and other kinds", () => {
    const applied = draft({ state: "Done" }, { state: "applied" });
    const other = draft({ state: "Done" }, { op: { kind: "update", itemId: "jira:jira/SHOP-9", fields: { state: "Done" } } });
    const move = draft({}, { op: { kind: "move", itemId: item.id, boardId: "b", column: "Done" } });
    const failed = draft({ points: 1 }, { state: "failed" });
    expect(planFieldEdit(item, [applied, other, move, failed], { fields: { state: "Done" } })).toEqual({
      updates: [{ draftId: failed.id, fields: { points: 1, state: "Done" } }],
      discards: [],
      mineId: failed.id,
    });
  });
});

describe("draftedFields", () => {
  it("names the draft whose value each field ends up with", () => {
    const agents = draft({ state: "Done", points: 8 }, { author: "agent" });
    const mine = draft({ state: "In Progress" });
    const fields = draftedFields(item, [mine, agents]);
    expect(fields.get("state")?.id).toBe(mine.id);
    expect(fields.get("points")?.id).toBe(agents.id);
    expect(fields.has("title")).toBe(false);
  });
});

describe("toolValue and sameFieldValue", () => {
  it("read the tool's values the way a draft sets them", () => {
    expect(toolValue(item, "assigneeId")).toBe("jira:jira/ann");
    expect(toolValue({ ...item, assignee: undefined } as unknown as WorkItem, "assigneeId")).toBeNull();
    expect(sameFieldValue(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameFieldValue(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameFieldValue(undefined, null)).toBe(true);
  });
});

describe("fieldEditRequestSchema", () => {
  it("needs a field to change or to keep", () => {
    expect(fieldEditRequestSchema.safeParse({}).success).toBe(false);
    expect(fieldEditRequestSchema.safeParse({ fields: { points: 2 } }).success).toBe(true);
    expect(fieldEditRequestSchema.safeParse({ keep: ["state"] }).success).toBe(true);
    expect(fieldEditRequestSchema.safeParse({ keep: ["rank"] }).success).toBe(false);
  });
});
