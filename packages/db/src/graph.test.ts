import { buildTree, TREE_PAGE, type TreeCard, type TreeLevel, type TreeLevelRequest, type Where } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { readTreeLevel, readTreeLevels, readTreeLinks, revealInTree, searchTreeItems, TreeCursorError } from "./graph";
import { draftBatches, drafts, workItems } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});
afterEach(async () => {
  await close();
});

const NOW = new Date("2026-11-10T08:00:00Z");
const cardId = (card: TreeCard) => (card.kind === "item" ? card.item.id : card.group.id);

/** Every page of a level. */
async function wholeLevel(request: TreeLevelRequest): Promise<TreeCard[]> {
  const cards: TreeCard[] = [];
  let page: TreeLevel = await readTreeLevel(db, request);
  cards.push(...page.cards);
  while (page.next) {
    page = await readTreeLevel(db, { ...request, after: page.next });
    cards.push(...page.cards);
  }
  return cards;
}

/** Items with nothing but a title and a kind, in Jira project BULK, without a parent unless given. */
async function addJira(count: number, kind: "epic" | "bug", from = 1) {
  await db.insert(workItems).values(
    Array.from({ length: count }, (_, i) => {
      const n = from + i;
      return {
        id: `jira:BULK-${n}`,
        source: "jira" as const,
        project: "BULK",
        externalId: `BULK-${n}`,
        url: `https://example.atlassian.net/browse/BULK-${n}`,
        kind,
        type: kind === "epic" ? "Epic" : "Bug",
        title: `Bulk ${kind} ${String(n).padStart(3, "0")}`,
        status: "todo" as const,
        state: "To Do",
        rank: `0|z${String(n).padStart(5, "0")}:`,
        createdAt: NOW,
        updatedAt: NOW,
        revision: "1",
      };
    }),
  );
}

/** GitHub issues with nothing but a title and a kind, in the project acme/1, without a parent. */
async function addGithub(count: number, kind: "epic" | "bug", from = 1) {
  await db.insert(workItems).values(
    Array.from({ length: count }, (_, i) => {
      const n = from + i;
      return {
        id: `gh:acme/shop#${n}`,
        source: "github" as const,
        project: "acme/1",
        externalId: `acme/shop#${n}`,
        url: `https://github.com/acme/shop/issues/${n}`,
        kind,
        type: kind === "epic" ? "Epic" : "Bug",
        title: `GitHub ${kind} ${String(n).padStart(3, "0")}`,
        status: "todo" as const,
        state: "Todo",
        rank: String(n).padStart(6, "0"),
        createdAt: NOW,
        updatedAt: NOW,
        revision: "1",
      };
    }),
  );
}

describe("the graph a level at a time", () => {
  it("has the same tree as buildTree, level by level, in the same order", async () => {
    const tree = buildTree(sampleItems);
    const walk = async (parent: string | null): Promise<void> => {
      const cards = await wholeLevel({ parent });
      const expected = parent === null ? tree.roots : (tree.children.get(parent) ?? []);
      expect(cards.map(cardId), `children of ${parent}`).toEqual(expected);
      for (const card of cards) {
        const id = cardId(card);
        expect(card.childCount, `child count of ${id}`).toBe(tree.children.get(id)?.length ?? 0);
        if (card.kind === "group") expect(card.group).toEqual(tree.groups.get(id));
        if (card.childCount > 0) await walk(id);
      }
    };
    await walk(null);
  });

  it("says how many children each card has, and how many are done", async () => {
    const [epic] = (await wholeLevel({ parent: null })).filter((card) => cardId(card) === "jira:SHOP-1");
    const children = sampleItems.filter((item) => item.parentId === "jira:SHOP-1");
    expect(epic).toMatchObject({ kind: "item", matches: true, childCount: children.length, childTotal: children.length, rollup: { done: children.filter((c) => c.status === "done").length, total: children.length } });
  });

  it("leaves done items and what's under them out with Hide done", async () => {
    const cards = await wholeLevel({ parent: "jira:SHOP-1", hideDone: true });
    expect(cards.map(cardId)).not.toContain("jira:SHOP-9");
    expect(cards.every((card) => card.kind === "item" && card.item.status !== "done")).toBe(true);
    const [epic] = (await wholeLevel({ parent: null, hideDone: true })).filter((card) => cardId(card) === "jira:SHOP-1");
    expect(epic?.childCount).toBe(cards.length);
  });

  it("pages through a level with offsets, totals and a cursor that ends", async () => {
    await addJira(120, "bug");
    const first = await readTreeLevel(db, { parent: "group:jira:bug" });
    expect(first).toMatchObject({ offset: 0, filtered: false });
    expect(first.cards).toHaveLength(TREE_PAGE);
    const total = first.total;
    const second = await readTreeLevel(db, { parent: "group:jira:bug", after: first.next! });
    expect(second).toMatchObject({ offset: TREE_PAGE, total });
    const all = await wholeLevel({ parent: "group:jira:bug" });
    expect(all).toHaveLength(total);
    expect(new Set(all.map(cardId)).size).toBe(total);
    await expect(readTreeLevel(db, { parent: null, after: "nonsense" })).rejects.toBeInstanceOf(TreeCursorError);
  });

  it("puts each tool's groups after its last top-level item, also across pages", async () => {
    await addJira(70, "epic");
    const cards = await wholeLevel({ parent: null });
    const ids = cards.map(cardId);
    const lastJiraItem = ids.findLastIndex((id) => id.startsWith("jira:"));
    const jiraGroups = ids.flatMap((id, i) => (id.startsWith("group:jira:") ? [i] : []));
    const firstAdo = ids.findIndex((id) => id.startsWith("ado:"));
    expect(jiraGroups.length).toBeGreaterThan(0);
    expect(jiraGroups.every((i) => i > lastJiraItem && i < firstAdo)).toBe(true);
    expect(ids.at(-1)!.startsWith("group:azure-devops:")).toBe(true);
    const first = await readTreeLevel(db, { parent: null });
    expect(first.total).toBe(cards.length);
  });

  it("gives a third tool's items and groups a place of their own, after Azure DevOps' (PLAN.md M34)", async () => {
    await addJira(70, "epic");
    await addGithub(60, "epic");
    await addGithub(3, "bug", 61);
    const cards = await wholeLevel({ parent: null });
    // Each stretch of the top level: a tool's items, then its groups, the tools in their order.
    const stretches = cards.map((card) => (card.kind === "item" ? `${card.item.source.system} items` : `${card.group.system} groups`));
    expect(stretches.filter((stretch, i) => stretch !== stretches[i - 1])).toEqual(["jira items", "jira groups", "azure-devops items", "azure-devops groups", "github items", "github groups"]);
    expect(cards.filter((card) => card.kind === "item" && card.item.source.system === "github")).toHaveLength(60);
    expect(cards.map(cardId).filter((id) => id.startsWith("group:github:"))).toEqual(["group:github:bug"]);
    expect((await readTreeLevel(db, { parent: null })).total).toBe(cards.length);

    // Opened at a GitHub item, the top level starts where that item sits: after the other tools' items and their groups.
    const reveal = (await revealInTree(db, { id: "gh:acme/shop#40" }))!;
    const top = reveal.levels[0]!;
    expect(cardId(top.cards[0]!)).toBe("gh:acme/shop#40");
    expect(top.offset).toBe(cards.findIndex((card) => cardId(card) === "gh:acme/shop#40"));
    expect(top.cards.map(cardId)).toEqual(cards.slice(top.offset, top.offset + top.cards.length).map(cardId));

    // And at one of its bugs without a parent: the page that holds the bug's group, GitHub's last.
    const bug = (await revealInTree(db, { id: "gh:acme/shop#62" }))!;
    expect(bug.path).toEqual(["group:github:bug"]);
    expect(bug.levels[0]!.cards.map(cardId)).toContain("group:github:bug");
  });

  it("with filters, shows matches under their real parents, and dims parents that only hold matches", async () => {
    const query = { kinds: ["task" as const] };
    const tasks = sampleItems.filter((item) => item.kind === "task" && item.status !== "removed");
    const top = await wholeLevel({ parent: null, query });
    expect(top.every((card) => card.kind === "group" || !card.matches || card.item.kind === "task")).toBe(true);
    const shop1 = top.find((card) => cardId(card) === "jira:SHOP-1");
    expect(shop1).toMatchObject({ kind: "item", matches: false });
    const under = await wholeLevel({ parent: "jira:SHOP-1", query });
    // Children of the epic that are tasks or have one below.
    expect(under.map(cardId)).toContain("jira:SHOP-21");
    expect(shop1?.childCount).toBe(under.length);
    expect(shop1?.childTotal).toBe(sampleItems.filter((item) => item.parentId === "jira:SHOP-1" && item.status !== "removed").length);
    for (const card of under) expect(card.kind === "item" && (card.matches ? card.item.kind === "task" : card.childCount > 0)).toBe(true);
    // Every task shows somewhere.
    const seen = new Set<string>();
    const walk = async (parent: string | null) => {
      for (const card of await wholeLevel({ parent, query })) {
        seen.add(cardId(card));
        if (card.childCount > 0) await walk(cardId(card));
      }
    };
    await walk(null);
    for (const task of tasks) expect(seen.has(task.id), task.id).toBe(true);
  });

  it("with filters, shows an exception anyway, marked, under its real parents", async () => {
    const hidden = { kinds: ["bug" as const] };
    expect(await revealInTree(db, { id: "jira:SHOP-14", query: hidden })).toMatchObject({ hidden: "filters" });
    const query = { ...hidden, also: { ids: ["jira:SHOP-14"] } };
    const found = await revealInTree(db, { id: "jira:SHOP-14", query });
    expect(found).toMatchObject({ hidden: null, path: ["jira:SHOP-1"] });
    // Its parent is there for it, dimmed, and counts it; the item says it's an exception.
    const top = await wholeLevel({ parent: null, query });
    const epic = top.find((card) => cardId(card) === "jira:SHOP-1")!;
    expect(epic).toMatchObject({ kind: "item", matches: false, childCount: 1 });
    expect("also" in epic).toBe(false);
    const under = await wholeLevel({ parent: "jira:SHOP-1", query });
    expect(under.map(cardId)).toEqual(["jira:SHOP-14"]);
    expect(under[0]).toMatchObject({ kind: "item", matches: false, also: true });
    // A bug still shows as a match, and an item that passes the filters and is an exception too is a plain match, counted once.
    const both = await wholeLevel({ parent: "ado:140", query: { ...hidden, also: { ids: ["ado:1216"] } } });
    expect(both.map(cardId)).toEqual(["ado:1216"]);
    expect(both[0]).toMatchObject({ matches: true });
    expect("also" in both[0]!).toBe(false);
    const feature = (await wholeLevel({ parent: "ado:100", query: { ...hidden, also: { ids: ["ado:1216"] } } })).find((card) => cardId(card) === "ado:140");
    expect(feature).toMatchObject({ childCount: 1 });
  });

  it("with filters, says how many children a card has in all, and shows them all once they're exceptions", async () => {
    const hidden = { kinds: ["bug" as const] };
    const children = sampleItems.filter((item) => item.parentId === "jira:SHOP-1" && item.status !== "removed");
    // Nothing under the epic is a bug, so the epic isn't there at all.
    expect((await wholeLevel({ parent: null, query: hidden })).map(cardId)).not.toContain("jira:SHOP-1");
    // Shown as an exception, it says "0 of 5".
    const shown = { ...hidden, also: { ids: ["jira:SHOP-1"] } };
    const closed = (await wholeLevel({ parent: null, query: shown })).find((card) => cardId(card) === "jira:SHOP-1");
    expect(closed).toMatchObject({ also: true, childCount: 0, childTotal: children.length });
    // Opened, its children are exceptions: all of them, in the tree's order, as a level with filters.
    const query = { ...hidden, also: { ids: ["jira:SHOP-1"], childrenOf: ["jira:SHOP-1"] } };
    const opened = (await wholeLevel({ parent: null, query })).find((card) => cardId(card) === "jira:SHOP-1");
    expect(opened).toMatchObject({ childCount: children.length, childTotal: children.length });
    const page = await readTreeLevel(db, { parent: "jira:SHOP-1", query });
    expect(page).toMatchObject({ filtered: true, total: children.length, offset: 0, next: null });
    expect(page.cards.map(cardId)).toEqual((await wholeLevel({ parent: "jira:SHOP-1" })).map(cardId));
    for (const card of page.cards) expect(card).toMatchObject({ kind: "item", matches: false, also: true });
    // Where some children pass the filters, those stay plain matches among the exceptions.
    const mixed = await wholeLevel({ parent: "ado:140", query: { ...hidden, also: { childrenOf: ["ado:140"] } } });
    expect(mixed.map((card) => [cardId(card), card.kind === "item" && card.matches, card.kind === "item" && card.also === true])).toEqual(
      (await wholeLevel({ parent: "ado:140" })).map((card) => [cardId(card), card.kind === "item" && card.item.kind === "bug", card.kind === "item" && card.item.kind !== "bug"]),
    );
    // Opening the graph at one of them works as at any card.
    expect(await revealInTree(db, { id: "jira:SHOP-23", query })).toMatchObject({ hidden: null, path: ["jira:SHOP-1"] });
  });

  it("with filters, shows the rest of a group as exceptions, and never a removed item", async () => {
    await addJira(3, "bug", 900);
    await db.update(workItems).set({ status: "removed" }).where(eq(workItems.id, "jira:BULK-902"));
    const query = { text: "coupon", also: { childrenOf: ["group:jira:bug"] } };
    const group = (await wholeLevel({ parent: null, query })).find((card) => cardId(card) === "group:jira:bug");
    const bugs = sampleItems.filter((item) => item.source.system === "jira" && item.kind === "bug" && !item.parentId && item.status !== "removed").length + 2;
    expect(group).toMatchObject({ childCount: bugs, childTotal: bugs });
    const members = await wholeLevel({ parent: "group:jira:bug", query });
    expect(members.map(cardId)).toEqual(expect.arrayContaining(["jira:BULK-900", "jira:BULK-901", "jira:SHOP-18"]));
    expect(members.map(cardId)).not.toContain("jira:BULK-902");
    expect(members.find((card) => cardId(card) === "jira:BULK-900")).toMatchObject({ matches: false, also: true });
    expect(members.find((card) => cardId(card) === "jira:SHOP-18")).toMatchObject({ matches: true });
    // Named itself, a removed item still doesn't show.
    expect(await revealInTree(db, { id: "jira:BULK-902", query: { text: "coupon", also: { ids: ["jira:BULK-902"] } } })).toBeUndefined();
  });

  it("without filters, exceptions change nothing", async () => {
    const plain = await readTreeLevel(db, { parent: null });
    expect(await readTreeLevel(db, { parent: null, query: { also: { ids: ["jira:SHOP-14"], childrenOf: ["ado:101"] } } })).toEqual(plain);
  });

  it("with a where, shows what its conditions say: or between fields, not, and a field without a value", async () => {
    const ids = async (where: Where) => {
      const seen: string[] = [];
      const walk = async (parent: string | null) => {
        for (const card of await wholeLevel({ parent, query: { where } })) {
          if (card.kind === "item" && card.matches) seen.push(card.item.id);
          if (card.childCount > 0) await walk(cardId(card));
        }
      };
      await walk(null);
      return seen.sort();
    };
    const live = sampleItems.filter((item) => item.status !== "removed");
    const expected = (test: (item: (typeof live)[number]) => boolean) => live.filter(test).map((item) => item.id).sort();
    expect(await ids({ or: [{ field: "assignee", in: ["sanne@example.com"] }, { field: "tag", in: ["tech debt"] }] })).toEqual(
      expected((item) => item.assignee?.id === "sanne@example.com" || item.labels.includes("tech debt")),
    );
    // What the links and the dates say, which the tree's own SQL has to say too.
    expect(await ids({ field: "blocked", is: true })).toEqual(["ado:1207", "ado:1211", "ado:1230", "jira:SHOP-14", "jira:SHOP-21"]);
    expect(await ids({ and: [{ field: "status", in: ["todo", "in_progress"] }, { field: "end", compare: "<", day: "2026-02-14" }] })).toEqual(["ado:1215", "ado:1232", "jira:SHOP-14", "jira:SHOP-15", "jira:SHOP-21"]);
    // Without an assignee, "not Priya's" holds.
    expect(await ids({ and: [{ field: "kind", in: ["story"] }, { not: { field: "assignee", in: ["priya@example.com"] } }] })).toEqual(
      expected((item) => item.kind === "story" && item.assignee?.id !== "priya@example.com"),
    );
    expect(await ids({ and: [{ field: "parent", empty: true }, { not: { field: "kind", in: ["epic"] } }] })).toEqual(expected((item) => !item.parentId && item.kind !== "epic"));
    expect(await ids({ or: [{ field: "id", in: ["ado:1232"] }, { field: "parent", in: ["jira:SHOP-26"] }, { field: "text", has: "webhook" }] })).toEqual(
      expected((item) => item.id === "ado:1232" || item.parentId === "jira:SHOP-26" || /webhook/i.test(item.title + (item.description ?? ""))),
    );
    expect(await ids({ and: [{ field: "sprint", empty: true }, { field: "tag", empty: true }, { field: "tool", in: ["azure-devops"] }] })).toEqual(
      expected((item) => !item.sprint && item.labels.length === 0 && item.source.system === "azure-devops"),
    );
  });

  it("opens at an item: each level from the top, starting at the next step", async () => {
    await addJira(120, "bug");
    const reveal = (await revealInTree(db, { id: "jira:BULK-100" }))!;
    expect(reveal).toMatchObject({ hidden: null, path: ["group:jira:bug"] });
    expect(reveal.levels.map((level) => level.parent)).toEqual([null, "group:jira:bug"]);
    expect(reveal.levels[0]!.cards.map(cardId)).toContain("group:jira:bug");
    const bugs = await wholeLevel({ parent: "group:jira:bug" });
    const position = bugs.findIndex((card) => cardId(card) === "jira:BULK-100");
    expect(reveal.levels[1]!.offset).toBe(position);
    expect(cardId(reveal.levels[1]!.cards[0]!)).toBe("jira:BULK-100");
    // A level the reveal loaded lines up with the same level read from the top.
    const top = await wholeLevel({ parent: null });
    const first = reveal.levels[0]!;
    expect(first.cards.map(cardId)).toEqual(top.slice(first.offset, first.offset + first.cards.length).map(cardId));
  });

  it("reads several pages at once, and any page again from its own cursor", async () => {
    await addJira(120, "bug");
    const second = await readTreeLevel(db, { parent: "group:jira:bug", after: (await readTreeLevel(db, { parent: "group:jira:bug" })).next! });
    const [top, epic, again] = await readTreeLevels(db, { pages: [{ parent: null }, { parent: "jira:SHOP-1" }, { parent: "group:jira:bug", after: second.start! }] });
    expect(top).toEqual(await readTreeLevel(db, { parent: null }));
    expect(epic).toEqual(await readTreeLevel(db, { parent: "jira:SHOP-1" }));
    expect(again!.cards.map(cardId)).toEqual(second.cards.map(cardId));
    expect(again!.offset).toBe(second.offset);
    // A page that starts at an item, as when opening the graph there, reads again from that item.
    const reveal = (await revealInTree(db, { id: "jira:BULK-100" }))!;
    const bugs = reveal.levels[1]!;
    const reread = await readTreeLevel(db, { parent: "group:jira:bug", after: bugs.start! });
    expect(reread.cards.map(cardId)).toEqual(bugs.cards.map(cardId));
    expect(reread.offset).toBe(bugs.offset);
  });

  it("says why an item can't show: done with Hide done, or outside the filters", async () => {
    expect(await revealInTree(db, { id: "jira:SHOP-9", hideDone: true })).toMatchObject({ hidden: "done", levels: [] });
    expect(await revealInTree(db, { id: "jira:SHOP-14", query: { kinds: ["bug"] } })).toMatchObject({ hidden: "filters", levels: [] });
    expect(await revealInTree(db, { id: "jira:NOPE-1" })).toBeUndefined();
  });

  it("with Show drafts, moves drafted items, shows draft items first and counts them", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me" });
    await db.insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:SHOP-14", fields: { parentId: null, title: "Delivery date in the cart" } } },
      { id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "create", tempId: "new:d2", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Pay later", parentId: "jira:SHOP-1" } } },
    ]);
    const query = { includeDrafts: true };
    const epic = await wholeLevel({ parent: "jira:SHOP-1", query });
    expect(cardId(epic[0]!)).toBe("new:d2");
    expect(epic[0]).toMatchObject({ kind: "item", item: { title: "Pay later", draft: { isNew: true } } });
    expect(epic.map(cardId)).not.toContain("jira:SHOP-14");
    const stories = await wholeLevel({ parent: "group:jira:story", query });
    expect(stories.find((card) => cardId(card) === "jira:SHOP-14")).toMatchObject({ kind: "item", item: { title: "Delivery date in the cart", draft: { changed: expect.arrayContaining(["parentId", "title"]) } } });
    const top = await wholeLevel({ parent: null, query });
    const without = await wholeLevel({ parent: null });
    // One left the epic and one arrived, so its count stays; the stories' group gained one.
    const count = (cards: TreeCard[], id: string) => cards.find((card) => cardId(card) === id)?.childCount;
    expect(count(top, "jira:SHOP-1")).toBe(count(without, "jira:SHOP-1"));
    expect(count(top, "group:jira:story")).toBe((count(without, "group:jira:story") ?? 0) + 1);
    // Without Show drafts, nothing moved.
    expect((await wholeLevel({ parent: "jira:SHOP-1" })).map(cardId)).toContain("jira:SHOP-14");
    // A draft item opens like any item: first on its drafted parent's first page.
    const reveal = (await revealInTree(db, { id: "new:d2", query }))!;
    expect(reveal).toMatchObject({ hidden: null, path: ["jira:SHOP-1"] });
    expect(reveal.levels.map((level) => level.parent)).toEqual([null, "jira:SHOP-1"]);
    expect(cardId(reveal.levels[1]!.cards[0]!)).toBe("new:d2");
    expect(await revealInTree(db, { id: "new:d2" })).toBeUndefined();
    // So does an item a draft moves: under its drafted parent, here the stories' group, not its epic.
    const moved = (await revealInTree(db, { id: "jira:SHOP-14", query }))!;
    expect(moved).toMatchObject({ hidden: null, path: ["group:jira:story"] });
    expect(moved.levels.map((level) => level.parent)).toEqual([null, "group:jira:story"]);
    expect(cardId(moved.levels[1]!.cards[0]!)).toBe("jira:SHOP-14");
    // Without Show drafts, where the tool has it.
    expect(await revealInTree(db, { id: "jira:SHOP-14" })).toMatchObject({ hidden: null, path: ["jira:SHOP-1"] });
  });

  it("with Show drafts, a link a draft adds counts for 'around', as on the board and in the list", async () => {
    const around = { id: "jira:SHOP-14", depth: 1 as const, links: ["relates" as const] };
    await db.insert(draftBatches).values({ id: "b1", author: "me" });
    await db.insert(drafts).values({
      id: "d1",
      batchId: "b1",
      author: "me",
      reason: "",
      op: { kind: "add-link", relation: { from: "jira:SHOP-14", to: "jira:SHOP-18", type: "relates", source: { system: "jira", rawType: "Relates" } } },
    });
    const found = async (query: object) => (await searchTreeItems(db, { text: "coupon", query })).matches.map((match) => match.id);
    expect(await found({ around })).not.toContain("jira:SHOP-18");
    expect(await found({ around, includeDrafts: true })).toContain("jira:SHOP-18");
  });

  it("with Show drafts, leaves out a group that drafts move everything out of", async () => {
    // #1224 is the only Azure DevOps story without a parent, so it's all its group holds.
    const before = await readTreeLevel(db, { parent: null, query: { includeDrafts: true } });
    expect(before.cards.map(cardId)).toContain("group:azure-devops:story");
    await db.insert(draftBatches).values({ id: "b1", author: "me" });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:1224", fields: { parentId: "ado:140" } } });
    const after = await readTreeLevel(db, { parent: null, query: { includeDrafts: true } });
    expect(after.cards.map(cardId)).not.toContain("group:azure-devops:story");
    expect(after.total).toBe(before.total - 1);
    // Without Show drafts, it's still there.
    expect((await readTreeLevel(db, { parent: null })).cards.map(cardId)).toContain("group:azure-devops:story");
  });

  it("searches by key and by words, with each match's place", async () => {
    const byKey = await searchTreeItems(db, { text: "SHOP-14" });
    expect(byKey.matches[0]).toEqual({ id: "jira:SHOP-14", path: ["jira:SHOP-1"] });
    const byWords = await searchTreeItems(db, { text: "coupon" });
    expect(byWords.matches.map((match) => match.id)).toEqual(expect.arrayContaining(["jira:SHOP-18", "jira:SHOP-25"]));
    expect(byWords.matches.find((match) => match.id === "jira:SHOP-18")?.path).toEqual(["group:jira:bug"]);
    // The view's filters apply.
    const bugs = await searchTreeItems(db, { text: "coupon", query: { sources: ["jira"] } });
    expect(bugs.matches.every((match) => match.id.startsWith("jira:"))).toBe(true);
    expect(await searchTreeItems(db, { text: "coupon", query: { kinds: ["epic"] } })).toEqual({ matches: [], truncated: false });
    // A word inside a title, joined to others: "oupo" isn't a word, but it's in "coupon".
    expect((await searchTreeItems(db, { text: "oupo" })).matches.map((match) => match.id)).toEqual(expect.arrayContaining(["jira:SHOP-18", "jira:SHOP-25"]));
  });
});

describe("the links between the graph's cards", () => {
  const keys = (links: { from: string; type: string; to: string }[]) => links.map((link) => `${link.from} ${link.type} ${link.to}`).sort();

  it("are the ones with both ends among the cards, both tools' and this app's, without web links", async () => {
    const { links } = await readTreeLinks(db, { ids: ["jira:SHOP-14", "jira:SHOP-15", "jira:SHOP-23", "jira:SHOP-21", "ado:1220", "ado:1211", "ado:1224"] });
    expect(keys(links)).toEqual([
      "ado:1220 blocks ado:1211",
      "ado:1220 blocks jira:SHOP-21",
      "ado:1220 relates ado:1224",
      "jira:SHOP-14 relates jira:SHOP-23",
      "jira:SHOP-15 blocks jira:SHOP-14",
    ]);
    expect(links.find((link) => link.to === "jira:SHOP-21")).toMatchObject({ source: { system: "app" }, comment: expect.stringContaining("iDEAL") });
    // SHOP-9's links reach cards that aren't there.
    expect((await readTreeLinks(db, { ids: ["jira:SHOP-9", "ado:1220"] })).links).toEqual([]);
    expect((await readTreeLinks(db, { ids: [] })).links).toEqual([]);
  });

  it("with Show drafts, as drafts would leave them: added ones marked, removed ones gone, a draft item's too", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me" });
    await db.insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "add-link", relation: { from: "jira:SHOP-23", to: "jira:SHOP-15", type: "blocks", source: { system: "jira", rawType: "Blocks" } } } },
      { id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "remove-link", relation: { from: "jira:SHOP-15", to: "jira:SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } } } },
      { id: "d3", batchId: "b1", author: "me", reason: "", op: { kind: "create", tempId: "new:d3", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Pay later" } } },
      { id: "d4", batchId: "b1", author: "me", reason: "", op: { kind: "add-link", relation: { from: "new:d3", to: "jira:SHOP-14", type: "relates", source: { system: "jira", rawType: "Relates" } } } },
    ]);
    const ids = ["jira:SHOP-14", "jira:SHOP-15", "jira:SHOP-23", "new:d3"];
    expect(keys((await readTreeLinks(db, { ids })).links)).toEqual(["jira:SHOP-14 relates jira:SHOP-23", "jira:SHOP-15 blocks jira:SHOP-14"]);
    const drafted = (await readTreeLinks(db, { ids, includeDrafts: true })).links;
    expect(keys(drafted)).toEqual(["jira:SHOP-14 relates jira:SHOP-23", "jira:SHOP-14 relates new:d3", "jira:SHOP-23 blocks jira:SHOP-15"]);
    expect(drafted.find((link) => link.from === "jira:SHOP-23")).toMatchObject({ draftId: "d1" });
    expect(drafted.find((link) => link.to === "jira:SHOP-23")).not.toHaveProperty("draftId");
  });
});
