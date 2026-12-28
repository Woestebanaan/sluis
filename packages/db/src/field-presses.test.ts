import type { FieldPressSubject, SuggestedField, UnsavedItem } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { editItemFields, listDrafts, saveDrafts } from "./draft-store";
import { checkFieldValue, readFieldPress } from "./field-presses";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;
let ids = 0;
const clock = { now: () => new Date("2026-02-04T09:00:00.000Z"), newId: (prefix: string) => `${prefix}_test${(ids += 1)}` };

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  ids = 0;
});

afterEach(async () => {
  await close();
});

/** An item by its id, or one that isn't saved yet. */
const subjectOf = (item: string | UnsavedItem): FieldPressSubject => (typeof item === "string" ? { itemId: item } : { newItem: item });
const press = async (field: SuggestedField, item: string | UnsavedItem) => {
  const read = await readFieldPress(db, field, subjectOf(item));
  if (!read.ok) throw new Error(read.error);
  return read.value;
};
const check = async (field: SuggestedField, item: string | UnsavedItem, value: unknown) => {
  const checked = await checkFieldValue(db, field, subjectOf(item), value);
  if (!checked.ok) throw new Error(checked.error);
  return checked.value;
};
const draft = async (itemId: string, fields: Parameters<typeof editItemFields>[2]["fields"]) => {
  const drafted = await editItemFields(db, itemId, { fields }, clock);
  if (!drafted.ok) throw new Error(drafted.error);
};

describe("what a press of a field's agent is told about its item", () => {
  it("is the item, what the field has now, and what it takes", async () => {
    const told = await press("priority", "jira:jira/SHOP-14");
    expect(told.item).toMatchObject({ id: "jira:jira/SHOP-14", type: "Story", state: "To Do", priority: 3, labels: ["cart", "ux"], openDrafts: [] });
    expect(told.now).toBe("Medium");
    expect(told.takes).toEqual({ kind: "choice", options: ["Critical", "High", "Medium", "Low"].map((word) => ({ value: word, label: word })) });
  });

  it("is the item as the details show it, with what's drafted", async () => {
    await draft("jira:jira/SHOP-14", { type: "Bug", state: "In Progress", priority: 1, description: "Customers can't pay." });
    const told = await press("state", "jira:jira/SHOP-14");
    expect(told.item).toMatchObject({ type: "Bug", state: "In Progress", priority: 1, description: "Customers can't pay." });
    // The draft that waits is named, so the model knows which of this isn't in the tool yet.
    expect(told.item.openDrafts).toHaveLength(1);
    expect(told.now).toBe("In Progress");
    expect((await press("priority", "jira:jira/SHOP-14")).now).toBe("Critical");
  });

  it("offers the people, sprints and tags of the item's own tool and project", async () => {
    const assignee = await press("assigneeId", "ado:azureDevOps/1232");
    expect(assignee.takes).toMatchObject({ kind: "choice", none: "nobody" });
    expect(assignee.now).toBe("nobody");
    const sprint = await press("sprintId", "ado:azureDevOps/1232");
    expect(sprint.now).toBe("Sprint 12");
    // The item's own sprint comes with its days, for a field whose task goes by them.
    expect((await press("endDate", "ado:azureDevOps/1232")).sprint).toBe("Sprint 12 (runs now, 2026-02-02 to 2026-02-13)");
    expect((await press("endDate", "jira:jira/SHOP-14")).sprint).toBeUndefined();
    // The seed has one that runs and one that's finished: only the one that runs is a choice.
    expect(sprint.takes.kind === "choice" && sprint.takes.options.map((option) => option.value)).toEqual(["ado:azureDevOps/Phoenix\\Sprint 12"]);
    const labels = await press("labels", "ado:azureDevOps/1232");
    expect(labels.takes.kind === "tags" && labels.takes.inUse.slice(0, 2)).toEqual(["payments", "checkout"]);
    expect(await press("parentId", "ado:azureDevOps/1232")).toMatchObject({ takes: { kind: "item", kinds: ["feature"] }, now: "ado:azureDevOps/101" });
  });

  it("has nothing to say about an item that isn't there", async () => {
    expect(await readFieldPress(db, "priority", { itemId: "new:dft_1" })).toEqual({ ok: false, status: 404, error: "That draft item is gone: its draft was applied or discarded, so Priority's agent has nothing to look at. Open the item again." });
    expect(await readFieldPress(db, "priority", { itemId: "jira:jira/SHOP-999" })).toEqual({ ok: false, status: 404, error: "There's no item jira:jira/SHOP-999, so Priority's agent has nothing to look at. Open the item again." });
    expect(await checkFieldValue(db, "priority", { itemId: "jira:jira/SHOP-999" }, "High")).toMatchObject({ ok: false, status: 404 });
  });
});

describe("the check of the value a field's agent answered with", () => {
  it("gives what Use would draft, and drafts nothing itself", async () => {
    expect(await check("priority", "jira:jira/SHOP-14", "High")).toEqual({ ok: true, fields: { priority: 2 }, shown: "High", same: false });
    expect(await check("assigneeId", "jira:jira/SHOP-14", "daan@example.com")).toEqual({ ok: true, fields: { assigneeId: "daan@example.com" }, shown: "Daan Bakker", same: false });
    expect(await check("labels", "jira:jira/SHOP-14", ["Coupons", "gifts"])).toEqual({ ok: true, fields: { labels: ["cart", "ux", "coupons", "gifts"] }, shown: "coupons, gifts (new)", same: false });
    expect((await listDrafts(db, {})).drafts).toEqual([]);
  });

  it("says when the field has the value already", async () => {
    expect(await check("priority", "jira:jira/SHOP-14", "Medium")).toMatchObject({ ok: true, same: true });
    // What's drafted counts as what it has.
    await draft("jira:jira/SHOP-14", { priority: 1 });
    expect(await check("priority", "jira:jira/SHOP-14", "Critical")).toMatchObject({ ok: true, same: true });
    expect(await check("priority", "jira:jira/SHOP-14", "Medium")).toMatchObject({ ok: true, same: false });
  });

  it("checks a state against the type that's drafted, as a choice of mine is", async () => {
    await draft("ado:azureDevOps/1232", { type: "Bug", state: "New" });
    expect(await check("state", "ado:azureDevOps/1232", "Active")).toEqual({ ok: true, fields: { state: "Active" }, shown: "Active", same: false });
    expect(await check("state", "jira:jira/SHOP-14", "Active")).toEqual({ ok: false, problem: `"Active" isn't a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.` });
  });

  it("refuses what the draft's own check refuses, in its words", async () => {
    // SHOP-14 starts on 2 February: an end before that can't be drafted.
    const early = await check("endDate", "jira:jira/SHOP-14", "2026-01-20");
    expect(early).toMatchObject({ ok: false });
    expect(!early.ok && early.problem).toContain("start date");
    expect(await check("endDate", "jira:jira/SHOP-14", "2026-03-01")).toMatchObject({ ok: true, fields: { endDate: "2026-03-01" }, shown: "1 Mar 2026" });
  });

  it("takes a parent of a kind the item may sit under, and says why another can't be one", async () => {
    expect(await check("parentId", "jira:jira/SHOP-25", "jira:jira/SHOP-26")).toEqual({ ok: true, fields: { parentId: "jira:jira/SHOP-26" }, shown: "SHOP-26 Payment platform improvements", same: false });
    expect(await check("parentId", "jira:jira/SHOP-25", "jira:jira/SHOP-14")).toEqual({ ok: false, problem: "SHOP-14 is Story. A Bug can only go under an Epic." });
    expect(await check("parentId", "jira:jira/SHOP-25", "jira:jira/SHOP-404")).toMatchObject({ ok: false });
    // In Phoenix a story goes under a Feature, though some sit under an Epic there today.
    expect(await check("parentId", "ado:azureDevOps/1224", "ado:azureDevOps/101")).toEqual({ ok: false, problem: "#101 is Epic. A User Story can only go under a Feature." });
    expect(await check("parentId", "ado:azureDevOps/1224", "ado:azureDevOps/140")).toMatchObject({ ok: true, fields: { parentId: "ado:azureDevOps/140" } });
  });
});

describe("a press at an item that isn't in a tool yet", () => {
  /** A draft item, as New item saves one. */
  const draftItem = async (target: UnsavedItem["target"], fields: UnsavedItem["fields"] & { title: string }) => {
    const saved = await saveDrafts(db, { author: "me", drafts: [{ op: { kind: "create", target, fields } }] }, clock);
    if (!saved.ok) throw new Error(saved.problems.map((problem) => problem.message).join(" "));
    const op = saved.drafts[0]?.op;
    if (op?.kind !== "create") throw new Error("No draft item was made.");
    return op.tempId;
  };
  const STORY = { system: "jira", project: "SHOP", type: "Story" } as const;

  it("is told a draft item as its details show it, and that it's new", async () => {
    const id = await draftItem(STORY, { title: "Gift cards at checkout", description: "Customers can pay with a gift card.", priority: 2, parentId: "jira:jira/SHOP-1" });
    const told = await press("priority", id);
    expect(told.item).toMatchObject({ id, title: "Gift cards at checkout", type: "Story", project: "SHOP", priority: 2, parentId: "jira:jira/SHOP-1", description: "Customers can pay with a gift card." });
    expect(told.now).toBe("High");
    expect(told.isNew).toBe(true);
    expect((await press("state", id)).takes).toMatchObject({ kind: "choice", options: [{ value: "To Do" }, { value: "In Progress" }, { value: "In Review" }, { value: "Done" }] });
    expect(await press("parentId", id)).toMatchObject({ takes: { kind: "item", kinds: ["epic"] }, now: "jira:jira/SHOP-1" });
    // An item in a tool isn't new.
    expect((await press("priority", "jira:jira/SHOP-14")).isNew).toBeUndefined();
  });

  it("checks a value for a draft item as its draft would hold it, and changes nothing", async () => {
    const id = await draftItem(STORY, { title: "Gift cards at checkout", description: "Customers can pay with a gift card." });
    const before = JSON.stringify((await listDrafts(db, {})).drafts);
    expect(await check("priority", id, "High")).toEqual({ ok: true, fields: { priority: 2 }, shown: "High", same: false });
    expect(await check("parentId", id, "jira:jira/SHOP-26")).toMatchObject({ ok: true, fields: { parentId: "jira:jira/SHOP-26" } });
    // What a draft can't hold is said in the draft's own words: a parent of the other tool, an end before the start.
    expect(await check("parentId", id, "ado:azureDevOps/100")).toMatchObject({ ok: false });
    const dated = await draftItem(STORY, { title: "Dated", startDate: "2026-03-10" });
    const early = await check("endDate", dated, "2026-03-01");
    expect(early).toMatchObject({ ok: false });
    expect(await check("endDate", dated, "2026-03-20")).toMatchObject({ ok: true, fields: { endDate: "2026-03-20" } });
    expect(JSON.stringify((await listDrafts(db, {})).drafts.filter((draft) => draft.id !== dated.slice(4)))).toBe(before);
  });

  it("suggests a new item's type without a state: its type is where its draft makes it", async () => {
    const id = await draftItem(STORY, { title: "Coupons are taken twice", state: "In Review" });
    expect(await check("type", id, "Bug")).toEqual({ ok: true, fields: { type: "Bug" }, shown: "Bug", same: false });
    expect(await check("type", id, "Story")).toMatchObject({ ok: true, same: true });
    expect(await check("type", id, "Incident")).toMatchObject({ ok: false });
  });

  it("is told an item the New item dialog still holds, by where it would go and what's typed", async () => {
    const unsaved: UnsavedItem = { target: STORY, fields: { title: "Gift cards at checkout", description: "Customers can pay with a gift card." } };
    const told = await press("parentId", unsaved);
    expect(told.item).toMatchObject({ id: "new:unsaved", title: "Gift cards at checkout", type: "Story", project: "SHOP", description: "Customers can pay with a gift card.", openDrafts: [] });
    expect(told).toMatchObject({ takes: { kind: "item", kinds: ["epic"] }, now: "none", isNew: true });
    // Without a title yet, it's said as that.
    expect((await press("parentId", { target: STORY, fields: { description: "Customers can pay with a gift card." } })).item.title).toBe("(no title yet)");
    // In Azure DevOps a story goes under a Feature.
    expect((await press("parentId", { target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "Pay later" } })).takes).toEqual({ kind: "item", kinds: ["feature"] });
    // Nothing was stored for it.
    expect((await listDrafts(db, {})).drafts).toEqual([]);
  });

  it("checks a parent for an item that isn't saved yet, and stores nothing", async () => {
    const unsaved: UnsavedItem = { target: STORY, fields: { title: "Gift cards at checkout" } };
    expect(await check("parentId", unsaved, "jira:jira/SHOP-1")).toEqual({ ok: true, fields: { parentId: "jira:jira/SHOP-1" }, shown: "SHOP-1 Checkout redesign", same: false });
    expect(await check("parentId", { ...unsaved, fields: { ...unsaved.fields, parentId: "jira:jira/SHOP-1" } }, "jira:jira/SHOP-1")).toMatchObject({ ok: true, same: true });
    expect(await check("parentId", unsaved, "jira:jira/SHOP-14")).toEqual({ ok: false, problem: "SHOP-14 is Story. A Story can only go under an Epic." });
    expect(await check("parentId", unsaved, "ado:azureDevOps/101")).toMatchObject({ ok: false });
    expect((await listDrafts(db, {})).drafts).toEqual([]);
  });

  it("says what stands in the way, in words", async () => {
    expect(await readFieldPress(db, "parentId", { newItem: { target: { system: "jira", project: "SHOP", type: "Incident" }, fields: { title: "x" } } })).toEqual({
      ok: false,
      status: 409,
      error: "There's no Incident in SHOP to make this item as, so Parent's agent has nothing to go by. Sync, or choose another type.",
    });
    // What's wrong with it apart from the field that's asked about is said first.
    const wrong = await readFieldPress(db, "priority", { newItem: { target: STORY, fields: { title: "x", parentId: "ado:azureDevOps/101" } } });
    expect(wrong).toMatchObject({ ok: false, status: 409 });
    expect(!wrong.ok && wrong.error).toContain("Priority's agent can suggest once that's put right.");
    // The field that's asked about may be what's wrong: its agent is there to put it right.
    expect(await readFieldPress(db, "parentId", { newItem: { target: STORY, fields: { title: "x", parentId: "ado:azureDevOps/101" } } })).toMatchObject({ ok: true });
  });
});
