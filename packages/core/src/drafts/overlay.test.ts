import { describe, expect, it } from "vitest";
import { samplePlacements, sampleRelations, sampleItems, JIRA_BOARD } from "../sample";
import type { Draft, DraftOp, Relation } from "../schemas";
import {
  draftEdgeChanges,
  draftedItemIds,
  normalizeRelation,
  openDrafts,
  overlayDrafts,
  relationKey,
  sortDrafts,
  type OverlaidRelation,
  type OverlaidItem,
} from "./overlay";

let counter = 0;
function draft(op: DraftOp, extra: Partial<Draft> = {}): Draft {
  counter += 1;
  return {
    id: `d${String(counter).padStart(4, "0")}`,
    batchId: "b1",
    author: "agent",
    createdAt: new Date(Date.UTC(2026, 1, 1, 0, 0, counter)).toISOString(),
    reason: "",
    op,
    state: "open",
    ...extra,
  };
}

const input = { items: sampleItems, relations: sampleRelations, placements: samplePlacements };
const find = (items: readonly OverlaidItem[], id: string) => items.find((item) => item.id === id)!;
const blocks: Relation = { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-9", type: "blocks", source: { system: "jira", rawType: "Blocks" } };

describe("overlayDrafts", () => {
  it("returns the snapshot unchanged without drafts", () => {
    const result = overlayDrafts(input, []);
    expect(result.items).toEqual(sampleItems);
    expect(result.relations).toEqual(sampleRelations);
    expect(result.placements).toEqual(samplePlacements);
  });

  it("doesn't change its input", () => {
    const before = JSON.stringify(input);
    overlayDrafts(input, [
      draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Changed", state: "Done", labels: ["x"], assigneeId: null, points: 3 } }),
      draft({ kind: "move", itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "Done" }),
      draft({ kind: "add-link", relation: blocks }),
      draft({ kind: "remove-link", relation: sampleRelations[0]! }),
      draft({ kind: "delete", itemId: "jira:jira/SHOP-23" }),
    ]);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("only counts open drafts", () => {
    const op: DraftOp = { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Changed" } };
    const ignored = [
      draft(op, { state: "applied" }),
      draft(op, { state: "discarded" }),
      draft(op, { state: "failed" }),
      draft(op, { state: "out_of_date" }),
    ];
    const { items } = overlayDrafts(input, ignored);
    expect(find(items, "jira:jira/SHOP-14").title).toBe("Show the delivery date on the cart page");
    expect(find(items, "jira:jira/SHOP-14").draft).toBeUndefined();
  });

  it("applies drafts oldest first, whatever order they come in", () => {
    const first = draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "First" } });
    const second = draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Second" } });
    const { items } = overlayDrafts(input, [second, first]);
    expect(find(items, "jira:jira/SHOP-14").title).toBe("Second");
    expect(find(items, "jira:jira/SHOP-14").draft?.draftIds).toEqual([first.id, second.id]);
  });

  describe("field changes", () => {
    const overlaid = (fields: Extract<DraftOp, { kind: "update" }>["fields"], id = "jira:jira/SHOP-14") =>
      find(overlayDrafts(input, [draft({ kind: "update", itemId: id, fields })], {
        people: new Map([["daan@example.com", { id: "daan@example.com", name: "Daan Bakker" }]]),
        sprints: new Map([["s1", { id: "s1", name: "Sprint 1" }]]),
        statusOfState: (target, state) => (target.system === "jira" && state === "Done" ? "done" : undefined),
      }).items, id);

    it("changes plain fields and records them", () => {
      const item = overlaid({ title: "New title", description: "Words", priority: 1, labels: ["a"] });
      expect(item).toMatchObject({ title: "New title", description: "Words", priority: 1, labels: ["a"] });
      expect(item.draft?.changed).toEqual(["title", "description", "priority", "labels"]);
      expect(item.draft?.isNew).toBe(false);
    });

    it("sets the status when the state's category is known", () => {
      const item = overlaid({ state: "Done" });
      expect(item.source.state).toBe("Done");
      expect(item.status).toBe("done");
    });

    it("keeps the status when the state's category isn't known", () => {
      const item = overlaid({ state: "Parked" });
      expect(item.source.state).toBe("Parked");
      expect(item.status).toBe("todo");
    });

    it("looks up and clears the assignee", () => {
      expect(overlaid({ assigneeId: "daan@example.com" }).assignee?.name).toBe("Daan Bakker");
      expect(overlaid({ assigneeId: "someone@example.com" }).assignee?.name).toBe("someone@example.com");
      expect(overlaid({ assigneeId: null }).assignee).toBeUndefined();
    });

    it("looks up and clears the sprint", () => {
      expect(overlaid({ sprintId: "s1" }).sprint).toEqual({ id: "s1", name: "Sprint 1" });
      expect(overlaid({ sprintId: null }).sprint).toBeUndefined();
    });

    it("sets and clears planning dates", () => {
      expect(overlaid({ startDate: "2026-02-09", endDate: "2026-02-20" })).toMatchObject({ startDate: "2026-02-09", endDate: "2026-02-20" });
      const cleared = overlaid({ startDate: null, endDate: null });
      expect(cleared.startDate).toBeUndefined();
      expect(cleared.endDate).toBeUndefined();
    });

    it("sets and clears points and the parent", () => {
      expect(overlaid({ points: 5 }).estimate?.points).toBe(5);
      expect(overlaid({ points: null }).estimate?.points).toBeUndefined();
      expect(overlaid({ parentId: "jira:jira/SHOP-26" }).parentId).toBe("jira:jira/SHOP-26");
      expect(overlaid({ parentId: null }).parentId).toBeUndefined();
    });
  });

  it("moves a card and marks the placement", () => {
    const d = draft({ kind: "move", itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "In Review" });
    const { placements, items } = overlayDrafts(input, [d]);
    expect(placements.find((p) => p.itemId === "jira:jira/SHOP-14")).toEqual({
      itemId: "jira:jira/SHOP-14",
      boardId: JIRA_BOARD,
      column: "In Review",
      draftId: d.id,
    });
    expect(placements).toHaveLength(samplePlacements.length);
    expect(find(items, "jira:jira/SHOP-14").draft?.changed).toEqual(["column"]);
  });

  it("adds a placement for an item that wasn't on that board", () => {
    const { placements } = overlayDrafts(input, [draft({ kind: "move", itemId: "jira:jira/SHOP-1", boardId: JIRA_BOARD, column: "Done" })]);
    expect(placements).toHaveLength(samplePlacements.length + 1);
  });

  it("reports rank drafts, since ranks can't be computed", () => {
    const d = draft({ kind: "rank", itemId: "jira:jira/SHOP-14", beforeId: "jira:jira/SHOP-23" });
    const { ranks, items } = overlayDrafts(input, [d]);
    expect(ranks).toEqual([{ itemId: "jira:jira/SHOP-14", beforeId: "jira:jira/SHOP-23", draftId: d.id }]);
    expect(find(items, "jira:jira/SHOP-14").draft?.changed).toEqual(["rank"]);
  });

  it("adds draft items with a mark", () => {
    const d = draft({
      kind: "create",
      tempId: "draft:1",
      target: { system: "jira", project: "SHOP", type: "Story" },
      fields: { title: "Show stored cards at checkout", parentId: "jira:jira/SHOP-26", points: 2, assigneeId: "daan@example.com" },
    });
    const { items } = overlayDrafts(input, [d]);
    expect(items).toHaveLength(sampleItems.length + 1);
    const item = find(items, "draft:1");
    expect(item).toMatchObject({
      kind: "story",
      title: "Show stored cards at checkout",
      status: "todo",
      parentId: "jira:jira/SHOP-26",
      estimate: { points: 2 },
      createdAt: d.createdAt,
      updatedAt: d.createdAt,
      source: { system: "jira", project: "SHOP", type: "Story", revision: "" },
    });
    expect(item.draft).toMatchObject({ isNew: true, pendingDelete: false, draftIds: [d.id] });
  });

  it.each([
    ["Epic", "epic"],
    ["Feature", "feature"],
    ["User Story", "story"],
    ["Bug", "bug"],
    ["Sub-task", "task"],
  ])("works out the kind of a new %s from its name", (type, kind) => {
    const { items } = overlayDrafts(input, [
      draft({ kind: "create", tempId: "t", target: { system: "azure-devops", project: "Phoenix", type }, fields: { title: "x" } }),
    ]);
    expect(find(items, "t").kind).toBe(kind);
  });

  it("uses the context's kind for a new item when it has one", () => {
    const { items } = overlayDrafts(
      input,
      [draft({ kind: "create", tempId: "t", target: { system: "jira", project: "SHOP", type: "Thing" }, fields: { title: "x" } })],
      { kindOfType: () => "epic" },
    );
    expect(find(items, "t").kind).toBe("epic");
  });

  it("gives an item its drafted type, with that type's kind and its state's category", () => {
    const { items } = overlayDrafts(input, [draft({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { type: "Task", state: "Doing" } })], {
      kindOfType: (target) => (target.type === "Task" ? "task" : undefined),
      statusOfState: (target, state) => (target.type === "Task" && state === "Doing" ? "in_progress" : undefined),
    });
    expect(find(items, "ado:azureDevOps/1207")).toMatchObject({ kind: "task", status: "in_progress", source: { type: "Task", state: "Doing" }, draft: { changed: ["type", "state"] } });
    // Without the context, the type's name says what it is.
    expect(find(overlayDrafts(input, [draft({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { type: "Bug" } })]).items, "ado:azureDevOps/1207").kind).toBe("bug");
  });

  it("lets later drafts change a draft item", () => {
    const { items } = overlayDrafts(input, [
      draft({ kind: "create", tempId: "t", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Old" } }),
      draft({ kind: "update", itemId: "t", fields: { title: "New" } }),
    ]);
    expect(find(items, "t").title).toBe("New");
    expect(find(items, "t").draft?.isNew).toBe(true);
  });

  it("keeps an item a draft wants deleted, marked", () => {
    const { items } = overlayDrafts(input, [draft({ kind: "delete", itemId: "jira:jira/SHOP-14" })]);
    expect(find(items, "jira:jira/SHOP-14").draft?.pendingDelete).toBe(true);
  });

  it("keeps the delete mark when a later draft changes the same item", () => {
    const { items } = overlayDrafts(input, [
      draft({ kind: "delete", itemId: "jira:jira/SHOP-14" }),
      draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Still here" } }),
    ]);
    expect(find(items, "jira:jira/SHOP-14").draft).toMatchObject({ pendingDelete: true, changed: ["title"] });
  });

  describe("links", () => {
    const stored = sampleRelations[0]!;
    const ofKey = (relations: OverlaidRelation[], relation: Relation) => relations.filter((r) => relationKey(r) === relationKey(relation));

    it("marks a link a draft adds", () => {
      const d = draft({ kind: "add-link", relation: blocks });
      expect(ofKey(overlayDrafts(input, [d]).relations, blocks)).toEqual([{ ...blocks, draft: { draftId: d.id, change: "added" } }]);
    });

    it("does the same for a local link", () => {
      const relation: Relation = { from: "ado:azureDevOps/1", to: "jira:jira/X-1", type: "relates", source: { system: "app", rawType: "relates" } };
      const d = draft({ kind: "local-link", relation });
      expect(ofKey(overlayDrafts(input, [d]).relations, relation)[0]?.draft).toEqual({ draftId: d.id, change: "added" });
    });

    it("keeps a removed link, marked, so views can draw it as a ghost", () => {
      const d = draft({ kind: "remove-link", relation: stored });
      const { relations } = overlayDrafts(input, [d]);
      expect(ofKey(relations, stored)).toEqual([{ ...stored, draft: { draftId: d.id, change: "removed" } }]);
      expect(relations).toHaveLength(sampleRelations.length);
    });

    it("doesn't add a link that already exists", () => {
      expect(overlayDrafts(input, [draft({ kind: "add-link", relation: stored })]).relations).toEqual(sampleRelations);
    });

    it("cancels out adding then removing a link", () => {
      const { relations } = overlayDrafts(input, [draft({ kind: "add-link", relation: blocks }), draft({ kind: "remove-link", relation: blocks })]);
      expect(relations).toEqual(sampleRelations);
    });

    it("cancels out removing then adding a link", () => {
      const { relations } = overlayDrafts(input, [draft({ kind: "remove-link", relation: stored }), draft({ kind: "add-link", relation: stored })]);
      expect(relations).toEqual(sampleRelations);
    });

    it("treats a relates link the same in both directions", () => {
      const relation: Relation = { from: "jira:jira/SHOP-23", to: "jira:jira/SHOP-14", type: "relates", source: { system: "jira", rawType: "Relates" } };
      expect(normalizeRelation(relation)).toMatchObject({ from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23" });
      expect(overlayDrafts(input, [draft({ kind: "add-link", relation })]).relations).toEqual(sampleRelations);
    });

    it("keeps the direction of a directed link", () => {
      const relation: Relation = { from: "z", to: "a", type: "blocks", source: { system: "jira", rawType: "Blocks" } };
      expect(normalizeRelation(relation)).toEqual(relation);
    });
  });

  it("reports duplicate decisions", () => {
    const d = draft({ kind: "duplicate-decision", pairId: "a~b", decision: "same" });
    expect(overlayDrafts(input, [d]).decisions).toEqual([{ pairId: "a~b", decision: "same", draftId: d.id }]);
  });

  it("reports drafts about an item it doesn't have", () => {
    const d = draft({ kind: "update", itemId: "jira:jira/GONE-1", fields: { title: "x" } });
    const { skipped, items } = overlayDrafts(input, [d]);
    expect(skipped).toEqual([{ draftId: d.id, itemId: "jira:jira/GONE-1" }]);
    expect(items).toEqual(sampleItems);
  });
});

describe("draft ordering", () => {
  it("breaks timestamp ties by id", () => {
    const at = "2026-02-01T00:00:00.000Z";
    const a = draft({ kind: "delete", itemId: "a" }, { id: "a", createdAt: at });
    const b = draft({ kind: "delete", itemId: "b" }, { id: "b", createdAt: at });
    expect(sortDrafts([b, a]).map((d) => d.id)).toEqual(["a", "b"]);
    expect(openDrafts([b, a, { ...a, id: "c", state: "applied" as const }]).map((d) => d.id)).toEqual(["a", "b"]);
  });

  it("compares timestamps as moments, whatever their offset", () => {
    const later = draft({ kind: "delete", itemId: "a" }, { id: "a", createdAt: "2026-02-01T01:30:00+02:00" });
    const earlier = draft({ kind: "delete", itemId: "b" }, { id: "b", createdAt: "2026-02-01T00:00:00+02:00" });
    expect(sortDrafts([later, earlier]).map((d) => d.id)).toEqual(["b", "a"]);
  });
});

describe("draftedItemIds", () => {
  it("collects the items open drafts refer to, without URLs", () => {
    const ids = draftedItemIds([
      draft({ kind: "update", itemId: "a", fields: {} }),
      draft({ kind: "move", itemId: "b", boardId: "x", column: "y" }),
      draft({ kind: "rank", itemId: "c", beforeId: "d" }),
      draft({ kind: "delete", itemId: "e" }),
      draft({ kind: "add-link", relation: { ...blocks, from: "f", to: "g" } }),
      draft({ kind: "add-link", relation: { from: "h", to: "https://example.com/x", type: "link", source: { system: "jira", rawType: "link" } } }),
      draft({ kind: "create", tempId: "t", target: { system: "jira", project: "S", type: "Story" }, fields: { title: "x" } }),
      draft({ kind: "update", itemId: "off", fields: {} }, { state: "discarded" }),
    ]);
    expect([...ids].sort()).toEqual(["a", "b", "c", "e", "f", "g", "h"]);
  });
});

describe("draftEdgeChanges", () => {
  const edge = (a: string, b: string, type = "blocks") => ({ a, b, type });

  it("adds and removes links", () => {
    const changes = draftEdgeChanges([
      draft({ kind: "add-link", relation: { ...blocks, from: "a", to: "b" } }),
      draft({ kind: "local-link", relation: { ...blocks, from: "c", to: "d" } }),
      draft({ kind: "remove-link", relation: { ...blocks, from: "e", to: "f" } }),
    ]);
    expect(changes.added).toEqual([edge("a", "b"), edge("c", "d")]);
    expect(changes.removed).toEqual([edge("e", "f")]);
  });

  it("cancels add then remove, and remove then add", () => {
    const relation = { ...blocks, from: "a", to: "b" };
    for (const kinds of [["add-link", "remove-link"], ["remove-link", "add-link"]] as const) {
      const changes = draftEdgeChanges(kinds.map((kind) => draft({ kind, relation })));
      expect(changes.added).toEqual([]);
      expect(changes.removed).toEqual([]);
    }
  });

  it("doesn't follow plain URLs", () => {
    const relation: Relation = { from: "a", to: "https://example.com", type: "link", source: { system: "jira", rawType: "link" } };
    expect(draftEdgeChanges([draft({ kind: "add-link", relation })]).added).toEqual([]);
  });

  it("swaps the parent edge when a draft changes the parent", () => {
    const changes = draftEdgeChanges([
      draft({ kind: "update", itemId: "child", fields: { parentId: "old-draft" } }),
      draft({ kind: "update", itemId: "child", fields: { parentId: "new" } }),
      draft({ kind: "update", itemId: "orphan", fields: { parentId: null } }),
    ]);
    expect(changes.reparented.sort()).toEqual(["child", "orphan"]);
    expect(changes.added).toEqual([edge("new", "child", "parent")]);
  });

  it("links a draft item to its parent", () => {
    const changes = draftEdgeChanges([
      draft({ kind: "create", tempId: "t", target: { system: "jira", project: "S", type: "Story" }, fields: { title: "x", parentId: "p" } }),
    ]);
    expect(changes.added).toEqual([edge("p", "t", "parent")]);
  });

  it("drops the possible-duplicate edge when a pair is decided different", () => {
    const changes = draftEdgeChanges([
      draft({ kind: "duplicate-decision", pairId: "a~b", decision: "different" }),
      draft({ kind: "duplicate-decision", pairId: "c~d", decision: "same" }),
    ]);
    expect(changes.removed).toEqual([edge("a", "b", "possible-duplicate")]);
  });

  it("ignores drafts that don't wait", () => {
    const changes = draftEdgeChanges([draft({ kind: "add-link", relation: { ...blocks, from: "a", to: "b" } }, { state: "discarded" })]);
    expect(changes.added).toEqual([]);
  });
});
