import { describe, expect, it } from "vitest";
import { sampleItems } from "../sample";
import type { Draft, DraftOp, WorkItem } from "../schemas";
import { createDraftFor, draftItemDetail, draftItemProblem, isWaitingDraft, newItemId, withNewItemId } from "./draft-item";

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

const create = (tempId: string, fields: Partial<Extract<DraftOp, { kind: "create" }>["fields"]> = {}): DraftOp => ({
  kind: "create",
  tempId,
  target: { system: "jira", project: "SHOP", type: "Story" },
  fields: { title: `Item ${tempId}`, ...fields },
});

const synced = (ids: string[]): Map<string, WorkItem> => new Map(sampleItems.filter((item) => ids.includes(item.id)).map((item) => [item.id, item]));

describe("a draft item's id", () => {
  it("comes from its own draft's id, whatever the request sent", () => {
    expect(newItemId("dft_42")).toBe("new:dft_42");
    const target = { system: "jira", project: "SHOP", type: "Story" } as const;
    expect(withNewItemId({ kind: "create", target, fields: { title: "x" } }, "dft_42")).toEqual({ kind: "create", tempId: "new:dft_42", target, fields: { title: "x" } });
    expect(withNewItemId({ kind: "create", tempId: "new:1", target, fields: { title: "x" } }, "dft_43")).toMatchObject({ tempId: "new:dft_43" });
    const update: DraftOp = { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "x" } };
    expect(withNewItemId(update, "dft_44")).toBe(update);
  });

  it("can't be named by another draft, and says what to do instead", () => {
    expect(draftItemProblem("new:dft_1", "parent")).toMatch(/^new:dft_1 is a draft item, and a draft item can't be a parent: it isn't in the tool until its draft is applied\. Draft this once it's applied/);
    expect(draftItemProblem("new:dft_1")).toMatch(/can't be linked or changed by another draft/);
  });
});

describe("isWaitingDraft", () => {
  it("waits when it's open or failed", () => {
    expect(isWaitingDraft({ state: "open" })).toBe(true);
    expect(isWaitingDraft({ state: "failed" })).toBe(true);
    expect(isWaitingDraft({ state: "applied" })).toBe(false);
    expect(isWaitingDraft({ state: "out_of_date" })).toBe(false);
  });
});

describe("createDraftFor", () => {
  it("finds the draft that creates the item, and nothing for an id no draft creates", () => {
    const mine = draft(create("new:1"));
    expect(createDraftFor("new:1", [draft(create("new:2")), mine])).toBe(mine);
    expect(createDraftFor("new:9", [mine])).toBeUndefined();
  });

  it("prefers the newest open one when older drafts share a tempId, as views do", () => {
    const open = draft(create("new:1"), { batchId: "b1" });
    const newerOpen = draft(create("new:1"), { batchId: "b2" });
    const newestFailed = draft(create("new:1"), { batchId: "b3", state: "failed" });
    expect(createDraftFor("new:1", [open, newerOpen, newestFailed])).toBe(newerOpen);
    expect(createDraftFor("new:1", [newestFailed, draft(create("new:1"), { state: "discarded" })])).toBe(newestFailed);
  });

  it("falls back to the newest of all, which says what became of the item", () => {
    const applied = draft(create("new:1"), { state: "applied", appliedChangeId: "c1" });
    const discarded = draft(create("new:1"), { state: "discarded" });
    expect(createDraftFor("new:1", [applied])).toBe(applied);
    // A newer batch's discarded draft wins over an older one that was applied: that was a different item.
    expect(createDraftFor("new:1", [applied, discarded])).toBe(discarded);
  });
});

describe("draftItemDetail", () => {
  it("is the item as drafted, with its draft mark, under its parent as the tool has it", () => {
    const made = draft(create("new:1", { parentId: "jira:jira/SHOP-1", description: "Cards saved for next time", points: 3 }));
    const parts = draftItemDetail(made, synced(["jira:jira/SHOP-1"]));
    expect(parts.item).toMatchObject({
      id: "new:1",
      title: "Item new:1",
      description: "Cards saved for next time",
      parentId: "jira:jira/SHOP-1",
      estimate: { points: 3 },
      source: { system: "jira", project: "SHOP", type: "Story" },
      draft: { isNew: true, draftIds: [made.id] },
    });
    expect(parts.linked).toEqual([expect.objectContaining({ id: "jira:jira/SHOP-1", title: "Checkout redesign" })]);
    expect(parts.linked[0]?.description).toBeUndefined();
    expect(parts.items.get("new:1")?.title).toBe("Item new:1");
  });

  it("names the people and sprints its draft sets, and learns its status from its state", () => {
    const made = draft(create("new:1", { assigneeId: "sanne", state: "In Progress" }));
    const { item } = draftItemDetail(made, new Map(), {
      people: new Map([["sanne", { id: "sanne", name: "Sanne de Vries" }]]),
      statusOfState: (_target, state) => (state === "In Progress" ? "in_progress" : undefined),
    });
    expect(item.assignee?.name).toBe("Sanne de Vries");
    expect(item).toMatchObject({ status: "in_progress", source: { state: "In Progress" } });
  });

  it("still shows an item whose create failed", () => {
    const made = draft(create("new:1"), { state: "failed", error: "Jira said no." });
    expect(draftItemDetail(made, new Map()).item).toMatchObject({ id: "new:1", title: "Item new:1", draft: { isNew: true } });
  });

  it("refuses a draft that doesn't create an item", () => {
    const update = draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "x" } });
    expect(() => draftItemDetail(update, new Map())).toThrow(/isn't a create draft/);
  });
});
