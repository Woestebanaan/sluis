import type { TreeCard } from "@planner/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { revealInTree } from "./graph";
import { readCriticalPath } from "./plan";
import { draftBatches, drafts } from "./schema";
import { runQuery } from "./query";
import { seedSampleData } from "./seed";
import { createTestDb, readTreeLevel } from "./test-support";

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});
afterAll(async () => {
  await close();
});

const idOf = (card: TreeCard) => (card.kind === "item" ? card.item.id : card.group.id);
const itemCard = (cards: readonly TreeCard[], id: string) => {
  const card = cards.find((other) => idOf(other) === id);
  if (card?.kind !== "item") throw new Error(`No item card ${id}`);
  return card;
};

describe("planned items", () => {
  it("are the ones with a date of their own, or a sprint that has dates", async () => {
    const { items } = await runQuery(db, { planned: true });
    expect(items.map((item) => item.id).sort()).toEqual(
      ["ado:azureDevOps/101", "ado:azureDevOps/1207", "ado:azureDevOps/1211", "ado:azureDevOps/1215", "ado:azureDevOps/1220", "ado:azureDevOps/1230", "ado:azureDevOps/1232", "ado:azureDevOps/140", "jira:jira/SHOP-1", "jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-21"].sort(),
    );
    // #1232 has no dates: its sprint's days come with it.
    expect(items.find((item) => item.id === "ado:azureDevOps/1232")?.sprint).toEqual({ id: "ado:azureDevOps/Phoenix\\Sprint 12", name: "Sprint 12", start: "2026-02-02", end: "2026-02-13" });
  });

  it("show in the tree under their real parents, a parent without dates dimmed", async () => {
    const top = await readTreeLevel(db, { query: { planned: true }, parent: null, spans: true });
    expect(top.cards.map(idOf)).toEqual(["jira:jira/SHOP-1", "ado:azureDevOps/100", "ado:azureDevOps/101"]);
    expect(itemCard(top.cards, "ado:azureDevOps/100").matches).toBe(false);
    expect(itemCard(top.cards, "ado:azureDevOps/101").matches).toBe(true);
    const under = await readTreeLevel(db, { query: { planned: true }, parent: "jira:jira/SHOP-1", spans: true });
    expect(under.cards.map(idOf).sort()).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-21"]);
  });
});

describe("the span of planned work below a card", () => {
  it("is the earliest start and the latest end below it, sprints and single dates counted", async () => {
    const top = await readTreeLevel(db, { parent: null, spans: true });
    // SHOP-15 starts first; SHOP-14 ends last (SHOP-21 has only an end, before that).
    expect(itemCard(top.cards, "jira:jira/SHOP-1").below).toEqual({ start: "2026-01-19", end: "2026-02-13" });
    // #1215 starts first, #1211 ends last; #1232 counts by its sprint.
    expect(itemCard(top.cards, "ado:azureDevOps/101").below).toEqual({ start: "2026-01-26", end: "2026-03-06" });
    // Two levels down: #140 has only a start, #1230 under it ends last.
    expect(itemCard(top.cards, "ado:azureDevOps/100").below).toEqual({ start: "2026-01-12", end: "2026-02-27" });
    // Nothing planned below.
    expect(itemCard(top.cards, "jira:jira/SHOP-26").below).toBeUndefined();
  });

  it("counts only what the filters show", async () => {
    const top = await readTreeLevel(db, { query: { text: "refund" }, parent: null, spans: true });
    expect(itemCard(top.cards, "ado:azureDevOps/101").below).toEqual({ start: "2026-02-23", end: "2026-03-06" });
  });

  it("is left out unless asked for, and comes with the levels that open at an item", async () => {
    const plain = await readTreeLevel(db, { parent: null });
    expect(itemCard(plain.cards, "ado:azureDevOps/101").below).toBeUndefined();
    const reveal = await revealInTree(db, { id: "ado:azureDevOps/1207", spans: true });
    expect(itemCard(reveal!.levels[0]!.cards, "ado:azureDevOps/101").below).toEqual({ start: "2026-01-26", end: "2026-03-06" });
  });
});

describe("the critical path", () => {
  it("ends at the linked item that ends last; a weekend is room in calendar days", async () => {
    const result = await readCriticalPath(db, {});
    // Five blocking links join eight planned items, the cross-tool one this app keeps among them.
    expect(result.linked).toBe(8);
    expect(result.end).toBe("ado:azureDevOps/1211");
    expect(result.days).toBe("calendar");
    // #1220 ends on a Friday and #1211 starts on the Monday: two days of room.
    expect(result.path).toEqual([]);
    expect(result.rooms).toEqual({ "ado:azureDevOps/1211": 0, "ado:azureDevOps/1220": 2 });
    expect(result.limited).toBe(false);
  });

  it("in working days that weekend is no room, so the chain is critical", async () => {
    const result = await readCriticalPath(db, { days: "working" });
    expect(result.path).toEqual([
      { id: "ado:azureDevOps/1220", title: "Upgrade the payment SDK to version 5", start: "2026-02-09", end: "2026-02-20", room: 0 },
      { id: "ado:azureDevOps/1211", title: "Refund API for partial refunds", start: "2026-02-23", end: "2026-03-06", room: 0 },
    ]);
    expect(result.links).toEqual([{ from: "ado:azureDevOps/1220", to: "ado:azureDevOps/1211", room: 0 }]);
  });

  it("ends at the item asked for: #1207 started before its blocker ends", async () => {
    const result = await readCriticalPath(db, { end: "ado:azureDevOps/1207" });
    expect(result.end).toBe("ado:azureDevOps/1207");
    expect(result.path.map((step) => [step.id, step.room])).toEqual([
      ["ado:azureDevOps/1215", -5],
      ["ado:azureDevOps/1207", 0],
    ]);
  });

  it("follows a link this app keeps between the tools, with an end date alone", async () => {
    // SHOP-21 has only an end, 6 February; #1220 that blocks it ends two weeks later.
    const result = await readCriticalPath(db, { end: "jira:jira/SHOP-21" });
    expect(result.path.map((step) => [step.id, step.room])).toEqual([
      ["ado:azureDevOps/1220", -15],
      ["jira:jira/SHOP-21", 0],
    ]);
  });

  it("counts only items the filters match", async () => {
    const jira = await readCriticalPath(db, { query: { sources: ["jira"] } });
    expect(jira.linked).toBe(2);
    expect(jira.end).toBe("jira:jira/SHOP-14");
    // SHOP-15 ends on a Friday, SHOP-14 starts on the Monday.
    expect(jira.rooms).toEqual({ "jira:jira/SHOP-14": 0, "jira:jira/SHOP-15": 2 });
    expect((await readCriticalPath(db, { query: { kinds: ["epic"] } })).linked).toBe(0);
  });
});

describe("with drafts shown", () => {
  // Last, on the shared database: #1220's end moves two days, onto the Sunday before #1211 starts.
  it("a drafted date is the bar's date, with the tool's own beside it, and the critical path counts it", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me" });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1220", fields: { endDate: "2026-02-22" } } });

    const under = await readTreeLevel(db, { query: { planned: true, includeDrafts: true }, parent: "ado:azureDevOps/101", spans: true });
    const card = itemCard(under.cards, "ado:azureDevOps/1220");
    expect(card.item).toMatchObject({ startDate: "2026-02-09", endDate: "2026-02-22" });
    expect(card.was).toEqual({ startDate: "2026-02-09", endDate: "2026-02-20" });
    // Another draft's item, or drafts off, or no spans: no old place.
    expect(itemCard(under.cards, "ado:azureDevOps/1211").was).toBeUndefined();
    expect(itemCard((await readTreeLevel(db, { query: { planned: true }, parent: "ado:azureDevOps/101", spans: true })).cards, "ado:azureDevOps/1220")).toMatchObject({ item: { endDate: "2026-02-20" } });
    expect(itemCard((await readTreeLevel(db, { query: { planned: true, includeDrafts: true }, parent: "ado:azureDevOps/101" })).cards, "ado:azureDevOps/1220").was).toBeUndefined();

    const drafted = await readCriticalPath(db, { query: { includeDrafts: true } });
    expect(drafted.path.map((step) => [step.id, step.end, step.room])).toEqual([
      ["ado:azureDevOps/1220", "2026-02-22", 0],
      ["ado:azureDevOps/1211", "2026-03-06", 0],
    ]);
    expect((await readCriticalPath(db, {})).path).toEqual([]);
  });
});
