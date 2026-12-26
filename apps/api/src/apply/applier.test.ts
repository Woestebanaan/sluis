import { pairKey, type ApplyResult, type DraftOp, type Relation } from "@planner/core";
import { readAttachmentFile, readDrafts, readStoredItem, readItemDetail, readItemPlacements, saveDrafts, seedSampleData, storeAttachmentFile, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApplier, type Applier } from "./applier";
import { createFakeWriters } from "./writers";

let db: Db;
let close: () => Promise<void>;
let writers: ReturnType<typeof createFakeWriters>;
let applier: Applier;
let clock: number;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  clock = Date.parse("2026-11-07T12:00:00.000Z");
  const now = () => new Date((clock += 1_000));
  writers = createFakeWriters(db, now);
  applier = createApplier({ db, writers, now, log: () => {} });
});

afterEach(async () => {
  await close();
});

const item = async (id: string) => (await readStoredItem(db, id))!.item;

async function edit(op: DraftOp, baseRevision?: string): Promise<ApplyResult> {
  return applier.edit({ op, ...(baseRevision ? { baseRevision } : {}) });
}

function expectApplied(result: ApplyResult): Extract<ApplyResult, { status: "applied" }> {
  if (result.status !== "applied") throw new Error(`Expected applied, got ${JSON.stringify(result)}`);
  return result;
}

describe("a direct edit", () => {
  it("drafts the change, applies it, records it, and re-syncs the item", async () => {
    const before = await item("jira:jira/SHOP-14");
    const result = expectApplied(await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Show the delivery date in the cart" } }, before.source.revision));

    const after = await item("jira:jira/SHOP-14");
    expect(after.title).toBe("Show the delivery date in the cart");
    expect(after.source.revision).not.toBe(before.source.revision);
    // The change in words, as the activity says it, and the item it opens, for the toast that reports it.
    expect(result).toMatchObject({ system: "jira", summary: expect.stringMatching(/^SHOP-14 Show the delivery date on the cart page: change the title/), focusId: "jira:jira/SHOP-14" });

    const detail = (await readItemDetail(db, "jira:jira/SHOP-14"))!;
    expect(detail.drafts[0]).toMatchObject({ state: "applied", author: "me" });
    expect(detail.changes).toEqual([expect.objectContaining({ id: result.changeId, revertible: true, summary: expect.stringContaining("change the title") })]);
    expect(detail.history).toHaveLength(2);
    // The change points at the version its re-sync stored, which is how an item's details show them as one.
    expect(detail.changes[0]?.revision).toBe(after.source.revision);
    expect(detail.history[0]?.revision).toBe(after.source.revision);
  });

  it("returns a conflict without writing when the item changed in the tool since it was opened", async () => {
    const opened = await item("jira:jira/SHOP-14");
    await writers.jira.changeOutside("jira:jira/SHOP-14", { title: "Someone else's title" });

    const result = await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Mine" } }, opened.source.revision);
    expect(result).toMatchObject({
      status: "conflict",
      current: { title: "Someone else's title" },
      rows: [{ label: "Title", current: "Someone else's title", draft: "Mine" }],
    });
    // Nothing of mine was written. The snapshot took the tool's newer version, which the api had just read.
    expect((await item("jira:jira/SHOP-14")).title).toBe("Someone else's title");
    // The draft is still there, to apply anyway or discard.
    const draftId = result.draftId;
    expect((await readItemDetail(db, "jira:jira/SHOP-14"))!.drafts[0]).toMatchObject({ id: draftId, state: "open" });

    const [anyway] = await applier.apply({ draftIds: [draftId], applyAnyway: [draftId] });
    expectApplied(anyway!);
    expect((await item("jira:jira/SHOP-14")).title).toBe("Mine");
  });

  it("applies two drafts of one item made on the same revision one after the other, but not over someone else's change", async () => {
    const opened = await item("jira:jira/SHOP-14");
    const ids = { now: () => new Date((clock += 1_000)), newId: (prefix: string) => `${prefix}_${clock}` };
    const save = async (author: "agent" | "me", fields: Record<string, unknown>) => {
      const saved = await saveDrafts(db, { author, drafts: [{ op: { kind: "update", itemId: "jira:jira/SHOP-14", fields }, baseRevision: opened.source.revision }] }, ids);
      if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
      return saved.drafts[0]!.id;
    };
    const agents = await save("agent", { title: "Delivery date in the cart" });
    const mine = await save("me", { priority: 1 });
    const [first, second] = await applier.apply({ draftIds: [agents, mine] });
    expectApplied(first!);
    expectApplied(second!);
    expect(await item("jira:jira/SHOP-14")).toMatchObject({ title: "Delivery date in the cart", priority: 1 });

    // A change in the tool after mine is still someone else's.
    const third = await save("me", { points: 8 });
    await writers.jira.changeOutside("jira:jira/SHOP-14", { title: "Someone else's title" });
    const [result] = await applier.apply({ draftIds: [third] });
    expect(result).toMatchObject({ status: "conflict", draftId: third });
  });

  it("adds and removes a draft's tags on what the item has now: someone else's tag stays, and that's no conflict", async () => {
    const untagged = await item("jira:jira/SHOP-14");
    expectApplied(await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { labels: ["cart", "ux"] } }, untagged.source.revision));
    const opened = await item("jira:jira/SHOP-14");
    const ids = { now: () => new Date((clock += 1_000)), newId: (prefix: string) => `${prefix}_${clock}` };
    const draftOf = async (fields: Record<string, unknown>) => {
      const saved = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "update", itemId: "jira:jira/SHOP-14", fields }, baseRevision: opened.source.revision }] }, ids);
      if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
      return saved.drafts[0]!.id;
    };
    // ux out, mobile in. Meanwhile someone tags it urgent in the tool.
    const tags = await draftOf({ labels: ["cart", "mobile"] });
    await writers.jira.changeOutside("jira:jira/SHOP-14", { labels: ["cart", "ux", "urgent"] });
    const [result] = await applier.apply({ draftIds: [tags] });
    expectApplied(result!);
    expect((await item("jira:jira/SHOP-14")).labels).toEqual(["cart", "urgent", "mobile"]);

    // A draft that changes more than tags still stops at someone else's change. Applied anyway, its tags
    // merge too: drafted on [cart, ux] it removes cart, and doesn't bring back ux, which went since.
    const both = await draftOf({ title: "Mine", labels: ["ux"] });
    const [conflict] = await applier.apply({ draftIds: [both] });
    expect(conflict).toMatchObject({ status: "conflict" });
    expectApplied((await applier.apply({ draftIds: [both], applyAnyway: [both] }))[0]!);
    expect(await item("jira:jira/SHOP-14")).toMatchObject({ title: "Mine", labels: ["urgent", "mobile"] });
  });

  it("shows the workflow's reason when a status change isn't allowed, and marks the draft failed", async () => {
    const before = await item("jira:jira/SHOP-14");
    const result = await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Done" } }, before.source.revision);
    expect(result).toEqual({
      status: "failed",
      draftId: expect.any(String),
      error: "Jira's workflow has no transition from To Do to Done. From To Do it can go to: In Progress, In Review.",
      summary: expect.stringContaining("SHOP-14"),
      system: "jira",
      focusId: "jira:jira/SHOP-14",
    });
    expect((await item("jira:jira/SHOP-14")).source.state).toBe("To Do");
    expect((await readItemDetail(db, "jira:jira/SHOP-14"))!.drafts[0]).toMatchObject({ state: "failed", error: expect.stringContaining("no transition") });
  });

  it("says what to do when the api has no write token for the tool", async () => {
    const readOnly = createApplier({ db, writers: {}, log: () => {} });
    const result = await readOnly.edit({ op: { kind: "delete", itemId: "ado:azureDevOps/1207" } });
    expect(result).toMatchObject({ status: "failed", error: expect.stringMatching(/no write token for it.*Settings, under Connections.*Nothing was changed/) });
  });

  it("refuses a link between the two tools before sending it", async () => {
    const result = await edit({ kind: "add-link", relation: { from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1231", type: "relates", source: { system: "jira", rawType: "Relates" } } });
    expect(result).toMatchObject({ status: "failed", error: expect.stringContaining("can't link to each other's items") });
  });
});

describe("board changes", () => {
  it("moves a card to another column and puts it there right away", async () => {
    expectApplied(await edit({ kind: "move", itemId: "jira:jira/SHOP-14", boardId: "jira:jira/42", column: "In Progress" }));
    expect((await item("jira:jira/SHOP-14")).source.state).toBe("In Progress");
    expect((await readItemPlacements(db, "jira:jira/SHOP-14")).map((p) => p.column)).toEqual(["In Progress"]);

    expectApplied(await edit({ kind: "move", itemId: "ado:azureDevOps/1231", boardId: "ado:azureDevOps/phoenix-stories", column: "Dev" }));
    expect((await item("ado:azureDevOps/1231")).source.state).toBe("Active");
    expect(await readItemPlacements(db, "ado:azureDevOps/1231")).toEqual([expect.objectContaining({ column: "Dev" })]);
  });

  it("reorders a card and remembers its old neighbors, so a revert can put it back", async () => {
    const result = expectApplied(await edit({ kind: "rank", itemId: "jira:jira/SHOP-23", beforeId: "jira:jira/SHOP-14" }));
    const ranks = { moved: (await item("jira:jira/SHOP-23")).rank!, next: (await item("jira:jira/SHOP-14")).rank! };
    expect(ranks.moved < ranks.next).toBe(true);

    const revert = await applier.revert(result.changeId);
    expect(revert).toMatchObject({ ok: true, value: { draft: { op: { kind: "rank", itemId: "jira:jira/SHOP-23" }, state: "open" } } });
  });
});

describe("creating and deleting", () => {
  it("creates an item, and later drafts in its batch then name the new item", async () => {
    const created = expectApplied(
      await edit({ kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Pay with stored cards", parentId: "jira:jira/SHOP-1", assigneeId: "sanne@example.com" } }),
    );
    expect(created.itemId).toMatch(/^jira:jira\/SHOP-\d+$/);
    expect(created.focusId).toBe(created.itemId);
    const stored = await item(created.itemId!);
    expect(stored).toMatchObject({ title: "Pay with stored cards", parentId: "jira:jira/SHOP-1", assignee: { name: "Sanne de Vries" }, source: { state: "To Do" } });
    expect(await readItemPlacements(db, created.itemId!)).toEqual([expect.objectContaining({ boardId: "jira:jira/42", column: "To Do" })]);
  });

  it("deletes an item, and says a Jira delete can't be reverted", async () => {
    const result = expectApplied(await edit({ kind: "delete", itemId: "jira:jira/SHOP-23" }));
    expect((await item("jira:jira/SHOP-23")).status).toBe("removed");
    // Its toast opens the activity instead, since there's no item to open.
    expect(result.focusId).toBeUndefined();
    expect(await readItemPlacements(db, "jira:jira/SHOP-23")).toEqual([]);
    expect(await applier.revert(result.changeId)).toEqual({ ok: false, status: 409, error: "Jira deletes are permanent, so this can't be reverted." });
  });
});

describe("links", () => {
  it("adds and removes a link within one tool", async () => {
    const relation = { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-25", type: "blocks" as const, source: { system: "jira" as const, rawType: "Blocks" } };
    expectApplied(await edit({ kind: "add-link", relation }));
    expect((await readStoredItem(db, "jira:jira/SHOP-14"))!.relations).toContainEqual(expect.objectContaining({ from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-25", type: "blocks" }));

    expectApplied(await edit({ kind: "remove-link", relation }));
    expect((await readStoredItem(db, "jira:jira/SHOP-14"))!.relations).not.toContainEqual(expect.objectContaining({ to: "jira:jira/SHOP-25", type: "blocks" }));
  });

  it("keeps links between the tools in this app", async () => {
    const relation = { from: "jira:jira/SHOP-27", to: "ado:azureDevOps/1211", type: "relates" as const, source: { system: "app" as const, rawType: "relates" } };
    expectApplied(await edit({ kind: "local-link", relation }));
    expect((await readStoredItem(db, "jira:jira/SHOP-27"))!.relations).toContainEqual(expect.objectContaining({ to: "jira:jira/SHOP-27", from: "ado:azureDevOps/1211", source: expect.objectContaining({ system: "app" }) }));
  });
});

describe("same work", () => {
  const duplicates = (id: string) => readStoredItem(db, id).then((stored) => stored!.relations.filter((relation) => relation.type === "duplicates"));

  it("drafts the tool's own Duplicate link for a pair in one tool, the newer item as the duplicate, and writes it only once applied", async () => {
    const { results, drafted } = await applier.decide(pairKey("ado:azureDevOps/1207", "ado:azureDevOps/1231"), "same");
    expect(results.map((result) => [result.status, result.system])).toEqual([["applied", "app"]]);
    expect(drafted?.system).toBe("azure-devops");
    const [draft] = await readDrafts(db, [drafted!.draftId]);
    expect(draft?.state).toBe("open");
    expect(draft?.op).toEqual({ kind: "add-link", relation: { from: "ado:azureDevOps/1231", to: "ado:azureDevOps/1207", type: "duplicates", source: { system: "azure-devops", rawType: "duplicates" } } });
    // Nothing in the tool yet, and no copy kept here.
    expect(await duplicates("ado:azureDevOps/1231")).toEqual([]);
    // Deciding again doesn't draft the link twice.
    expect((await applier.decide(pairKey("ado:azureDevOps/1207", "ado:azureDevOps/1231"), "same")).drafted).toBeUndefined();

    expectApplied((await applier.apply({ draftIds: [drafted!.draftId] }))[0]!);
    expect(await duplicates("ado:azureDevOps/1231")).toEqual([expect.objectContaining({ from: "ado:azureDevOps/1231", to: "ado:azureDevOps/1207", source: expect.objectContaining({ system: "azure-devops" }) })]);
  });

  it("keeps the link here when the api can't write to the tool, as for a pair across the tools", async () => {
    const readOnly = createApplier({ db, writers: {}, log: () => {} });
    const { results, drafted } = await readOnly.decide(pairKey("ado:azureDevOps/1207", "ado:azureDevOps/1231"), "same");
    expect(results.map((result) => [result.status, result.system])).toEqual([
      ["applied", "app"],
      ["applied", "app"],
    ]);
    expect(drafted).toBeUndefined();
    expect(await duplicates("ado:azureDevOps/1207")).toEqual([expect.objectContaining({ source: expect.objectContaining({ system: "app" }) })]);
  });

  it("drafts a link this app kept into the tool, and drops the copy here once the tool has it", async () => {
    // As an earlier "Same work" left it: the ends in id order.
    const kept: Relation = { from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1231", type: "duplicates", source: { system: "app", rawType: "duplicates" } };
    expectApplied(await edit({ kind: "local-link", relation: kept }));
    const ids = { now: () => new Date((clock += 1_000)), newId: (prefix: string) => `${prefix}_${clock}` };
    const saved = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "add-link", relation: { ...kept, source: { system: "azure-devops", rawType: "duplicates" } } } }] }, ids);
    if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
    // A second copy here is still refused as a link that's there already.
    const again = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "local-link", relation: kept } }] }, ids);
    expect(again.ok).toBe(false);

    expectApplied((await applier.apply({ draftIds: [saved.drafts[0]!.id] }))[0]!);
    expect(await duplicates("ado:azureDevOps/1207")).toEqual([expect.objectContaining({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1231", source: expect.objectContaining({ system: "azure-devops" }) })]);
  });
});

describe("revert", () => {
  it("makes a draft that restores the earlier values, which then applies", async () => {
    const before = await item("ado:azureDevOps/1207");
    const change = expectApplied(await edit({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { title: "Changed", priority: 4 } }, before.source.revision));

    const revert = await applier.revert(change.changeId);
    if (!revert.ok) throw new Error(revert.error);
    expect(revert.value.draft).toMatchObject({ op: { kind: "update", itemId: "ado:azureDevOps/1207", fields: { title: before.title, priority: before.priority } }, state: "open" });
    // Making the draft changes nothing.
    expect((await item("ado:azureDevOps/1207")).title).toBe("Changed");

    const [applied] = await applier.apply({ draftIds: [revert.value.draft.id] });
    expectApplied(applied!);
    expect(await item("ado:azureDevOps/1207")).toMatchObject({ title: before.title, priority: before.priority });
  });
});

describe("applying drafts", () => {
  it("skips drafts that were already applied or discarded, and ones that don't exist", async () => {
    const applied = expectApplied(await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { priority: 1 } }));
    const results = await applier.apply({ draftIds: [applied.draftId, "nope"] });
    expect(results).toEqual([
      { status: "skipped", draftId: "nope", reason: "There's no draft nope." },
      { status: "skipped", draftId: applied.draftId, reason: "This draft was already applied.", summary: expect.stringContaining("SHOP-14"), system: "jira", focusId: "jira:jira/SHOP-14" },
    ]);
    expect(await applier.discard(applied.draftId)).toMatchObject({ ok: false, status: 409 });
  });

  it("lets a failed draft be tried again", async () => {
    const failed = await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Done" } });
    expect(failed.status).toBe("failed");
    await writers.jira.changeOutside("jira:jira/SHOP-14", { state: "In Progress" });
    const [retried] = await applier.apply({ draftIds: [failed.draftId] });
    expectApplied(retried!);
    expect((await item("jira:jira/SHOP-14")).source.state).toBe("Done");
  });
});

describe("a comment", () => {
  it("is posted to the tool at once, kept with the item's discussion, and can't be reverted from here", async () => {
    const result = expectApplied(await edit({ kind: "add-comment", itemId: "ado:azureDevOps/1207", body: "Shipped in **2.4**." }));
    expect(result).toMatchObject({ system: "azure-devops", summary: '#1207 Retry failed card payments automatically: comment "Shipped in **2.4**.".', focusId: "ado:azureDevOps/1207" });

    const detail = (await readItemDetail(db, "ado:azureDevOps/1207"))!;
    // The two sample comments, and mine last, as the re-read after posting brought it back.
    expect(detail.comments.map((comment) => comment.body)).toEqual([expect.stringContaining("code **51**"), "Agreed. One retry after 30 seconds, then show the error.", "Shipped in **2.4**."]);
    expect(detail.changes[0]).toMatchObject({ revertible: false, revertNote: "This app doesn't delete comments. Edit or delete it in Azure DevOps itself." });
  });

  it("isn't a conflict when the item changed in the tool since it was opened", async () => {
    const opened = await item("ado:azureDevOps/1207");
    await writers["azure-devops"].changeOutside("ado:azureDevOps/1207", { title: "Someone else's title" });
    expectApplied(await edit({ kind: "add-comment", itemId: "ado:azureDevOps/1207", body: "Still worth doing." }, opened.source.revision));
    expect((await readItemDetail(db, "ado:azureDevOps/1207"))!.comments.at(-1)?.body).toBe("Still worth doing.");
  });
});

describe("a file", () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const stored = (id: string, name: string) => storeAttachmentFile(db, { id, name, contentType: "image/png", content: png, createdAt: new Date(clock) });

  it("is attached to an item in its tool at once, kept with the item, and then forgotten here", async () => {
    const file = await stored("att_1", "declined.png");
    const opened = await item("ado:azureDevOps/1207");
    await writers["azure-devops"].changeOutside("ado:azureDevOps/1207", { title: "Someone else's title" });
    // Someone's change since it was opened isn't a conflict: a file doesn't depend on the item.
    const result = expectApplied(await edit({ kind: "add-attachment", itemId: "ado:azureDevOps/1207", file }, opened.source.revision));
    expect(result).toMatchObject({ system: "azure-devops", summary: '#1207 Retry failed card payments automatically: attach "declined.png".', focusId: "ado:azureDevOps/1207" });

    const detail = (await readItemDetail(db, "ado:azureDevOps/1207"))!;
    // The sample's file, and mine, as the re-read after attaching brought it back.
    expect(detail.attachments.map((one) => one.name)).toEqual(["declined-payment.png", "declined.png"]);
    expect(detail.attachments[1]).toMatchObject({ size: png.byteLength, url: expect.stringContaining("/pretend-attachments/") });
    expect(detail.changes[0]).toMatchObject({ revertible: false, revertNote: "This app doesn't remove attachments. Delete the file in Azure DevOps itself." });
    expect(await readAttachmentFile(db, "att_1")).toBeNull();
  });

  it("the tool doesn't take waits as a failed draft with the tool's words, and stays here to try again", async () => {
    const file = await stored("att_1", "setup.exe");
    const result = await edit({ kind: "add-attachment", itemId: "jira:jira/SHOP-14", file });
    expect(result).toMatchObject({ status: "failed", error: "The pretend Jira doesn't take programs like setup.exe." });
    expect((await readItemDetail(db, "jira:jira/SHOP-14"))!.drafts[0]).toMatchObject({ state: "failed", op: { kind: "add-attachment" } });
    expect(await readAttachmentFile(db, "att_1")).not.toBeNull();
  });

  it("that's gone from here can't be attached, and says so", async () => {
    const result = await edit({ kind: "add-attachment", itemId: "jira:jira/SHOP-14", file: { id: "att_gone", name: "gone.png", size: 8, contentType: "image/png" } });
    expect(result).toMatchObject({ status: "failed", error: expect.stringContaining("isn't stored here any more") });
  });
});

describe("images in a description", () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const stored = (id: string, name: string) => storeAttachmentFile(db, { id, name, contentType: "image/png", content: png, createdAt: new Date(clock) });

  it("go to Azure DevOps' store first, show there in the description, and are forgotten here", async () => {
    await stored("att_img1", "image.png");
    const opened = await item("ado:azureDevOps/1207");
    const description = "Steps:\n\n![image.png](/api/attachments/att_img1)\n\nThen it fails.";
    const result = expectApplied(await edit({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { description } }, opened.source.revision));
    expect(result.status).toBe("applied");
    const sent = (await item("ado:azureDevOps/1207")).description ?? "";
    expect(sent).toMatch(/!\[image\.png\]\(https:\/\/dev\.azure\.com\/pretend\/Phoenix\/_apis\/wit\/attachments\/pretend-\d+\?fileName=image\.png\)/);
    expect(sent).not.toContain("/api/attachments/");
    expect(await readAttachmentFile(db, "att_img1")).toBeNull();
  });

  it("come along when Apply creates a new item", async () => {
    await stored("att_img2", "flow.png");
    const saved = await saveDrafts(
      db,
      { author: "me", drafts: [{ op: { kind: "create", target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "Show the flow", description: "![flow.png](/api/attachments/att_img2)" } } }] },
      { now: () => new Date((clock += 1_000)), newId: (prefix: string) => `${prefix}_img_${clock}` },
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
    const created = expectApplied((await applier.apply({ draftIds: [saved.drafts[0]!.id] }))[0]!);
    expect((await item(created.itemId!)).description).toContain("/_apis/wit/attachments/pretend-");
    expect(await readAttachmentFile(db, "att_img2")).toBeNull();
  });

  it("aren't sent to Jira, which has nowhere for them: nothing changes, and the image stays here", async () => {
    await stored("att_img3", "image.png");
    const before = (await item("jira:jira/SHOP-14")).description;
    const result = await edit({ kind: "update", itemId: "jira:jira/SHOP-14", fields: { description: "![image.png](/api/attachments/att_img3)" } });
    expect(result).toMatchObject({ status: "failed", error: "Jira doesn't take images in a description from this app. Take them out of the description and add them under Attachments instead." });
    expect((await item("jira:jira/SHOP-14")).description).toBe(before);
    expect(await readAttachmentFile(db, "att_img3")).not.toBeNull();
  });

  it("that's gone from here stops the change before anything is sent", async () => {
    const before = (await item("ado:azureDevOps/1207")).description;
    const result = await edit({ kind: "update", itemId: "ado:azureDevOps/1207", fields: { description: "![image.png](/api/attachments/att_gone)" } });
    expect(result).toMatchObject({ status: "failed", error: expect.stringContaining("isn't stored here any more") });
    expect((await item("ado:azureDevOps/1207")).description).toBe(before);
  });
});

describe("a new item's files", () => {
  let counter = 0;
  const ids = { now: () => new Date((clock += 1_000)), newId: (prefix: string) => `${prefix}_files_${++counter}` };
  const png = new Uint8Array([137, 80, 78, 71]);
  const stored = (id: string, name: string) => storeAttachmentFile(db, { id, name, contentType: "image/png", content: png, createdAt: new Date(clock) });
  const target = { system: "azure-devops" as const, project: "Phoenix", type: "User Story" };

  it("are attached once Apply creates it, and forgotten here", async () => {
    const files = [await stored("att_1", "flow.png"), await stored("att_2", "spec.png")];
    const saved = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "create", target, fields: { title: "Show the retry" }, attachments: files } }] }, ids);
    if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
    const [result] = await applier.apply({ draftIds: [saved.drafts[0]!.id] });
    const created = expectApplied(result!);
    expect(created.note).toBeUndefined();
    const detail = (await readItemDetail(db, created.itemId!))!;
    expect(detail.attachments.map((one) => one.name)).toEqual(["flow.png", "spec.png"]);
    expect(await readAttachmentFile(db, "att_1")).toBeNull();
    expect(await readAttachmentFile(db, "att_2")).toBeNull();
  });

  it("the tool doesn't take wait on the new item to try again, and the item is still created", async () => {
    const files = [await stored("att_1", "flow.png"), await stored("att_2", "setup.exe")];
    const saved = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "create", target, fields: { title: "Show the retry" }, attachments: files }, reason: "Asked for." }] }, ids);
    if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
    const created = expectApplied((await applier.apply({ draftIds: [saved.drafts[0]!.id] }))[0]!);
    expect(created.note).toBe(
      `Created ${created.itemId}, but the file "setup.exe" wasn't attached. The pretend Azure DevOps doesn't take programs like setup.exe. It waits in the item's details: apply to try again, or discard.`,
    );

    const detail = (await readItemDetail(db, created.itemId!))!;
    expect(detail.attachments.map((one) => one.name)).toEqual(["flow.png"]);
    const waiting = detail.drafts.find((draft) => draft.op?.kind === "add-attachment");
    expect(waiting).toMatchObject({ state: "failed", reason: "Asked for.", error: "The pretend Azure DevOps doesn't take programs like setup.exe.", op: { itemId: created.itemId, file: { id: "att_2" } } });
    // Its file stays here for that, while the one that went is forgotten.
    expect(await readAttachmentFile(db, "att_1")).toBeNull();
    expect(await readAttachmentFile(db, "att_2")).not.toBeNull();
  });
});
