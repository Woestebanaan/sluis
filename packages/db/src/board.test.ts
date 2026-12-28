import {
  BOARD_PAGE,
  boardSchema,
  buildBoard,
  compareItems,
  NO_BOARD,
  unifiedConfigFor,
  type Board,
  type BoardCell,
  type BoardPagesRequest,
  type GroupBy,
  type Placement,
  type Query,
} from "@planner/core";
import { ADO_BOARD, JIRA_BOARD } from "@planner/core/sample";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BoardCursorError, readBoard, readBoardPages, readBoardsById, revealOnBoard } from "./board";
import type { Db } from "./client";
import { columnNeighbors } from "./apply-reads";
import { runQuery } from "./query";
import { boards, draftBatches, drafts, placements, workItems } from "./schema";
import { seedSampleData } from "./seed";
import { seedScale, seedScaleBoards } from "./seed-scale";
import { replacePlacements } from "./sync";
import { createTestDb } from "./test-support";

/** Every card of a cell, page after page. */
async function wholeCell(db: Db, board: Board, request: { query?: Query; groupBy?: GroupBy; stacks?: boolean }, first: BoardCell | undefined, lane: string, column: string): Promise<BoardCell[]> {
  const boardIds = board.boards.map((b) => b.id);
  const pages: BoardCell[] = [];
  let page = first ?? (await readBoardPages(db, { ...request, boards: boardIds, pages: [{ kind: "cell", lane, column }] })).cells[0]!;
  pages.push(page);
  while (page.next) {
    page = (await readBoardPages(db, { ...request, boards: boardIds, pages: [{ kind: "cell", lane, column, after: page.next }] })).cells[0]!;
    pages.push(page);
  }
  return pages;
}

/** Every lane, page after page, and every card of each of their cells. */
async function wholeBoard(db: Db, request: { query?: Query; groupBy?: GroupBy }) {
  const board = boardSchema.parse(JSON.parse(JSON.stringify(await readBoard(db, request))));
  const lanes = [...board.lanes.lanes];
  let next = board.lanes.next;
  while (next) {
    const [page] = (await readBoardPages(db, { ...request, boards: board.boards.map((b) => b.id), pages: [{ kind: "lanes", after: next }] })).lanes;
    lanes.push(...page!.lanes);
    next = page!.next;
  }
  const config = unifiedConfigFor(board.boards);
  const cells = new Map<string, string[]>();
  const pageCounts = new Map<string, number>();
  for (const lane of lanes) {
    for (const column of config.columns) {
      const first = board.cells.find((cell) => cell.lane === lane.key && cell.column === column.id);
      const pages = await wholeCell(db, board, request, first, lane.key, column.id);
      cells.set(`${lane.key}|${column.id}`, pages.flatMap((page) => page.cards.map((card) => card.item.id)));
      pageCounts.set(`${lane.key}|${column.id}`, pages.length);
      for (const page of pages) expect(page.total, `${lane.key} ${column.id}`).toBe(lane.counts[column.id] ?? 0);
    }
  }
  return { board, lanes, cells, pageCounts, config };
}

/** What buildBoard made of the same items: every item of the view, every placement, the boards in view. */
async function expected(db: Db, query: Query, groupBy: GroupBy) {
  const items = (await runQuery(db, { ...query, limit: 10_000 })).items;
  const rows = items.length === 0 ? [] : await db.select().from(placements).where(inArray(placements.itemId, items.map((item) => item.id)));
  const placementList: Placement[] = rows.map((row) => ({ itemId: row.itemId, boardId: row.boardId, column: row.column }));
  const config = unifiedConfigFor(await readBoardsById(db, new Set(placementList.map((p) => p.boardId))));
  return { view: buildBoard(items, placementList, config, { groupBy }), config };
}

describe("the board a cell at a time, on the sample data", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await seedSampleData(db);
  });
  afterAll(() => close());
  afterEach(async () => {
    await db.delete(drafts);
    await db.delete(draftBatches);
  });

  for (const groupBy of ["none", "assignee", "priority"] as const) {
    it(`has the same lanes, cells and order as buildBoard, with lanes by ${groupBy}`, async () => {
      const { view, config } = await expected(db, {}, groupBy);
      const paged = await wholeBoard(db, { groupBy });
      expect(paged.board.boards.map((b) => b.id)).toEqual(config.boards.map((b) => b.id));
      expect(paged.board.totals).toEqual(view.totals);
      expect(paged.lanes.map((lane) => lane.key)).toEqual(view.lanes.map((lane) => lane.key));
      expect(paged.lanes.map((lane) => lane.label)).toEqual(view.lanes.map((lane) => lane.label));
      expect(paged.lanes.map((lane) => lane.count)).toEqual(view.lanes.map((lane) => lane.count));
      for (const lane of view.lanes) {
        for (const column of config.columns) {
          expect(paged.cells.get(`${lane.key}|${column.id}`), `${lane.key} ${column.id}`).toEqual((lane.cells[column.id] ?? []).map((card) => card.item.id));
        }
      }
    });
  }

  for (const groupBy of ["none", "assignee", "priority"] as const) {
    it(`says where each card is, as its lane's place and its place in the cell's pages, with lanes by ${groupBy}`, async () => {
      const paged = await wholeBoard(db, { groupBy });
      const boardIds = paged.board.boards.map((b) => b.id);
      const paging = groupBy === "assignee";
      for (const [key, ids] of paged.cells) {
        const [lane, column] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
        for (const [index, itemId] of ids.entries()) {
          const laneIndex = paging ? paged.lanes.findIndex((l) => l.key === lane) : 0;
          expect(await revealOnBoard(db, { groupBy, boards: boardIds, itemId }), itemId).toEqual({ found: true, lane, column, laneIndex, index });
        }
      }
    });
  }

  it("says why it doesn't show an item: the filters, no board, or not in the tools any more", async () => {
    const jira = await readBoard(db, { query: { sources: ["jira"] } });
    const boardIds = jira.boards.map((b) => b.id);
    expect(await revealOnBoard(db, { query: { sources: ["jira"] }, boards: boardIds, itemId: "ado:azureDevOps/1207" })).toEqual({ found: false, reason: expect.stringMatching(/^The filters leave it out/) });
    // An epic is on no board: only stacks bring it in.
    const epic = (await runQuery(db, { kinds: ["epic"], sources: ["jira"], limit: 1 })).items[0]!;
    expect(await revealOnBoard(db, { boards: boardIds, itemId: epic.id })).toEqual({ found: false, reason: expect.stringContaining("Stack under parents brings in items on no board.") });
    expect(await revealOnBoard(db, { boards: boardIds, stacks: true, itemId: epic.id })).toMatchObject({ found: true, index: expect.any(Number) });
    expect(await revealOnBoard(db, { boards: boardIds, itemId: "jira:jira/SHOP-999" })).toEqual({ found: false, reason: expect.stringMatching(/^It isn't in Jira, Azure DevOps or GitHub any more/) });
  });

  it("finds a card a draft waits on first in its cell", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { title: "Retitled" } }, state: "open" });
    const query = { sources: ["jira" as const], includeDrafts: true };
    const board = await readBoard(db, { query });
    expect(await revealOnBoard(db, { query, boards: board.boards.map((b) => b.id), itemId: "jira:jira/SHOP-27" })).toEqual({ found: true, lane: "all", column: "To Do", laneIndex: 0, index: 0 });
  });

  it("keeps one board's own columns, and counts only what the filters let through", async () => {
    const { view } = await expected(db, { sources: ["jira"] }, "none");
    const paged = await wholeBoard(db, { query: { sources: ["jira"] } });
    expect(paged.board.boards.map((b) => b.id)).toEqual([JIRA_BOARD]);
    expect(Object.keys(paged.board.totals)).toEqual(["To Do", "In Progress", "In Review", "Done"]);
    expect(paged.board.totals).toEqual(view.totals);
  });

  it("shows exceptions with what the filters let through, and reads a where as the query does", async () => {
    const queries: Query[] = [
      { kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"], childrenOf: ["ado:azureDevOps/140"] } },
      { where: { or: [{ field: "assignee", in: ["sanne@example.com"] }, { not: { field: "tool", in: ["jira"] } }] } },
      // What the links and the dates say: blocked cards, and what's past its last day.
      { where: { field: "blocked", is: true } },
      { where: { and: [{ field: "end", compare: "<", day: "2026-02-14" }, { not: { field: "blocking", is: true } }] } },
    ];
    for (const query of queries) {
      const { view, config } = await expected(db, query, "none");
      const paged = await wholeBoard(db, { query });
      expect(paged.board.totals, JSON.stringify(query)).toEqual(view.totals);
      for (const lane of view.lanes) {
        for (const column of config.columns) {
          expect(paged.cells.get(`${lane.key}|${column.id}`), `${lane.key} ${column.id}`).toEqual((lane.cells[column.id] ?? []).map((card) => card.item.id));
        }
      }
    }
    const cards = [...(await wholeBoard(db, { query: queries[0]! })).cells.values()].flat();
    expect(cards).toEqual(expect.arrayContaining(["jira:jira/SHOP-14", "ado:azureDevOps/1230", "ado:azureDevOps/1216"]));
  });

  it("counts items that aren't on any board", async () => {
    const epics = await readBoard(db, { query: { kinds: ["epic"] } });
    const items = (await runQuery(db, { kinds: ["epic"], limit: 100 })).items;
    const placed = await db.select().from(placements).where(inArray(placements.itemId, items.map((item) => item.id)));
    expect(epics.unplaced).toBe(items.length - new Set(placed.map((p) => p.itemId)).size);
    expect(epics.unplaced).toBeGreaterThan(0);
  });

  it("names the cards whose column is no longer on their board", async () => {
    await db.update(placements).set({ column: "Gone" }).where(eq(placements.itemId, "jira:jira/SHOP-14"));
    try {
      const board = await readBoard(db, {});
      expect(board.unmapped).toEqual({ count: 1, examples: [{ id: "jira:jira/SHOP-14", label: "SHOP-14", column: "Gone" }] });
      expect(board.cells.flatMap((cell) => cell.cards).some((card) => card.item.id === "jira:jira/SHOP-14")).toBe(false);
    } finally {
      await db.update(placements).set({ column: "To Do" }).where(eq(placements.itemId, "jira:jira/SHOP-14"));
    }
  });

  it("puts cards a draft waits on first in their cell, and counts them where the tool has them", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { title: "Retitled" } }, state: "open" });
    const plain = await readBoard(db, { query: { sources: ["jira"] } });
    const withDrafts = await readBoard(db, { query: { sources: ["jira"], includeDrafts: true } });
    const todo = (board: Board) => board.cells.find((cell) => cell.column === "To Do")!;
    expect(todo(withDrafts).cards[0]?.item).toMatchObject({ id: "jira:jira/SHOP-27", title: "Retitled", draft: { changed: ["title"] } });
    expect(todo(withDrafts).total).toBe(todo(plain).total);
    expect(withDrafts.totals).toEqual(plain.totals);
    expect(todo(withDrafts).cards.map((card) => card.item.id).sort()).toEqual(todo(plain).cards.map((card) => card.item.id).sort());
  });

  it("drops a card a draft moves out of the filters, and takes in one a draft moves into them", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { assigneeId: "person:nobody" } }, state: "open" });
    const shop14 = (await runQuery(db, { text: "SHOP-14" })).items[0]!;
    const mine = await readBoard(db, { query: { assigneeIds: [shop14.assignee!.id], includeDrafts: true } });
    expect(mine.cells.flatMap((cell) => cell.cards).some((card) => card.item.id === "jira:jira/SHOP-14")).toBe(false);
    const theirs = await readBoard(db, { query: { assigneeIds: ["person:nobody"], includeDrafts: true } });
    expect(theirs.cells.flatMap((cell) => cell.cards).map((card) => card.item.id)).toEqual(["jira:jira/SHOP-14"]);
  });

  it("counts a card a draft moves to another parent under that parent", async () => {
    const before = await readBoard(db, { stacks: true });
    const cellOf = (board: Board, id: string) => board.cells.find((cell) => cell.cards.some((card) => card.item.id === id))!;
    const parentIn = (board: Board, id: string, parent: string) => cellOf(board, id).parents.find((p) => p.item.id === parent);
    const shop14 = cellOf(before, "jira:jira/SHOP-14").cards.find((card) => card.item.id === "jira:jira/SHOP-14")!.item;
    expect(shop14.parentId).toBe("jira:jira/SHOP-1");
    const under1 = parentIn(before, "jira:jira/SHOP-14", "jira:jira/SHOP-1")!.count;
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: "jira:jira/SHOP-26" } }, state: "open" });
    const after = await readBoard(db, { stacks: true, query: { includeDrafts: true } });
    expect(parentIn(after, "jira:jira/SHOP-14", "jira:jira/SHOP-26")).toMatchObject({ item: { title: expect.any(String) } });
    expect(parentIn(after, "jira:jira/SHOP-14", "jira:jira/SHOP-26")!.count).toBe(cellOf(after, "jira:jira/SHOP-14").cards.filter((card) => card.item.parentId === "jira:jira/SHOP-26").length);
    expect(parentIn(after, "jira:jira/SHOP-14", "jira:jira/SHOP-1")?.count ?? 0).toBe(under1 - 1);
  });

  it("leaves out a parent a draft takes out of the filters, and counts a card a draft hides", async () => {
    const query: Query = { kinds: ["epic", "story", "task"], includeDrafts: true };
    const cellOf = (board: Board, id: string) => board.cells.find((cell) => cell.cards.some((card) => card.item.id === id));
    const before = await readBoard(db, { stacks: true, query });
    const shop1 = cellOf(before, "jira:jira/SHOP-14")!.parents.find((p) => p.item.id === "jira:jira/SHOP-1")!;
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    // SHOP-23 becomes a bug, which the filters hide: one more of SHOP-1's cards that don't match.
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-23", fields: { type: "Bug" } }, state: "open" });
    const hidden = await readBoard(db, { stacks: true, query });
    expect(cellOf(hidden, "jira:jira/SHOP-14")!.parents.find((p) => p.item.id === "jira:jira/SHOP-1")).toMatchObject({ count: shop1.count - 1, hidden: shop1.hidden + 1 });
    // SHOP-1 becomes a story: no longer an epic, but still in the filters. A feature, and it's out.
    await db.insert(drafts).values({ id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-1", fields: { type: "Feature" } }, state: "open" });
    const out = await readBoard(db, { stacks: true, query });
    expect(cellOf(out, "jira:jira/SHOP-14")!.parents.some((p) => p.item.id === "jira:jira/SHOP-1")).toBe(false);
  });

  it("refuses a cursor or a lane it didn't make", async () => {
    const board = await readBoard(db, {});
    const request = (pages: BoardPagesRequest["pages"]): BoardPagesRequest => ({ boards: board.boards.map((b) => b.id), pages });
    await expect(readBoardPages(db, request([{ kind: "cell", lane: "all", column: "todo", after: "not-a-cursor" }]))).rejects.toThrow(BoardCursorError);
    await expect(readBoardPages(db, request([{ kind: "cell", lane: "assignee:x", column: "todo" }]))).rejects.toThrow(BoardCursorError);
    await expect(readBoardPages(db, request([{ kind: "cell", lane: "all", column: "nowhere" }]))).rejects.toThrow(BoardCursorError);
    await expect(readBoardPages(db, request([{ kind: "lanes", after: Buffer.from('{"k":1}').toString("base64url") }]))).rejects.toThrow(BoardCursorError);
  });
});

describe("the board at a few thousand items", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await seedScale(db, { items: 3000, concurrency: 2 });
    await seedScaleBoards(db, { concurrency: 2 });
  }, 120_000);
  afterAll(() => close());
  /**
   * Each test's limit. GitHub's runners take three to five times as long as a Mac: paging every
   * lane by assignee takes about 13 s on a Mac and 37 to 67 s there, past the 60 s it had.
   */
  const SLOW = 180_000;

  const cases: [GroupBy, Query][] = [
    ["none", {}],
    ["assignee", {}],
    ["priority", {}],
    ["none", { kinds: ["bug"] }],
    ["assignee", { sources: ["azure-devops"] }],
  ];
  for (const [groupBy, query] of cases) {
    it(`pages every cell to the same cards as buildBoard, in order, with lanes by ${groupBy} and ${JSON.stringify(query)}`, async () => {
      const { view, config } = await expected(db, query, groupBy);
      const paged = await wholeBoard(db, { query, groupBy });
      expect(paged.board.totals).toEqual(view.totals);
      expect(new Set(paged.lanes.map((lane) => lane.key))).toEqual(new Set(view.lanes.map((lane) => lane.key)));
      for (const lane of view.lanes) {
        for (const column of config.columns) {
          const key = `${lane.key}|${column.id}`;
          const ids = paged.cells.get(key) ?? [];
          // Titles compare by code point in Postgres and by locale in buildBoard, so compare membership, then the order the database promises.
          expect(new Set(ids), key).toEqual(new Set((lane.cells[column.id] ?? []).map((card) => card.item.id)));
          expect(ids.length, key).toBe(new Set(ids).size);
        }
      }
      expect([...paged.pageCounts.values()].some((pages) => pages > 1)).toBe(true);
    }, SLOW);
  }

  it("reads a cell up to a card further down in one page, and the next page goes on after it", async () => {
    const paged = await wholeBoard(db, { groupBy: "none" });
    const boardIds = paged.board.boards.map((b) => b.id);
    const [key, ids] = [...paged.cells].find(([, cell]) => cell.length > 3 * BOARD_PAGE)!;
    const [lane, column] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
    const target = 2 * BOARD_PAGE + 5;
    expect(await revealOnBoard(db, { boards: boardIds, itemId: ids[target]! })).toEqual({ found: true, lane, column, laneIndex: 0, index: target });

    const [long] = (await readBoardPages(db, { boards: boardIds, pages: [{ kind: "cell", lane, column, size: target + 1 }] })).cells;
    expect(long!.cards.map((card) => card.item.id)).toEqual(ids.slice(0, target + 1));
    const [rest] = (await readBoardPages(db, { boards: boardIds, pages: [{ kind: "cell", lane, column, after: long!.next! }] })).cells;
    expect(rest!.cards.map((card) => card.item.id)).toEqual(ids.slice(target + 1, target + 1 + BOARD_PAGE));
  }, SLOW);

  it("reads lanes up to the selected item's lane in one page, where it says its lane is", async () => {
    const paged = await wholeBoard(db, { groupBy: "assignee" });
    const boardIds = paged.board.boards.map((b) => b.id);
    const first = paged.board.lanes.lanes.length;
    expect(paged.lanes.length).toBeGreaterThan(first + 10);
    const far = paged.lanes[first + 10]!;
    const [key, ids] = [...paged.cells].find(([cell, cards]) => cell.startsWith(`${far.key}|`) && cards.length > 0)!;
    expect(await revealOnBoard(db, { groupBy: "assignee", boards: boardIds, itemId: ids[0]! })).toMatchObject({ found: true, lane: far.key, column: key.slice(key.lastIndexOf("|") + 1), laneIndex: first + 10 });

    const [page] = (await readBoardPages(db, { groupBy: "assignee", boards: boardIds, pages: [{ kind: "lanes", after: paged.board.lanes.next!, size: 11 }] })).lanes;
    expect(page!.lanes.map((l) => l.key)).toEqual(paged.lanes.slice(first, first + 11).map((l) => l.key));
    expect(page!.lanes.at(-1)!.key).toBe(far.key);
  }, SLOW);

  it("keeps each cell in the tools' order across pages: Jira first, then by rank", async () => {
    const { cells } = await wholeBoard(db, {});
    const items = new Map((await runQuery(db, { limit: 10_000 })).items.map((item) => [item.id, item]));
    for (const [key, ids] of cells) {
      for (let i = 1; i < ids.length; i++) {
        const a = items.get(ids[i - 1]!)!;
        const b = items.get(ids[i]!)!;
        if (a.title !== b.title) expect(compareItems(a, b), `${key}: ${a.id} before ${b.id}`).toBeLessThanOrEqual(0);
      }
    }
  }, SLOW);

  /** Every item's tree path (groups left out) and kind, as stored. */
  async function treeOf() {
    const rows = await db.select({ id: workItems.id, path: workItems.path, kind: workItems.kind, status: workItems.status, treeParent: workItems.treeParent }).from(workItems);
    return new Map(rows.map((row) => [row.id, { ...row, path: row.path.filter((id) => !id.startsWith("group:")) }]));
  }

  /** Every card of every cell of the first lanes, page after page. */
  async function cellsOf(request: { query?: Query; groupBy?: GroupBy; stacks?: boolean }, lanes = 3) {
    const board = await readBoard(db, request);
    const config = unifiedConfigFor(board.boards);
    const cells: { key: string; pages: BoardCell[]; cards: BoardCell["cards"] }[] = [];
    for (const lane of board.lanes.lanes.slice(0, lanes)) {
      for (const column of config.columns) {
        const pages = await wholeCell(db, board, request, board.cells.find((cell) => cell.lane === lane.key && cell.column === column.id), lane.key, column.id);
        cells.push({ key: `${lane.key}|${column.id}`, pages, cards: pages.flatMap((page) => page.cards) });
      }
    }
    return { board, config, cells };
  }

  for (const groupBy of ["none", "assignee"] as const) {
    it(`brings items on no board in, and names what's above each page's cards with how many are below it, with lanes by ${groupBy}`, async () => {
      const tree = await treeOf();
      const { board, cells } = await cellsOf({ groupBy, stacks: true });
      const loose = cells.flatMap((cell) => cell.cards).filter((card) => card.placement.boardId === NO_BOARD);
      expect(loose.length).toBeGreaterThan(0);
      for (const card of loose) expect(card.placement.column).toBe(card.item.status);
      if (groupBy === "none") {
        // Every live item has a card now, in the column of its board or its status, apart from cards in a column their board no longer has.
        const live = [...tree.values()].filter((item) => item.status !== "removed").length;
        expect(Object.values(board.totals).reduce((sum, n) => sum + n, 0) + board.unmapped.count).toBe(live);
        expect(board.unplaced).toBe(0);
      }
      // Without lanes every card is loaded: each named item says the column its own card is in.
      const cardColumn = new Map(cells.flatMap((cell) => cell.cards.map((card) => [card.item.id, cell.key.split("|")[1]!] as const)));
      if (groupBy === "none") {
        for (const parent of cells.flatMap((cell) => cell.pages.flatMap((page) => page.parents))) expect(parent.column, parent.item.id).toBe(cardColumn.get(parent.item.id));
      }
      let spread = 0;
      for (const cell of cells) {
        const below = (id: string) => cell.cards.filter((card) => tree.get(card.item.id)!.path.includes(id)).length;
        for (const page of cell.pages) {
          const named = new Map(page.parents.map((parent) => [parent.item.id, parent]));
          // Without filters every ancestor passes: each card sits under the top of its tree, with every level between named.
          for (const card of page.cards) for (const id of tree.get(card.item.id)!.path) expect(named.has(id), `${card.item.id} under ${id}`).toBe(true);
          for (const parent of page.parents) {
            expect(parent.matches).toBe(true);
            expect(parent.hidden).toBe(0);
            expect(parent.count, `${cell.key} ${parent.item.id}`).toBe(below(parent.item.id));
          }
          // A card on the page heads a stack when something below it is in the cell.
          for (const card of page.cards) if (below(card.item.id) > 0) expect(named.get(card.item.id)?.count, card.item.id).toBe(below(card.item.id));
        }
        for (const parent of new Set(cell.pages.flatMap((page) => page.parents.map((p) => p.item.id)))) {
          if (cell.pages.filter((page) => page.parents.some((p) => p.item.id === parent)).length > 1) spread += 1;
        }
      }
      // Without lanes a column is many pages, so some item's cards span them.
      if (groupBy === "none") expect(spread).toBeGreaterThan(0);
    }, SLOW);
  }

  it("stacks under the highest ancestor that passes the filters, and counts the children they hide", async () => {
    // Epics, stories (the parents of sub-tasks) and tasks pass; features and bugs don't.
    const query: Query = { kinds: ["epic", "story", "task"] };
    const passes = (kind: string) => (query.kinds as string[]).includes(kind);
    const tree = await treeOf();
    const all = await cellsOf({ stacks: true }, 1);
    const filtered = await cellsOf({ query, stacks: true }, 1);
    expect(filtered.config.columns).toEqual(all.config.columns);
    let dimmed = 0;
    let hiding = 0;
    for (const cell of filtered.cells) {
      const every = all.cells.find((c) => c.key === cell.key)!.cards;
      for (const card of cell.cards) expect(passes(tree.get(card.item.id)!.kind), card.item.id).toBe(true);
      const below = (id: string) => cell.cards.filter((card) => tree.get(card.item.id)!.path.includes(id)).length;
      for (const page of cell.pages) {
        const named = new Map(page.parents.map((parent) => [parent.item.id, parent]));
        for (const card of page.cards) {
          // Its top is the highest ancestor that passes; everything below that is named, nothing above it.
          const path = tree.get(card.item.id)!.path;
          const top = path.findIndex((id) => passes(tree.get(id)!.kind));
          path.forEach((id, index) => expect(named.has(id), `${card.item.id} under ${id}`).toBe(top >= 0 && index >= top));
        }
        for (const parent of page.parents) {
          expect(parent.matches, parent.item.id).toBe(passes(tree.get(parent.item.id)!.kind));
          if (!parent.matches) dimmed += 1;
          expect(parent.count, `${cell.key} ${parent.item.id}`).toBe(below(parent.item.id));
          // Its children in the cell that the filters hide, with nothing below them that shows.
          const hidden = every.filter((card) => tree.get(card.item.id)!.treeParent === parent.item.id && !cell.cards.some((c) => c.item.id === card.item.id) && below(card.item.id) === 0);
          expect(parent.hidden, `${cell.key} ${parent.item.id}`).toBe(hidden.length);
          if (parent.hidden > 0) hiding += 1;
        }
      }
    }
    expect(dimmed).toBeGreaterThan(0);
    expect(hiding).toBeGreaterThan(0);
  }, SLOW);

  it("names no parents without stacks", async () => {
    expect((await readBoard(db, {})).cells.flatMap((cell) => cell.parents)).toEqual([]);
  });

  it("stops a cell at its limit and says so", async () => {
    const board = await readBoard(db, {});
    const biggest = board.cells.reduce((a, b) => (b.total > a.total ? b : a));
    expect(biggest.cards).toHaveLength(BOARD_PAGE);
    expect(biggest.next).not.toBeNull();
    expect(biggest.capped).toBe(false);
  });
});

describe("each item's card, kept by triggers", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    await seedSampleData(db);
  });
  afterEach(() => close());

  const card = async (id: string) => (await db.select({ boardId: workItems.boardId, column: workItems.boardColumn }).from(workItems).where(eq(workItems.id, id)))[0];

  it("is the item's placement once it has one", async () => {
    expect(await card("jira:jira/SHOP-14")).toEqual({ boardId: JIRA_BOARD, column: "To Do" });
    expect(await card("jira:jira/SHOP-1")).toEqual({ boardId: null, column: null });
  });

  it("is on the board that comes first, and follows a rename or a delete", async () => {
    await db.insert(boards).values({ id: "jira:jira/7", source: "jira", connection: "jira", name: "A first board", config: { tool: "jira", type: "kanban", projects: ["SHOP"], columns: [{ name: "Doing", category: "in_progress", statusIds: [] }] } });
    await db.insert(placements).values({ itemId: "jira:jira/SHOP-14", boardId: "jira:jira/7", column: "Doing" });
    expect(await card("jira:jira/SHOP-14")).toMatchObject({ boardId: "jira:jira/7", column: "Doing" });
    await db.update(boards).set({ name: "Z last board" }).where(eq(boards.id, "jira:jira/7"));
    expect(await card("jira:jira/SHOP-14")).toMatchObject({ boardId: JIRA_BOARD, column: "To Do" });
    await db.update(boards).set({ name: "A first board" }).where(eq(boards.id, "jira:jira/7"));
    expect(await card("jira:jira/SHOP-14")).toMatchObject({ boardId: "jira:jira/7" });
    await db.delete(boards).where(eq(boards.id, "jira:jira/7"));
    expect(await card("jira:jira/SHOP-14")).toMatchObject({ boardId: JIRA_BOARD, column: "To Do" });
  });

  it("follows a placement that moves or goes", async () => {
    await db.update(placements).set({ column: "Done" }).where(eq(placements.itemId, "ado:azureDevOps/1207"));
    expect(await card("ado:azureDevOps/1207")).toMatchObject({ boardId: ADO_BOARD, column: "Done" });
    await db.delete(placements).where(eq(placements.itemId, "ado:azureDevOps/1207"));
    expect(await card("ado:azureDevOps/1207")).toEqual({ boardId: null, column: null });
  });

  it("rewrites only the placements that changed when a board is rebuilt", async () => {
    const before = await db.select({ itemId: placements.itemId, xmin: sql<string>`xmin::text` }).from(placements).where(eq(placements.boardId, JIRA_BOARD));
    const rows = (await db.select().from(placements).where(eq(placements.boardId, JIRA_BOARD))).map((row) => ({
      itemId: row.itemId,
      boardId: row.boardId,
      column: row.itemId === "jira:jira/SHOP-14" ? "In Progress" : row.column,
    }));
    await replacePlacements(db, JIRA_BOARD, rows.filter((row) => row.itemId !== "jira:jira/SHOP-9"));
    const after = new Map((await db.select({ itemId: placements.itemId, xmin: sql<string>`xmin::text` }).from(placements).where(eq(placements.boardId, JIRA_BOARD))).map((row) => [row.itemId, row.xmin]));
    expect(after.has("jira:jira/SHOP-9")).toBe(false);
    for (const row of before) {
      if (row.itemId === "jira:jira/SHOP-9") continue;
      if (row.itemId === "jira:jira/SHOP-14") expect(after.get(row.itemId)).not.toBe(row.xmin);
      else expect(after.get(row.itemId), row.itemId).toBe(row.xmin);
    }
    expect(await card("jira:jira/SHOP-14")).toMatchObject({ column: "In Progress" });
    expect(await card("jira:jira/SHOP-9")).toMatchObject({ boardId: null });
  });

  it("finds the cards around a card in its column, by rank, among its own tool's", async () => {
    const column = (await db.select({ id: workItems.id, rank: workItems.rank }).from(workItems).where(eq(workItems.boardColumn, "To Do"))).sort((a, b) => (a.rank! < b.rank! ? -1 : 1));
    expect(column.length).toBeGreaterThanOrEqual(3);
    const middle = column[1]!;
    expect(await columnNeighbors(db, middle.id, JIRA_BOARD)).toEqual({ afterId: column[0]!.id, beforeId: column[2]!.id });
    expect(await columnNeighbors(db, column[0]!.id, JIRA_BOARD)).toEqual({ beforeId: middle.id });
  });
});
