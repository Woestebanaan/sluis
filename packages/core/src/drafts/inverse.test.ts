import { describe, expect, it } from "vitest";
import { sampleItems } from "../sample";
import { draftOpSchema, type DraftOp, type Relation, type WorkItem } from "../schemas";
import { inverseOf, isRevertReason, onlyOwnChangesBetween, revertReason, type AppliedChange, type AppliedState } from "./inverse";

const before: WorkItem = {
  ...sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!,
  description: "Old words",
  labels: ["old"],
  sprint: { id: "s1", name: "Sprint 1" },
  estimate: { points: 3 },
};
const after: WorkItem = { ...before, source: { ...before.source, revision: "rev-after" } };

function change(op: DraftOp, states: { before?: AppliedState; after?: AppliedState } = {}, system: AppliedChange["system"] = "jira"): AppliedChange {
  return { id: "c1", draftId: "d1", system, itemId: "jira:jira/SHOP-14", op, before: states.before ?? {}, after: states.after ?? {} };
}

const relation: Relation = { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks" } };

describe("inverseOf", () => {
  it("restores only the fields the change touched", () => {
    const result = inverseOf(
      change({ kind: "update", itemId: before.id, fields: { title: "New", state: "Done" } }, { before: { item: before }, after: { item: after } }),
    );
    expect(result).toMatchObject({
      revertible: true,
      op: { kind: "update", itemId: before.id, fields: { title: before.title, state: "To Do" } },
      baseRevision: "rev-after",
    });
    if (result.revertible && result.op.kind === "update") expect(Object.keys(result.op.fields).sort()).toEqual(["state", "title"]);
  });

  it("puts planning dates back, and clears one the item didn't have", () => {
    const { startDate: _startDate, ...undated } = before;
    const dated: WorkItem = { ...undated, endDate: "2026-02-13" };
    const result = inverseOf(
      change({ kind: "update", itemId: before.id, fields: { startDate: "2026-02-02", endDate: "2026-02-20" } }, { before: { item: dated }, after: { item: { ...after, startDate: "2026-02-02", endDate: "2026-02-20" } } }),
    );
    expect(result).toMatchObject({ revertible: true, op: { kind: "update", itemId: before.id, fields: { startDate: null, endDate: "2026-02-13" } } });
  });

  it("puts the type back with the state it had, which the new type may not have", () => {
    const retyped: WorkItem = { ...after, kind: "bug", source: { ...after.source, type: "Bug" } };
    const result = inverseOf(change({ kind: "update", itemId: before.id, fields: { type: "Bug" } }, { before: { item: before }, after: { item: retyped } }));
    expect(result).toMatchObject({ revertible: true, op: { kind: "update", itemId: before.id, fields: { type: "Story", state: "To Do" } } });
  });

  it("restores every field to its earlier value", () => {
    const result = inverseOf(
      change(
        {
          kind: "update",
          itemId: before.id,
          fields: { title: "n", description: "n", state: "n", assigneeId: "x", priority: 1, sprintId: "s9", labels: ["n"], points: 9, parentId: "x" },
        },
        { before: { item: before } },
      ),
    );
    expect(result).toMatchObject({
      op: {
        fields: {
          title: before.title,
          description: "Old words",
          state: "To Do",
          assigneeId: "sanne@example.com",
          priority: 3,
          sprintId: "s1",
          labels: ["old"],
          points: 3,
          parentId: "jira:jira/SHOP-1",
        },
      },
    });
  });

  it("clears fields that were empty before", () => {
    const bare: WorkItem = { ...sampleItems.find((item) => item.id === "jira:jira/SHOP-1")! };
    const result = inverseOf(
      change(
        { kind: "update", itemId: bare.id, fields: { assigneeId: "x", sprintId: "s", points: 1, parentId: "y", description: "z" } },
        { before: { item: bare } },
      ),
    );
    expect(result).toMatchObject({ op: { fields: { assigneeId: null, sprintId: null, points: null, parentId: null, description: "" } } });
  });

  it("says why when a priority can't be cleared", () => {
    const bare = sampleItems.find((item) => item.id === "jira:jira/SHOP-1")!;
    const result = inverseOf(change({ kind: "update", itemId: bare.id, fields: { priority: 1 } }, { before: { item: bare } }));
    expect(result.revertible).toBe(false);
    expect(result.reason).toContain("no priority before");
  });

  it("says why when the earlier values weren't recorded", () => {
    const result = inverseOf(change({ kind: "update", itemId: before.id, fields: { title: "n" } }));
    expect(result).toMatchObject({ revertible: false, reason: expect.stringContaining("weren't recorded") });
  });

  it("moves a card back", () => {
    const op: DraftOp = { kind: "move", itemId: before.id, boardId: "jira:jira/42", column: "Done" };
    const result = inverseOf(change(op, { before: { placement: { boardId: "jira:jira/42", column: "To Do" } } }));
    expect(result).toMatchObject({
      revertible: true,
      op: { kind: "move", itemId: before.id, boardId: "jira:jira/42", column: "To Do" },
      reason: "Moves the card back to To Do.",
    });
    expect(inverseOf(change(op)).revertible).toBe(false);
  });

  it("puts a ranked card back between its old neighbors", () => {
    const op: DraftOp = { kind: "rank", itemId: before.id, beforeId: "x" };
    const result = inverseOf(change(op, { before: { rank: { beforeId: "a", afterId: "b" } } }));
    expect(result).toMatchObject({ revertible: true, op: { kind: "rank", itemId: before.id, beforeId: "a", afterId: "b" } });
    expect(inverseOf(change(op)).revertible).toBe(false);
  });

  it("deletes an item the change created, and warns about Jira", () => {
    const op: DraftOp = { kind: "create", tempId: "t", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "x" } };
    expect(inverseOf(change(op))).toMatchObject({
      revertible: true,
      op: { kind: "delete", itemId: "jira:jira/SHOP-14" },
      reason: expect.stringContaining("permanent"),
    });
    expect(inverseOf(change(op, {}, "azure-devops")).reason).toContain("Recycle Bin");
  });

  it("can't undo a create in GitHub, where sluis deletes nothing (PLAN.md M34, choice 5)", () => {
    const op: DraftOp = { kind: "create", tempId: "t", target: { system: "github", project: "acme/1", type: "Bug" }, fields: { title: "x" } };
    expect(inverseOf(change(op, {}, "github"))).toEqual({
      revertible: false,
      reason: "Reverting this would delete the item, and sluis deletes nothing in GitHub. Close it, or delete it in GitHub itself.",
    });
  });

  it("can't undo a delete, and says what's possible in each tool", () => {
    const op: DraftOp = { kind: "delete", itemId: before.id };
    expect(inverseOf(change(op, {}, "jira"))).toEqual({ revertible: false, reason: "Jira deletes are permanent, so this can't be reverted." });
    expect(inverseOf(change(op, {}, "azure-devops"))).toEqual({ revertible: false, reason: "The item is in the Azure DevOps Recycle Bin. Restore it there." });
  });

  it("removes a link the change added, using the id the tool gave it", () => {
    const withId: Relation = { ...relation, source: { ...relation.source, linkId: "999" } };
    expect(inverseOf(change({ kind: "add-link", relation }, { after: { relation: withId } }))).toMatchObject({
      revertible: true,
      op: { kind: "remove-link", relation: withId },
    });
    expect(inverseOf(change({ kind: "add-link", relation }))).toMatchObject({ op: { kind: "remove-link", relation } });
  });

  it("removes a local link", () => {
    const local: Relation = { ...relation, source: { system: "app", rawType: "blocks" } };
    expect(inverseOf(change({ kind: "local-link", relation: local }, {}, "app"))).toMatchObject({ op: { kind: "remove-link", relation: local } });
  });

  it("adds back a link the change removed", () => {
    expect(inverseOf(change({ kind: "remove-link", relation }, { before: { relation } }))).toMatchObject({
      revertible: true,
      op: { kind: "add-link", relation },
    });
  });

  it("goes back to an earlier duplicate decision, if there was one", () => {
    const op: DraftOp = { kind: "duplicate-decision", pairId: "a~b", decision: "same" };
    expect(inverseOf(change(op, { before: { decision: "different" } }, "app"))).toMatchObject({
      revertible: true,
      op: { kind: "duplicate-decision", pairId: "a~b", decision: "different" },
    });
    expect(inverseOf(change(op, {}, "app"))).toMatchObject({ revertible: false, reason: expect.stringContaining("no earlier decision") });
  });

  it("always produces a valid op", () => {
    const results = [
      inverseOf(change({ kind: "update", itemId: before.id, fields: { title: "n", points: 1, labels: [] } }, { before: { item: before } })),
      inverseOf(change({ kind: "move", itemId: before.id, boardId: "b", column: "c" }, { before: { placement: { boardId: "b", column: "d" } } })),
      inverseOf(change({ kind: "rank", itemId: before.id, afterId: "x" }, { before: { rank: { afterId: "y" } } })),
      inverseOf(change({ kind: "add-link", relation })),
      inverseOf(change({ kind: "remove-link", relation })),
    ];
    for (const result of results) {
      expect(result.revertible).toBe(true);
      if (result.revertible) expect(draftOpSchema.safeParse(result.op).success).toBe(true);
    }
  });
});

describe("revert reasons", () => {
  it("are told apart from a reason someone gave", () => {
    expect(revertReason("Restores the earlier values.")).toBe("Revert: Restores the earlier values.");
    expect(isRevertReason(revertReason("Moves the card back to Done."))).toBe(true);
    expect(isRevertReason("Azure DevOps #1230 is the same work and is finished.")).toBe(false);
    expect(isRevertReason("")).toBe(false);
  });
});

describe("onlyOwnChangesBetween", () => {
  const at = (revision: string): WorkItem => ({ ...before, source: { ...before.source, revision } });
  const step = (from: string, to: string) => change({ kind: "update", itemId: before.id, fields: { title: "x" } }, { before: { item: at(from) }, after: { item: at(to) } });

  it("follows this app's own changes from one revision to another", () => {
    expect(onlyOwnChangesBetween([step("1", "2"), step("2", "3")], before.id, "1", "3")).toBe(true);
    expect(onlyOwnChangesBetween([], before.id, "1", "1")).toBe(true);
  });

  it("finds someone else's change in between, or another item's", () => {
    expect(onlyOwnChangesBetween([step("1", "2")], before.id, "1", "3")).toBe(false);
    expect(onlyOwnChangesBetween([step("1", "2"), step("4", "5")], before.id, "1", "5")).toBe(false);
    expect(onlyOwnChangesBetween([step("1", "2")], "jira:jira/SHOP-9", "1", "2")).toBe(false);
  });
});
