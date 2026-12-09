import { TREE_LINKS_MAX, treeLevelSchema, treeLinksSchema, treeRevealSchema, treeSearchSchema } from "@planner/core";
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

describe("the graph's routes", () => {
  it("serve a level, its children and the next page", async () => {
    const response = await post("/api/tree/level", { parent: null });
    expect(response.status).toBe(200);
    const top = treeLevelSchema.parse(await response.json());
    expect(top).toMatchObject({ parent: null, offset: 0, filtered: false });
    expect(top.cards.length).toBeGreaterThan(0);
    const epic = treeLevelSchema.parse(await (await post("/api/tree/level", { parent: "jira:SHOP-1", hideDone: true, query: { kinds: ["story"] } })).json());
    expect(epic.filtered).toBe(true);
    expect(epic.cards.every((card) => card.kind === "item" && card.item.kind === "story" && card.item.status !== "done")).toBe(true);
  });

  it("say what's wrong with a bad request or cursor", async () => {
    const bad = await post("/api/tree/level", { parent: 3 });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/That graph level isn't valid/);
    const cursor = await post("/api/tree/level", { parent: null, after: "made-up" });
    expect(cursor.status).toBe(400);
    expect(((await cursor.json()) as { error: string }).error).toMatch(/Open the level again/);
  });

  it("open at an item, and say when there's no such item", async () => {
    const reveal = treeRevealSchema.parse(await (await post("/api/tree/reveal", { id: "jira:SHOP-14" })).json());
    expect(reveal).toMatchObject({ id: "jira:SHOP-14", hidden: null, path: ["jira:SHOP-1"] });
    expect(reveal.levels.map((level) => level.parent)).toEqual([null, "jira:SHOP-1"]);
    const missing = await post("/api/tree/reveal", { id: "jira:NOPE-1" });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: string }).error).toMatch(/no synced item jira:NOPE-1/);
  });

  it("search, with each match's place", async () => {
    const found = treeSearchSchema.parse(await (await post("/api/tree/search", { text: "SHOP-14" })).json());
    expect(found.matches[0]).toEqual({ id: "jira:SHOP-14", path: ["jira:SHOP-1"] });
    expect((await post("/api/tree/search", { text: "  " })).status).toBe(400);
  });

  it("send the links between the cards, and refuse too many cards", async () => {
    const response = await post("/api/tree/links", { ids: ["jira:SHOP-14", "jira:SHOP-15", "jira:SHOP-25"] });
    expect(response.status).toBe(200);
    expect(treeLinksSchema.parse(await response.json()).links).toEqual([expect.objectContaining({ from: "jira:SHOP-15", to: "jira:SHOP-14", type: "blocks" })]);
    const tooMany = await post("/api/tree/links", { ids: Array.from({ length: TREE_LINKS_MAX + 1 }, (_, i) => `jira:SHOP-${i}`) });
    expect(tooMany.status).toBe(400);
  });
  it("POST /api/plan/critical-path answers over the planned items, and says what's wrong with a bad request", async () => {
    const response = await post("/api/plan/critical-path", { end: "ado:1207" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { end: string; days: string; path: { id: string; room: number }[]; linked: number };
    expect(body).toMatchObject({ end: "ado:1207", days: "calendar", linked: 8 });
    expect(body.path.map((step) => step.id)).toEqual(["ado:1215", "ado:1207"]);
    expect((await post("/api/plan/critical-path", { days: "fortnights" })).status).toBe(400);
  });

  it("POST /api/tree/levels gives each card the span of what's planned below it when asked", async () => {
    const response = await post("/api/tree/levels", { query: { planned: true }, spans: true, pages: [{ parent: null }] });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { levels: { cards: { item?: { id: string }; below?: { start: string; end: string } }[] }[] };
    expect(body.levels[0]!.cards.find((card) => card.item?.id === "ado:101")?.below).toEqual({ start: "2026-01-26", end: "2026-03-06" });
  });
});
