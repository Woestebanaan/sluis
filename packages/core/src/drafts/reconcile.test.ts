import { describe, expect, it } from "vitest";
import { JIRA_BOARD, sampleItems, samplePlacements, sampleRelations } from "../sample";
import type { Draft, DraftOp, WorkItem } from "../schemas";
import { reconcileDrafts, reconcileItemIds, versionKey, type ReconcileFacts } from "./reconcile";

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

const original = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;

type ItemChange = Omit<Partial<WorkItem>, "source"> & { source?: Partial<WorkItem["source"]> };

function factsWith(changes: Partial<Record<string, ItemChange>>, extra: Partial<ReconcileFacts> = {}): ReconcileFacts {
  const items = new Map(
    sampleItems.map((item) => {
      const change = changes[item.id];
      return [item.id, change ? { ...item, ...change, source: { ...item.source, ...change.source } } : item];
    }),
  );
  return {
    items,
    relations: sampleRelations,
    placements: samplePlacements,
    versions: new Map([[versionKey(original.id, original.source.revision), original]]),
    ...extra,
  };
}

const base = { baseRevision: original.source.revision };

describe("reconcileDrafts", () => {
  it("marks a draft applied when the tool already matches it", () => {
    const d = draft({ kind: "update", itemId: original.id, fields: { title: "Delivery date in the cart", state: "Done" } }, base);
    const facts = factsWith({ [original.id]: { title: "Delivery  date in the cart ", source: { state: "Done", revision: "r2" } } });
    expect(reconcileDrafts([d], facts)).toEqual([{ draftId: d.id, state: "applied", note: "Done in Jira by hand: the sync found it already matches this draft." }]);
  });

  it("marks a draft out of date when someone changed a field it sets", () => {
    const d = draft({ kind: "update", itemId: original.id, fields: { title: "Mine", points: 3 } }, base);
    const facts = factsWith({ [original.id]: { title: "Theirs", source: { revision: "r2" } } });
    expect(reconcileDrafts([d], facts)).toEqual([
      { draftId: d.id, state: "out_of_date", note: "Someone changed the title in Jira since this was drafted." },
    ]);
  });

  it("sees a type changed by hand, and someone else's type change", () => {
    const d = draft({ kind: "update", itemId: original.id, fields: { type: "Bug" } }, base);
    expect(reconcileDrafts([d], factsWith({ [original.id]: { kind: "bug", source: { type: "Bug", revision: "r2" } } }))).toEqual([
      { draftId: d.id, state: "applied", note: "Done in Jira by hand: the sync found it already matches this draft." },
    ]);
    expect(reconcileDrafts([d], factsWith({ [original.id]: { kind: "task", source: { type: "Task", revision: "r2" } } }))).toEqual([
      { draftId: d.id, state: "out_of_date", note: "Someone changed the type in Jira since this was drafted." },
    ]);
  });

  it("leaves a draft alone when the tool changed other fields, or the base version isn't stored", () => {
    const d = draft({ kind: "update", itemId: original.id, fields: { title: "Mine" } }, base);
    expect(reconcileDrafts([d], factsWith({ [original.id]: { priority: 1, source: { revision: "r2" } } }))).toEqual([]);
    const unknownBase = draft({ kind: "update", itemId: original.id, fields: { title: "Mine" } }, { baseRevision: "r0" });
    expect(reconcileDrafts([unknownBase], factsWith({ [original.id]: { title: "Theirs", source: { revision: "r2" } } }))).toEqual([]);
  });

  it("doesn't call a tag draft out of date for someone else's tags, and sees when its own are done", () => {
    const drafted = { ...original, labels: ["cart", "ux"] };
    const versions = new Map([[versionKey(original.id, original.source.revision), drafted]]);
    // Drafted on [cart, ux]: ux removed, mobile added.
    const d = draft({ kind: "update", itemId: original.id, fields: { labels: ["cart", "mobile"] } }, base);
    // Someone added "urgent" in the tool: still to do, and not out of date.
    expect(reconcileDrafts([d], factsWith({ [original.id]: { labels: ["cart", "ux", "urgent"], source: { revision: "r2" } } }, { versions }))).toEqual([]);
    // Someone did what the draft does, and kept "urgent": done by hand.
    expect(reconcileDrafts([d], factsWith({ [original.id]: { labels: ["urgent", "cart", "mobile"], source: { revision: "r3" } } }, { versions }))).toEqual([
      { draftId: d.id, state: "applied", note: "Done in Jira by hand: the sync found it already matches this draft." },
    ]);
  });

  it("marks drafts about a removed item out of date, and a delete applied", () => {
    const facts = factsWith({ [original.id]: { status: "removed" } });
    const update = draft({ kind: "update", itemId: original.id, fields: { title: "x" } });
    const remove = draft({ kind: "delete", itemId: original.id });
    expect(reconcileDrafts([update, remove], facts)).toEqual([
      { draftId: update.id, state: "out_of_date", note: "jira:jira/SHOP-14 is gone from Jira." },
      { draftId: remove.id, state: "applied", note: "Deleted in Jira by hand: the sync found it gone." },
    ]);
  });

  it("matches moves by placement and links by the tool's links", () => {
    const placed = samplePlacements.find((p) => p.itemId === original.id && p.boardId === JIRA_BOARD)!;
    const move = draft({ kind: "move", itemId: original.id, boardId: JIRA_BOARD, column: placed.column });
    const existing = sampleRelations.find((r) => r.source.system === "jira")!;
    const add = draft({ kind: "add-link", relation: existing });
    const remove = draft({ kind: "remove-link", relation: { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks" } } });
    expect(reconcileDrafts([move, add, remove], factsWith({})).map((u) => [u.draftId, u.state])).toEqual([
      [move.id, "applied"],
      [add.id, "applied"],
      [remove.id, "applied"],
    ]);
  });

  it("leaves new items, ranks, local changes and finished drafts alone", () => {
    const drafts = [
      draft({ kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "x" } }),
      draft({ kind: "rank", itemId: original.id, afterId: "jira:jira/SHOP-23" }),
      draft({ kind: "duplicate-decision", pairId: "ado:azureDevOps/1231~jira:jira/SHOP-14", decision: "same" }),
      draft({ kind: "update", itemId: original.id, fields: { title: original.title } }, { state: "discarded" }),
    ];
    expect(reconcileDrafts(drafts, factsWith({}))).toEqual([]);
  });

  it("looks at failed drafts too", () => {
    const failed = draft({ kind: "update", itemId: original.id, fields: { title: original.title } }, { state: "failed", error: "Jira said no." });
    expect(reconcileDrafts([failed], factsWith({}))).toEqual([{ draftId: failed.id, state: "applied", note: expect.stringMatching(/by hand/) }]);
  });
});

describe("reconcileItemIds", () => {
  it("lists the items to read, without web links", () => {
    expect(
      reconcileItemIds([
        draft({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "x" } }),
        draft({ kind: "add-link", relation: { from: "ado:azureDevOps/1207", to: "https://example.com", type: "link", source: { system: "azure-devops", rawType: "Hyperlink" } } }),
        draft({ kind: "remove-link", relation: { from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1215", type: "blocks", source: { system: "azure-devops", rawType: "x" } } }),
      ]),
    ).toEqual(["jira:jira/SHOP-14", "ado:azureDevOps/1207", "ado:azureDevOps/1215"]);
  });
});
