import { createDraftsResponseSchema, draftListSchema, draftResponseSchema, itemDetailSchema } from "@planner/core";
import { saveDrafts, seedSampleData, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createFakeWriters } from "./apply/writers";
import { testAppDeps } from "./test-support";

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  const applier = createApplier({ db, writers: createFakeWriters(db), log: () => {} });
  app = createPublicApp({ ...testAppDeps(db), applier });
});

afterEach(async () => {
  await close();
});

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const titleDraft = (title: string) => ({ op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title } }, reason: "Shorter." });

async function makeDrafts(...titles: string[]) {
  const response = await send("POST", "/api/drafts", { drafts: titles.map(titleDraft), summary: "By hand" });
  expect(response.status).toBe(201);
  return createDraftsResponseSchema.parse(await response.json());
}

describe("drafts made by hand", () => {
  it("are stored, listed and change nothing in the tool", async () => {
    const made = await makeDrafts("Delivery date in the cart");
    expect(made.drafts[0]).toMatchObject({ author: "me", state: "open", summary: expect.stringContaining("change the title to Delivery date in the cart") });

    const list = draftListSchema.parse(await (await send("GET", "/api/drafts")).json());
    expect(list.drafts.map((d) => d.id)).toEqual([made.drafts[0]!.id]);
    const item = (await (await send("GET", "/api/items/jira:SHOP-14")).json()) as { item: { title: string } };
    expect(item.item.title).toBe("Show the delivery date on the cart page");
  });

  it("are refused with every problem when they don't fit", async () => {
    const response = await send("POST", "/api/drafts", { drafts: [titleDraft("ok"), { op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Shipped" } } }] });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'Draft 2: "Shipped" isn\'t a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.',
      problems: [{ index: 1, message: expect.any(String) }],
    });
  });

  it("can be filtered by state", async () => {
    await makeDrafts("One", "Two");
    expect((await send("GET", "/api/drafts?state=applied")).status).toBe(200);
    expect(draftListSchema.parse(await (await send("GET", "/api/drafts?state=applied")).json()).drafts).toEqual([]);
    expect(draftListSchema.parse(await (await send("GET", "/api/drafts?state=open")).json()).drafts).toHaveLength(2);
    expect((await send("GET", "/api/drafts?state=sideways")).status).toBe(400);
  });
});

describe("editing and applying drafts", () => {
  it("edits an open draft", async () => {
    const [draft] = (await makeDrafts("One")).drafts;
    const response = await send("PATCH", `/api/drafts/${draft!.id}`, { op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Better" } }, reason: "Even shorter." });
    expect(response.status).toBe(200);
    expect(draftResponseSchema.parse(await response.json()).draft).toMatchObject({ reason: "Even shorter.", op: { fields: { title: "Better" } } });
    expect((await send("PATCH", `/api/drafts/${draft!.id}`, {})).status).toBe(400);
    expect((await send("PATCH", "/api/drafts/nope", { reason: "x" })).status).toBe(404);
  });

  it("applies a selection and answers per draft", async () => {
    const made = await makeDrafts("One");
    const response = await send("POST", "/api/drafts/apply", { draftIds: [made.drafts[0]!.id, "nope"] });
    const { results } = (await response.json()) as { results: { status: string; draftId: string }[] };
    expect(results.map((r) => [r.draftId, r.status])).toEqual([
      ["nope", "skipped"],
      [made.drafts[0]!.id, "applied"],
    ]);
    const applied = draftListSchema.parse(await (await send("GET", "/api/drafts?state=applied")).json());
    expect(applied.drafts[0]).toMatchObject({ id: made.drafts[0]!.id, state: "applied" });
  });
});

describe("ids written the short way, as before they said their connection (PLAN.md M40)", () => {
  it("mean the items they meant then: a draft is stored with the ids of now", async () => {
    const response = await send("POST", "/api/drafts", {
      drafts: [
        { op: { kind: "update", itemId: "jira:SHOP-14", fields: { parentId: "jira:SHOP-1" } }, reason: "Short ids" },
        { op: { kind: "local-link", relation: { from: "jira:SHOP-14", to: "ado:1207", type: "relates", source: { system: "app", rawType: "relates" } } }, reason: "Short ids" },
      ],
    });
    expect(response.status).toBe(201);
    const { drafts } = draftListSchema.parse(await (await send("GET", "/api/drafts")).json());
    expect(drafts.map((draft) => draft.op)).toEqual(
      expect.arrayContaining([
        { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: "jira:jira/SHOP-1" } },
        expect.objectContaining({ kind: "local-link", relation: expect.objectContaining({ from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1207" }) }),
      ]),
    );
  });

  it("an item's fields are edited by the short id too", async () => {
    expect((await send("POST", "/api/items/jira%3ASHOP-14/draft", { fields: { points: 3 } })).status).toBe(200);
    const { drafts } = draftListSchema.parse(await (await send("GET", "/api/drafts")).json());
    expect(drafts).toEqual([expect.objectContaining({ op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { points: 3 } } })]);
  });
});

describe("an item's fields edited in its details", () => {
  const edit = (body: unknown, id = "jira:jira/SHOP-14") => send("POST", `/api/items/${encodeURIComponent(id)}/draft`, body);
  const detail = async () => itemDetailSchema.parse(await (await send("GET", "/api/items/jira:SHOP-14")).json());
  const waiting = async () => draftListSchema.parse(await (await send("GET", "/api/drafts")).json()).drafts;

  it("go into one draft of mine, and the details show them drafted, not in the tool", async () => {
    expect((await edit({ fields: { state: "In Progress" } })).status).toBe(200);
    expect((await edit({ fields: { points: 5 }, reason: "Bigger than it looked." })).status).toBe(200);

    const [draft, ...others] = await waiting();
    expect(others).toEqual([]);
    expect(draft).toMatchObject({ author: "me", reason: "Bigger than it looked.", op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "In Progress", points: 5 } } });
    const shown = await detail();
    expect(shown.item.source.state).toBe("To Do");
    expect(shown.drafted).toMatchObject({ source: { state: "In Progress" }, status: "in_progress", estimate: { points: 5 }, draft: { draftIds: [draft!.id] } });
    expect(shown.drafts[0]).toMatchObject({ id: draft!.id, op: draft!.op, baseRevision: shown.item.source.revision });

    // A drafted parent comes along, as the tool's parent does.
    expect((await edit({ fields: { parentId: "jira:jira/SHOP-9" } })).status).toBe(200);
    expect((await detail()).linked.map((other) => other.id)).toEqual(expect.arrayContaining(["jira:jira/SHOP-1", "jira:jira/SHOP-9"]));
  });

  it("change the agent's draft where it sets the field, and take fields out", async () => {
    const clock = { now: () => new Date(), newId: (prefix: string) => `${prefix}_${crypto.randomUUID()}` };
    const agents = await saveDrafts(db, { author: "agent", drafts: [{ op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Done", priority: 1 } }, reason: "Shipped last week." }] }, clock);
    if (!agents.ok) throw new Error("The agent's draft wasn't saved.");
    const agentsId = agents.drafts[0]!.id;

    const changed = (await (await edit({ fields: { state: "In Review" } })).json()) as { drafts: { id: string }[] };
    expect(changed.drafts.map((d) => d.id)).toEqual([agentsId]);
    expect((await waiting()).map((d) => [d.id, d.author, d.op])).toEqual([[agentsId, "agent", { kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "In Review", priority: 1 } }]]);

    expect((await edit({ keep: ["priority"], fields: { state: "To Do" } })).status).toBe(200);
    expect(await waiting()).toEqual([]);
    expect((await detail()).drafted).toBeUndefined();
  });

  it("are refused when a value doesn't fit, and for an item there's no such thing as", async () => {
    const wrong = await edit({ fields: { state: "Shipped" } });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toContain('"Shipped" isn\'t a status of Story in SHOP.');
    expect((await edit({ fields: { points: 1 } }, "jira:jira/SHOP-999")).status).toBe(404);
    expect((await edit({})).status).toBe(400);
    expect(await waiting()).toEqual([]);
  });
});
