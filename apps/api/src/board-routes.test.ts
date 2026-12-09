import { BOARD_PAGES_PER_REQUEST, boardPagesSchema, boardSchema, listPagesSchema, listSchema, tagsInUseSchema } from "@planner/core";
import { seedSampleData, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  app = createPublicApp({ db, env, events: createEventHub(), sync: { requestSync: async () => "queued", stop: async () => {} }, applier: createApplier({ db, writers: {}, log: () => {} }) });
});
afterAll(async () => {
  await close();
});

const post = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

describe("the board's routes", () => {
  it("serve the first look, then more cells and lanes", async () => {
    const response = await post("/api/board", { query: { sources: ["jira"] }, groupBy: "assignee" });
    expect(response.status).toBe(200);
    const board = boardSchema.parse(await response.json());
    expect(board.boards.map((b) => b.system)).toEqual(["jira"]);
    expect(board.lanes.lanes.length).toBeGreaterThan(0);
    const lane = board.lanes.lanes[0]!;
    const pages = boardPagesSchema.parse(
      await (await post("/api/board/pages", { query: { sources: ["jira"] }, groupBy: "assignee", boards: board.boards.map((b) => b.id), pages: [{ kind: "cell", lane: lane.key, column: "To Do" }] })).json(),
    );
    expect(pages.cells[0]).toMatchObject({ lane: lane.key, column: "To Do", offset: 0, total: lane.counts["To Do"] });
  });

  it("say what's wrong with a bad request, cursor or lane", async () => {
    const bad = await post("/api/board", { groupBy: "mood" });
    expect(bad.status).toBe(400);
    expect(await errorOf(bad)).toMatch(/That board isn't valid/);
    const cursor = await post("/api/board/pages", { boards: [], pages: [{ kind: "cell", lane: "all", column: "todo", after: "made-up" }] });
    expect(cursor.status).toBe(400);
    expect(await errorOf(cursor)).toMatch(/Load the board again/);
    const lane = await post("/api/board/pages", { groupBy: "priority", boards: [], pages: [{ kind: "cell", lane: "priority:9", column: "todo" }] });
    expect(lane.status).toBe(400);
    const many = await post("/api/board/pages", { boards: [], pages: Array.from({ length: BOARD_PAGES_PER_REQUEST + 1 }, () => ({ kind: "cell", lane: "all", column: "todo" })) });
    expect(many.status).toBe(400);
  });

  it("send a board view on POST /api/views/resolve to the new routes", async () => {
    const response = await post("/api/views/resolve", { view: "board", query: {} });
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatch(/POST \/api\/board/);
  });
});

describe("the list's routes", () => {
  it("serve the first look and more rows", async () => {
    const list = listSchema.parse(await (await post("/api/list", { sort: [{ field: "title", dir: "asc" }] })).json());
    expect(list.total).toBeGreaterThan(0);
    expect(list.pages[0]!.rows.length).toBeGreaterThan(0);
    const grouped = listSchema.parse(await (await post("/api/list", { groupBy: "kind" })).json());
    const group = grouped.groups!.groups[0]!;
    const pages = listPagesSchema.parse(await (await post("/api/list/pages", { groupBy: "kind", pages: [{ kind: "rows", group: group.key }] })).json());
    expect(pages.pages[0]).toMatchObject({ group: group.key, total: group.count });
  });

  it("say what's wrong with a bad request or cursor", async () => {
    const bad = await post("/api/list", { sort: [{ field: "mood", dir: "asc" }] });
    expect(bad.status).toBe(400);
    expect(await errorOf(bad)).toMatch(/That list isn't valid/);
    const cursor = await post("/api/list/pages", { pages: [{ kind: "rows", group: null, after: "made-up" }] });
    expect(cursor.status).toBe(400);
    expect(await errorOf(cursor)).toMatch(/Load the list again/);
  });
});

describe("the tags route", () => {
  it("lists the tags in use, most used first, with their colors, and a list filtered by one has that many items", async () => {
    const { tags } = tagsInUseSchema.parse(await (await app.request("/api/tags")).json());
    expect(tags[0]).toMatchObject({ name: "payments", source: "azure-devops", items: 4, color: { background: "#fbfd52" } });
    const list = listSchema.parse(await (await post("/api/list", { query: { labels: ["payments"], sources: ["azure-devops"] } })).json());
    expect(list.total).toBe(tags[0]!.items);
  });
});
