import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { editItemFields, listDrafts } from "./draft-store";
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

const press = async (...args: Parameters<typeof readFieldPress> extends [Db, ...infer Rest] ? Rest : never) => {
  const read = await readFieldPress(db, ...args);
  if (!read.ok) throw new Error(read.error);
  return read.value;
};
const check = async (...args: Parameters<typeof checkFieldValue> extends [Db, ...infer Rest] ? Rest : never) => {
  const checked = await checkFieldValue(db, ...args);
  if (!checked.ok) throw new Error(checked.error);
  return checked.value;
};
const draft = async (itemId: string, fields: Parameters<typeof editItemFields>[2]["fields"]) => {
  const drafted = await editItemFields(db, itemId, { fields }, clock);
  if (!drafted.ok) throw new Error(drafted.error);
};

describe("what a press of a field's agent is told about its item", () => {
  it("is the item, what the field has now, and what it takes", async () => {
    const told = await press("priority", "jira:SHOP-14");
    expect(told.item).toMatchObject({ id: "jira:SHOP-14", type: "Story", state: "To Do", priority: 3, labels: ["cart", "ux"], openDrafts: [] });
    expect(told.now).toBe("Medium");
    expect(told.takes).toEqual({ kind: "choice", options: ["Critical", "High", "Medium", "Low"].map((word) => ({ value: word, label: word })) });
  });

  it("is the item as the details show it, with what's drafted", async () => {
    await draft("jira:SHOP-14", { type: "Bug", state: "In Progress", priority: 1, description: "Customers can't pay." });
    const told = await press("state", "jira:SHOP-14");
    expect(told.item).toMatchObject({ type: "Bug", state: "In Progress", priority: 1, description: "Customers can't pay." });
    // The draft that waits is named, so the model knows which of this isn't in the tool yet.
    expect(told.item.openDrafts).toHaveLength(1);
    expect(told.now).toBe("In Progress");
    expect((await press("priority", "jira:SHOP-14")).now).toBe("Critical");
  });

  it("offers the people, sprints and tags of the item's own tool and project", async () => {
    const assignee = await press("assigneeId", "ado:1232");
    expect(assignee.takes).toMatchObject({ kind: "choice", none: "nobody" });
    expect(assignee.now).toBe("nobody");
    const sprint = await press("sprintId", "ado:1232");
    expect(sprint.now).toBe("Sprint 12");
    // The item's own sprint comes with its days, for a field whose task goes by them.
    expect((await press("endDate", "ado:1232")).sprint).toBe("Sprint 12 (runs now, 2026-02-02 to 2026-02-13)");
    expect((await press("endDate", "jira:SHOP-14")).sprint).toBeUndefined();
    // The seed has one that runs and one that's finished: only the one that runs is a choice.
    expect(sprint.takes.kind === "choice" && sprint.takes.options.map((option) => option.value)).toEqual(["ado:Phoenix\\Sprint 12"]);
    const labels = await press("labels", "ado:1232");
    expect(labels.takes.kind === "tags" && labels.takes.inUse.slice(0, 2)).toEqual(["payments", "checkout"]);
    expect(await press("parentId", "ado:1232")).toMatchObject({ takes: { kind: "item", kinds: ["feature"] }, now: "ado:101" });
  });

  it("has nothing to say about an item that isn't in a tool, or isn't there", async () => {
    expect(await readFieldPress(db, "priority", "new:dft_1")).toEqual({ ok: false, status: 409, error: "That's a draft item, which isn't in a tool yet. Priority's agent suggests for items that are: apply its draft first." });
    expect(await readFieldPress(db, "priority", "jira:SHOP-999")).toEqual({ ok: false, status: 404, error: "There's no item jira:SHOP-999, so Priority's agent has nothing to look at. Open the item again." });
    expect(await checkFieldValue(db, "priority", "jira:SHOP-999", "High")).toMatchObject({ ok: false, status: 404 });
  });
});

describe("the check of the value a field's agent answered with", () => {
  it("gives what Use would draft, and drafts nothing itself", async () => {
    expect(await check("priority", "jira:SHOP-14", "High")).toEqual({ ok: true, fields: { priority: 2 }, shown: "High", same: false });
    expect(await check("assigneeId", "jira:SHOP-14", "daan@example.com")).toEqual({ ok: true, fields: { assigneeId: "daan@example.com" }, shown: "Daan Bakker", same: false });
    expect(await check("labels", "jira:SHOP-14", ["Coupons", "gifts"])).toEqual({ ok: true, fields: { labels: ["cart", "ux", "coupons", "gifts"] }, shown: "coupons, gifts (new)", same: false });
    expect((await listDrafts(db, {})).drafts).toEqual([]);
  });

  it("says when the field has the value already", async () => {
    expect(await check("priority", "jira:SHOP-14", "Medium")).toMatchObject({ ok: true, same: true });
    // What's drafted counts as what it has.
    await draft("jira:SHOP-14", { priority: 1 });
    expect(await check("priority", "jira:SHOP-14", "Critical")).toMatchObject({ ok: true, same: true });
    expect(await check("priority", "jira:SHOP-14", "Medium")).toMatchObject({ ok: true, same: false });
  });

  it("checks a state against the type that's drafted, as a choice of mine is", async () => {
    await draft("ado:1232", { type: "Bug", state: "New" });
    expect(await check("state", "ado:1232", "Active")).toEqual({ ok: true, fields: { state: "Active" }, shown: "Active", same: false });
    expect(await check("state", "jira:SHOP-14", "Active")).toEqual({ ok: false, problem: `"Active" isn't a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.` });
  });

  it("refuses what the draft's own check refuses, in its words", async () => {
    // SHOP-14 starts on 2 February: an end before that can't be drafted.
    const early = await check("endDate", "jira:SHOP-14", "2026-01-20");
    expect(early).toMatchObject({ ok: false });
    expect(!early.ok && early.problem).toContain("start date");
    expect(await check("endDate", "jira:SHOP-14", "2026-03-01")).toMatchObject({ ok: true, fields: { endDate: "2026-03-01" }, shown: "1 Mar 2026" });
  });

  it("takes a parent of a kind the item may sit under, and says why another can't be one", async () => {
    expect(await check("parentId", "jira:SHOP-25", "jira:SHOP-26")).toEqual({ ok: true, fields: { parentId: "jira:SHOP-26" }, shown: "SHOP-26 Payment platform improvements", same: false });
    expect(await check("parentId", "jira:SHOP-25", "jira:SHOP-14")).toEqual({ ok: false, problem: "SHOP-14 is Story. A Bug can only go under an Epic." });
    expect(await check("parentId", "jira:SHOP-25", "jira:SHOP-404")).toMatchObject({ ok: false });
    // In Phoenix a story goes under a Feature, though some sit under an Epic there today.
    expect(await check("parentId", "ado:1224", "ado:101")).toEqual({ ok: false, problem: "#101 is Epic. A User Story can only go under a Feature." });
    expect(await check("parentId", "ado:1224", "ado:140")).toMatchObject({ ok: true, fields: { parentId: "ado:140" } });
  });
});
