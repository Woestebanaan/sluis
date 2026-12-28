import { randomBytes } from "node:crypto";
import { activityPageSchema, createDraftsResponseSchema, metaSchema, resolvedViewSchema, itemDetailSchema } from "@planner/core";
import { recordItemScan, saveBoards, saveDetectedMe, saveNamedSecret, saveSprintsAndTypes, saveSyncState, seedSampleData, upsertPeople, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPublicApp } from "./app";
import { createEventHub, type EventHub } from "./events";
import { latestScan, scanOf, SyncUnavailableError, type ScanRequester, type SyncRequester } from "./jobs";
import { quietJobs, testAppDeps } from "./test-support";

/** Keys for this test only: they seal the pretend tokens below in its in-memory database. */
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };

let db: Db;
let close: () => Promise<void>;
let settings: ReturnType<typeof testSettings>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  // What the settings hold: Jira connected, and duplicate detection on. Who I am: in Azure DevOps
  // the token's owner is the guest, but there I chose Sanne.
  settings = testSettings(
    { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "sanne@example.com", "connections.jira.projects": ["SHOP"], "ai.duplicates.enabled": true, "connections.azureDevOps.me": "sanne@example.com" },
    db,
  );
  // The secrets Jira's tokens are taken from, each with the day it runs out.
  await saveNamedSecret(db, keys, { name: "jira.read", use: "read", value: "not-a-token", expiresAt: "2027-03-01" }, new Date());
  await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "not-a-token", expiresAt: "2027-06-01" }, new Date());
  // Whom each read token belongs to, as the sync would have found: Sanne in Jira, the guest in Azure DevOps.
  await saveDetectedMe(db, "jira", "sanne@example.com", new Date());
  await saveDetectedMe(db, "azureDevOps", "ado-user:live.com#x@y.com", new Date());
  await settings.refound();
});

afterAll(async () => {
  await close();
});

const deps = () => ({ ...testAppDeps(db), values: () => settings.values() });

const request = (path = "/api/meta") => createPublicApp(deps()).request(path);

describe("GET /api/meta", () => {
  beforeAll(async () => {
    await saveSprintsAndTypes(db, "jira", {
      types: [
        { source: "jira", project: "SHOP", name: "Story", kind: "story", states: [{ name: "To Do", category: "todo" }] },
        { source: "jira", project: "SHOP", name: "Bug", kind: "bug", states: [{ name: "Done", category: "done" }] },
      ],
      sprints: [{ id: "jira:jira/37", source: "jira", name: "Sprint 37", start: "2026-10-15T08:00:00.000Z", state: "active" }],
    });
    await saveBoards(
      db,
      "jira",
      [
        {
          id: "jira:jira/42",
          source: "jira",
          name: "SHOP board",
          config: { tool: "jira", type: "scrum", projects: ["SHOP"], columns: [{ name: "To Do", category: "todo", statusIds: ["1"] }] },
        },
      ],
      { complete: true },
    );
    await upsertPeople(db, [{ id: "sanne@example.com", name: "Sanne", account: "abc" }], { source: "jira", connection: "jira" });
    await upsertPeople(db, [{ id: "ado-user:live.com#x@y.com", name: "Guest", account: "live.com#x@y.com" }], { source: "azure-devops", connection: "azureDevOps" });
    await saveSyncState(db, { source: "jira", connection: "jira" }, "SHOP", {
      lastPollAt: new Date("2026-11-06T10:00:00.000Z"),
      lastFullAt: new Date("2026-11-06T03:17:00.000Z"),
      lastError: null,
    });
    await saveSyncState(db, { source: "azure-devops", connection: "azureDevOps" }, "Phoenix", { lastError: "ADO rejected the token" });
  });

  it("returns what the plan lists, in the shape the web app will read", async () => {
    const response = await request();
    const meta = metaSchema.parse(await response.json());

    // The connections that are read, each with the day its read token runs out: Jira is the one connected here.
    expect(meta.connections).toEqual([{ name: "jira", tool: "jira", title: "Jira", writable: false, tokenExpiry: "2027-03-01" }]);
    expect(meta.projects).toContainEqual({
      source: "jira",
      connection: "jira",
      key: "SHOP",
      types: [
        { name: "Bug", kind: "bug", states: [{ name: "Done", category: "done" }] },
        { name: "Story", kind: "story", states: [{ name: "To Do", category: "todo" }] },
      ],
      lastPollAt: "2026-11-06T10:00:00.000Z",
      lastFullAt: "2026-11-06T03:17:00.000Z",
      lastError: null,
    });
    expect(meta.boards).toEqual([{ id: "jira:jira/42", source: "jira", name: "SHOP board", columns: [{ name: "To Do", category: "todo" }] }]);
    expect(meta.sprints).toEqual([{ id: "jira:jira/37", source: "jira", name: "Sprint 37", start: "2026-10-15T08:00:00.000Z", end: null, state: "active" }]);
  });

  it("includes a project with an error and no types yet, so the problem can be shown", async () => {
    const meta = metaSchema.parse(await (await request()).json());
    expect(meta.projects).toContainEqual(expect.objectContaining({ connection: "azureDevOps", key: "Phoenix", types: [], lastError: "ADO rejected the token" }));
  });

  it("says which people are me: whom I chose in a tool, else whom its read token belongs to", async () => {
    const meta = metaSchema.parse(await (await request()).json());
    expect(meta.me).toEqual(["sanne@example.com"]);
  });

  it("only calls an email an email", async () => {
    const meta = metaSchema.parse(await (await request()).json());
    // Each with the connections that know them by an account, by name and never the account itself.
    expect(meta.people).toContainEqual({ id: "sanne@example.com", name: "Sanne", email: "sanne@example.com", tools: ["jira"], connections: ["jira"] });
    expect(meta.people).toContainEqual({ id: "ado-user:live.com#x@y.com", name: "Guest", tools: ["azure-devops"], connections: ["azureDevOps"] });
  });

  it("says which connections the app can change, without saying how", async () => {
    const meta = metaSchema.parse(await (await request()).json());
    expect(meta.connections.map((one) => [one.name, one.writable])).toEqual([["jira", false]]);
    const writing = createPublicApp({ ...deps(), applier: { ...deps().applier, writable: () => [{ name: "jira", tool: "jira" as const }] } });
    expect(metaSchema.parse(await (await writing.request("/api/meta")).json()).connections.map((one) => [one.name, one.writable])).toEqual([["jira", true]]);
  });

  it("doesn't expose account ids or tool internals", async () => {
    const text = JSON.stringify(await (await request()).json());
    expect(text).not.toContain('"abc"');
    expect(text).not.toContain("statusIds");
  });
});

describe("the read routes", () => {
  let app: ReturnType<typeof createPublicApp>;
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const get = (path: string) => app.request(path);

  beforeAll(async () => {
    await seedSampleData(db);
    app = createPublicApp(deps());
  });

  it("POST /api/count says how many items a query finds, and how many there are in all", async () => {
    const all = ((await (await post("/api/count", {})).json()) as { items: number; all: number }).all;
    expect(await (await post("/api/count", { sources: ["jira"], kinds: ["bug"] })).json()).toEqual({ items: 2, all });
    // Exceptions with no filter: every item, which is what show_view tells the agent's model.
    expect(await (await post("/api/count", { also: { ids: ["jira:jira/SHOP-14"] } })).json()).toEqual({ items: all, all });
    expect(await (await post("/api/count", { where: { field: "id", in: ["jira:jira/SHOP-14", "ado:azureDevOps/1220"] } })).json()).toEqual({ items: 2, all });
  });

  it("says what's wrong with a bad query, in words", async () => {
    const response = await post("/api/count", { kinds: ["saga"] });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.stringMatching(/^That query isn't valid\. kinds\.0:/) });
  });

  it("refuses a field that doesn't exist instead of ignoring it", async () => {
    expect((await post("/api/count", { kind: ["bug"] })).status).toBe(400);
  });

  it("says when the body isn't JSON", async () => {
    const response = await post("/api/count", "{nope");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "That query isn't valid JSON." });
  });

  it("POST /api/views/resolve answers in the shape the web app reads", async () => {
    for (const view of ["graph", "list"]) {
      const response = await post("/api/views/resolve", { view, query: {} });
      expect(response.status, view).toBe(200);
      expect(resolvedViewSchema.parse(await response.json()).view).toBe(view);
    }
  });

  it("refuses a view that doesn't exist", async () => {
    expect((await post("/api/views/resolve", { view: "gantt", query: {} })).status).toBe(400);
  });

  it("GET /api/items/:id takes an id encoded, and the short one of before ids said their connection, encoded or not", async () => {
    for (const path of ["/api/items/jira:SHOP-14", "/api/items/jira%3ASHOP-14", `/api/items/${encodeURIComponent("jira:jira/SHOP-14")}`]) {
      const response = await get(path);
      expect(response.status, path).toBe(200);
      expect(itemDetailSchema.parse(await response.json()).item.id).toBe("jira:jira/SHOP-14");
    }
  });

  it("says plainly when an item doesn't exist", async () => {
    const response = await get("/api/items/jira:NOPE-1");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: expect.stringContaining("no synced item with the id jira:jira/NOPE-1") });
  });

  it("GET /api/items/:id shows a draft item by its tempId, and says when no draft makes it", async () => {
    // The api gives the new item its id; one sent is ignored.
    const drafted = await post("/api/drafts", { drafts: [{ op: { kind: "create", tempId: "new:7", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Pay with stored cards", parentId: "jira:jira/SHOP-1" } } }] });
    expect(drafted.status).toBe(201);
    const [draft] = createDraftsResponseSchema.parse(await drafted.json()).drafts;
    const tempId = draft?.op.kind === "create" ? draft.op.tempId : "";
    expect(tempId).toBe(`new:${draft?.id}`);
    const response = await get(`/api/items/${encodeURIComponent(tempId)}`);
    expect(response.status).toBe(200);
    expect(itemDetailSchema.parse(await response.json())).toMatchObject({ item: { id: tempId, title: "Pay with stored cards", draft: { isNew: true } }, linked: [expect.objectContaining({ id: "jira:jira/SHOP-1" })] });
    expect((await get("/api/items/new:7")).status).toBe(404);

    const missing = await get("/api/items/new:8");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: expect.stringContaining("No draft waits to create new:8") });
  });

  it("GET /api/activity pages through what happened, newest first", async () => {
    const first = activityPageSchema.parse(await (await get("/api/activity?limit=5")).json());
    expect(first.entries).toHaveLength(5);
    expect(first.next).toBeDefined();
    const second = activityPageSchema.parse(await (await get(`/api/activity?limit=5&before=${first.next}`)).json());
    expect(second.entries).toHaveLength(5);
    expect(Date.parse(second.entries[0]!.at)).toBeLessThanOrEqual(Date.parse(first.entries.at(-1)!.at));
    expect(second.entries.map((entry) => entry.key)).not.toContain(first.entries.at(-1)!.key);
  });

  it("GET /api/activity?search= keeps what happened to the items it names", async () => {
    const found = activityPageSchema.parse(await (await get(`/api/activity?search=${encodeURIComponent("#1207")}`)).json());
    expect(found.entries.map((entry) => entry.item?.id)).toEqual(["ado:azureDevOps/1207"]);
    const all = activityPageSchema.parse(await (await get("/api/activity?search=%20&limit=5")).json());
    expect(all.entries).toHaveLength(5);
  });

  it("says what's wrong with a bad activity request", async () => {
    const limit = await get("/api/activity?limit=5000");
    expect(limit.status).toBe(400);
    expect(await limit.json()).toEqual({ error: expect.stringMatching(/^That activity request isn't valid\. limit:/) });
    const cursor = await get("/api/activity?before=nonsense");
    expect(cursor.status).toBe(400);
    expect(await cursor.json()).toEqual({ error: expect.stringContaining("Open the activity page again") });
  });

  it("answers an unknown route in JSON, once signed in", async () => {
    const response = await get("/api/nothing");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Nothing here: GET /api/nothing." });
  });
});

describe("scanning one item for duplicates", () => {
  const app = (scans: ScanRequester) => createPublicApp({ ...deps(), scans });
  const post = async (target: ReturnType<typeof app>, id: string) =>
    target.request(`/api/items/${encodeURIComponent(id)}/duplicates/scan`, { method: "POST" });
  const get = async (target: ReturnType<typeof app>, id: string) =>
    target.request(`/api/items/${encodeURIComponent(id)}/duplicates/scan`, {});

  it("queues a scan for that item, and says how it went", async () => {
    const asked: string[] = [];
    const scans: ScanRequester = {
      requestScan: async (id) => (asked.push(id), "queued"),
      scanStatus: async () => ({ state: "done", finishedAt: "2026-11-10T08:00:00.000Z", found: 5, judged: 3, waiting: 0 }),
    };
    const response = await post(app(scans), "jira:jira/SHOP-14");
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "queued" });
    expect(asked).toEqual(["jira:jira/SHOP-14"]);
    expect(await (await get(app(scans), "jira:jira/SHOP-14")).json()).toMatchObject({ state: "done", found: 5, judged: 3 });
  });

  it("refuses a draft item", async () => {
    const draft = await post(app(quietJobs), "tmp_new1");
    expect(draft.status).toBe(400);
    expect(((await draft.json()) as { error: string }).error).toMatch(/isn't in the tool yet/);
  });

  it("refuses while duplicate detection is off, and meta says it's off", async () => {
    const asked: string[] = [];
    const scans: ScanRequester = { requestScan: async (id) => (asked.push(id), "queued"), scanStatus: async () => ({ state: "running" }) };
    const off = app(scans);
    settings.set({ "ai.duplicates.enabled": false });
    try {
      const response = await post(off, "jira:jira/SHOP-14");
      expect(response.status).toBe(409);
      expect(((await response.json()) as { error: string }).error).toMatch(/Turn it on in Settings, under AI/);
      expect(asked).toEqual([]);
      expect(await (await get(off, "jira:jira/SHOP-14")).json()).toEqual({ state: "none" });
      const meta = (await (await off.request("/api/meta", {})).json()) as { duplicates: boolean };
      expect(meta.duplicates).toBe(false);
    } finally {
      // The same app follows the settings: turned on there, it scans again.
      settings.set({ "ai.duplicates.enabled": true });
    }
    expect((await post(off, "jira:jira/SHOP-14")).status).toBe(202);
    expect(asked).toEqual(["jira:jira/SHOP-14"]);
  });
});

describe("an item's last scan", () => {
  it("is the latest that ended, its own or the scan of every open item's, and one that waits or runs comes first", async () => {
    const at = (time: string) => new Date(`2026-11-10T${time}:00.000Z`);
    const own = (state: "none" | "done" | "failed" | "running", finishedAt?: string) =>
      ({ state, ...(finishedAt ? { finishedAt: at(finishedAt).toISOString() } : {}), ...(state === "done" ? { found: 4, judged: 4 } : {}), ...(state === "failed" ? { problem: "The AI judge didn't answer." } : {}) }) as const;
    const recorded = { scannedAt: at("09:00"), found: 2 };
    expect(latestScan(own("none"), undefined)).toEqual({ state: "none" });
    // Only the scan of every open item looked at it.
    expect(latestScan(own("none"), recorded)).toEqual({ state: "done", finishedAt: at("09:00").toISOString(), found: 2 });
    expect(latestScan(own("done", "08:00"), recorded)).toEqual({ state: "done", finishedAt: at("09:00").toISOString(), found: 2 });
    // Its own scan after it, judged or failed at the judge, says so.
    expect(latestScan(own("done", "09:05"), recorded)).toMatchObject({ judged: 4 });
    expect(latestScan(own("failed", "09:05"), recorded)).toMatchObject({ state: "failed" });
    expect(latestScan(own("running"), recorded)).toEqual({ state: "running" });

    // Through the route: recorded in item_scans by any scan.
    await recordItemScan(db, "jira:jira/SHOP-14", { found: 3, at: at("09:00") });
    const route = createPublicApp(deps());
    expect(await (await route.request(`/api/items/${encodeURIComponent("jira:jira/SHOP-14")}/duplicates/scan`, {})).json()).toEqual({ state: "done", finishedAt: at("09:00").toISOString(), found: 3 });
  });
});

describe("a scan job's state", () => {
  it("reads pg-boss's states, and a failure's message without its stack", () => {
    expect(scanOf(undefined)).toEqual({ state: "none" });
    expect(scanOf({ state: "retry", output: {}, completedOn: null })).toEqual({ state: "queued" });
    expect(scanOf({ state: "active", output: {}, completedOn: null })).toEqual({ state: "running" });
    const finished = new Date("2026-11-10T08:00:00Z");
    expect(scanOf({ state: "completed", output: { found: 10, judged: 10 }, completedOn: finished })).toEqual({ state: "done", finishedAt: finished.toISOString(), found: 10, judged: 10 });
    expect(scanOf({ state: "failed", output: { message: "jira:jira/SHOP-9 is done.", stack: "at scanItem (...)" }, completedOn: finished })).toEqual({
      state: "failed",
      finishedAt: finished.toISOString(),
      problem: "jira:jira/SHOP-9 is done.",
    });
  });
});

describe("POST /api/sync", () => {
  const withSync = async (requestSync: SyncRequester["requestSync"]) =>
    createPublicApp({ ...deps(), sync: { requestSync } }).request("/api/sync", { method: "POST" });

  it("queues a sync", async () => {
    const response = await withSync(async () => "queued");
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "queued" });
  });

  it("says when one is already waiting", async () => {
    expect(await (await withSync(async () => "already-queued")).json()).toEqual({ status: "already-queued" });
  });

  it("says what to do when the worker has never run", async () => {
    const response = await withSync(async () => {
      throw new SyncUnavailableError("Start the worker, then try again.");
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Start the worker, then try again." });
  });

  it("hides anything else behind the general message", async () => {
    const response = await withSync(async () => {
      throw new Error("secret detail");
    });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret detail");
  });
});

describe("GET /api/events", () => {
  /** Reads the stream until `done` says enough, then cancels it. */
  async function readUntil(response: Response, done: (text: string) => boolean): Promise<string> {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 5_000;
    while (!done(text)) {
      if (Date.now() > deadline) throw new Error(`Timed out. Got: ${text}`);
      const { value, done: ended } = await reader.read();
      if (ended) break;
      text += decoder.decode(value);
    }
    await reader.cancel();
    return text;
  }

  it("forwards events to an open stream, and stops listening when it closes", async () => {
    const hub = createEventHub();
    let listening = 0;
    const events: EventHub = {
      publish: hub.publish,
      subscribe: (listener) => {
        listening += 1;
        const stop = hub.subscribe(listener);
        return () => {
          listening -= 1;
          stop();
        };
      },
    };
    const app = createPublicApp({ ...deps(), events });
    const response = await app.request("/api/events", {});
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const reading = readUntil(response, (text) => text.includes("sync.finished"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    hub.publish({ type: "sync.finished", changed: true });
    const text = await reading;
    expect(text).toContain("event: ready");
    expect(text).toContain('event: planner\ndata: {"type":"sync.finished","changed":true}');
    await vi.waitFor(() => expect(listening).toBe(0));
  });

  it("keeps an idle stream open with comments", async () => {
    const app = createPublicApp({ ...deps(), heartbeatMs: 5 });
    const response = await app.request("/api/events", {});
    expect(await readUntil(response, (text) => text.includes(": still here"))).toContain(": still here");
  });
});

describe("the routes that change things", () => {
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    createPublicApp(deps()).request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const edit = { op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "x" } } };

  it("refuse a change another site started, by Sec-Fetch-Site", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const response = await post("/api/edits", edit, { "sec-fetch-site": site });
      expect(response.status, site).toBe(403);
      expect(await response.json()).toEqual({ error: "This change came from another site, so it was refused. Make it from the app itself." });
    }
    expect((await post("/api/sync", {}, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });

  it("refuse a change from another origin when the browser only sends Origin", async () => {
    expect((await post("/api/edits", edit, { origin: "https://evil.example", host: "sluis.example.com" })).status).toBe(403);
    expect((await post("/api/edits", edit, { origin: "null", host: "sluis.example.com" })).status).toBe(403);
  });

  it("let the app's own page through, and requests that don't come from a page", async () => {
    // No write token in these tests, so the edit fails, but it got past the checks.
    const cases: Record<string, string>[] = [{ "sec-fetch-site": "same-origin" }, { origin: "https://sluis.example.com", host: "sluis.example.com" }, {}];
    for (const headers of cases) {
      const response = await post("/api/edits", edit, headers);
      expect(response.status, JSON.stringify(headers)).toBe(200);
      expect(await response.json()).toMatchObject({ result: { status: "failed", error: expect.stringContaining("no write token for it") } });
    }
  });

  it("leave reads alone", async () => {
    const response = await createPublicApp(deps()).request("/api/meta", { headers: { "sec-fetch-site": "cross-site" } });
    expect(response.status).toBe(200);
  });

  it("say what's wrong with a change they can't read", async () => {
    const response = await post("/api/edits", { op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { colour: "red" } } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.stringMatching(/^That edit isn't valid\. op\.fields: Unrecognized key/) });
    expect((await post("/api/drafts/apply", { draftIds: [] })).status).toBe(400);
  });

  it("answer 404 for a draft or change that doesn't exist", async () => {
    expect((await post("/api/drafts/nope/discard", {})).status).toBe(404);
    expect((await post("/api/changes/nope/revert", {})).status).toBe(404);
  });
});

describe("while AI is off (CLAUDE.md, hard rule 10)", () => {
  const ask = (app: ReturnType<typeof createPublicApp>, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  it("answers none of the routes that are for a model, whatever they'd do, and does once a chat model is set", async () => {
    const off = createPublicApp({ ...testAppDeps(db), values: () => testSettings({ "ai.duplicates.enabled": true }).values() });
    for (const [method, path] of [
      ["GET", "/api/memories"],
      ["GET", "/api/memories/title"],
      ["PATCH", "/api/memories/title"],
      ["GET", "/api/memories/changes/mch_1"],
      ["GET", "/api/skills"],
      ["POST", "/api/skills/pages/use"],
      ["GET", "/api/mcp-servers"],
      ["POST", "/api/mcp-servers/playwright/look"],
      ["GET", "/api/chats"],
      ["DELETE", "/api/chats"],
      ["GET", "/api/settings/proposals/spr_1"],
      ["POST", "/api/settings/proposals/spr_1/apply"],
      ["GET", "/api/terminals/proposals/tpr_1"],
      ["GET", "/api/terminals/reads"],
      ["POST", "/api/terminals/reads/trd_1/allow"],
    ] as const) {
      const response = await ask(off, method, path);
      expect([method, path, response.status]).toEqual([method, path, 409]);
      expect(((await response.json()) as { error: string }).error).toBe("AI is off, so this isn't there. It's on once a chat model is set in Settings, under AI: its address and its name.");
    }
    // What isn't a model's answers as ever: the meta, which says AI is off, and the duplicates by words.
    expect(metaSchema.parse(await (await ask(off, "GET", "/api/meta")).json()).ai).toBe(false);
    expect((await ask(off, "GET", "/api/items/jira:SHOP-14/duplicates/scan")).status).toBe(200);

    const on = createPublicApp({ ...testAppDeps(db), values: () => testSettings({ "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen" }).values() });
    expect((await ask(on, "GET", "/api/memories")).status).toBe(200);
    expect((await ask(on, "GET", "/api/chats")).status).toBe(200);
    expect(metaSchema.parse(await (await ask(on, "GET", "/api/meta")).json()).ai).toBe(true);
  });
});

describe("the tools in use (PLAN.md M40, part 2)", () => {
  it("are those whose items are here, and one connected before anything is read from it", async () => {
    const tools = async (values: Parameters<typeof testSettings>[0]) =>
      metaSchema.parse(await (await createPublicApp({ ...testAppDeps(db), values: () => testSettings(values).values() }).request("/api/meta")).json()).tools;
    // The sample data is Jira's and Azure DevOps', with nothing connected.
    expect(await tools({})).toEqual(["jira", "azure-devops"]);
    expect(await tools({ "connections.github.projects": ["acme/1"] })).toEqual(["jira", "azure-devops", "github"]);
  });
});
