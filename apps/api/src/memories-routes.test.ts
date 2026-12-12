import { DEFAULT_SETTINGS, FIELD_AGENTS, FIELD_NAMES, fieldAgentSchema, fieldAgentsResponseSchema, memoryChangeSavedSchema, memoryChangeSchema, type FieldName, type MemoryProposalRequest, type PlannerEvent } from "@planner/core";
import { proposeMemoryChange, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createFakeWriters } from "./apply/writers";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import { registerMemoryRoutes } from "./memories-routes";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const applier = createApplier({ db, writers: createFakeWriters(db), log: () => {} });
  app = createPublicApp({ db, env, events: createEventHub(), sync: { requestSync: async () => "queued", stop: async () => {} }, applier });
});

afterEach(async () => {
  await close();
});

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
const agentOf = async (response: Response) => fieldAgentSchema.parse(await response.json());

describe("the fields' memories on the public port", () => {
  it("lists every field with its agent: the title's and the description's memory from the start", async () => {
    const response = await send("GET", "/api/memories");
    expect(response.status).toBe(200);
    const { fields, agentsOn } = fieldAgentsResponseSchema.parse(await response.json());
    // Fields have their agents unless the setting says otherwise.
    expect(agentsOn).toBe(true);
    expect(fields.map((one) => one.field)).toEqual([...FIELD_NAMES]);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description"]);
    expect(fields[0]).toMatchObject({ label: "Title", kind: "write", fromStart: true, memory: { task: FIELD_AGENTS.title.task, ownTask: false, on: true, entries: [], changedBy: null } });
    expect(fields.find((one) => one.field === "priority")).toMatchObject({ label: "Priority", kind: "choose", proposedTask: FIELD_AGENTS.priority.task, memory: null });
  });

  it("defines a memory from its task, changes it as mine, and reads it back", async () => {
    const defined = await send("PATCH", "/api/memories/priority", { task: " Say how urgent. " });
    expect(defined.status).toBe(200);
    expect((await agentOf(defined)).memory).toMatchObject({ task: "Say how urgent.", ownTask: true, on: true, changedBy: "me" });

    const kept = await agentOf(await send("PATCH", "/api/memories/priority", { entries: [{ text: "A security bug is at least High." }] }));
    expect(kept.memory?.entries).toEqual([{ id: expect.any(String), text: "A security bug is at least High.", by: "me", at: expect.any(String) }]);
    expect(await agentOf(await send("GET", "/api/memories/priority"))).toEqual(kept);

    // The whole list as it should be: the one that stays keeps who wrote it and when.
    const [first] = kept.memory!.entries;
    const more = await agentOf(await send("PATCH", "/api/memories/priority", { entries: [{ id: first!.id, text: first!.text }, { text: "Internal tools are never above Medium." }], on: false }));
    expect(more.memory).toMatchObject({ on: false, entries: [first, { text: "Internal tools are never above Medium.", by: "me" }] });
  });

  it("says in words why a change isn't kept, and keeps what was there", async () => {
    const refused = async (field: string, body: unknown, status: number, words: RegExp) => {
      const response = await send("PATCH", `/api/memories/${field}`, body);
      expect([field, body, response.status]).toEqual([field, body, status]);
      expect(((await response.json()) as { error: string }).error).toMatch(words);
    };
    await refused("points", { on: true }, 409, /Points has no agent yet. Give it a task first/);
    await refused("title", { entries: [{ text: "In Dutch." }, { text: "In Dutch." }] }, 409, /is there twice/);
    await refused("priority", { task: "Say how urgent.", mayAsk: true }, 409, /can always ask/);
    // Made up for this test: it opens nothing.
    await refused("title", { entries: [{ text: `Use ghp_${"a1B2".repeat(9)} for Jira.` }] }, 409, /belong in Settings, under Secrets/);
    await refused("title", {}, 400, /Send what should change/);
    await refused("title", { task: "a".repeat(2_001) }, 400, /at most 2,000 characters/);
    await refused("title", { entries: [{ text: "a".repeat(301) }] }, 400, /at most 300 characters/);
    await refused("title", { colour: "red" }, 400, /isn't valid/);
    await refused("mood", { task: "Say something." }, 404, /There's no field "mood" to have a memory\. The fields are: title, description/);
    expect((await send("PATCH", "/api/memories/title", "{")).status).toBe(400);

    const { fields } = fieldAgentsResponseSchema.parse(await (await send("GET", "/api/memories")).json());
    expect(fields.filter((one) => one.memory?.changedBy)).toEqual([]);
  });

  it("takes a memory away: gone where I defined it, back to how sluis came with it for the title", async () => {
    await send("PATCH", "/api/memories/priority", { task: "Say how urgent." });
    await send("PATCH", "/api/memories/title", { task: "Write a title in Dutch.", entries: [{ text: "No abbreviations." }] });

    const gone = await send("DELETE", "/api/memories/priority");
    expect(gone.status).toBe(200);
    expect((await agentOf(gone)).memory).toBeNull();

    expect((await agentOf(await send("DELETE", "/api/memories/title"))).memory).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, on: true, entries: [], changedBy: null });
    // Nothing to take away is no problem.
    expect((await send("DELETE", "/api/memories/title")).status).toBe(200);
    expect((await send("DELETE", "/api/memories/mood")).status).toBe(404);
  });

  it("tells open pages about each change, and about nothing when nothing changed", async () => {
    const events: PlannerEvent[] = [];
    const told = new Hono();
    registerMemoryRoutes(told, { db, announce: async (event) => void events.push(event), now: () => new Date("2026-12-12T09:00:00Z") });
    const call = (method: string, path: string, body?: unknown) => told.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

    expect((await agentOf(await call("PATCH", "/api/memories/title", { on: false }))).memory).toMatchObject({ on: false, changedAt: "2026-12-12T09:00:00.000Z" });
    await call("PATCH", "/api/memories/points", { on: true });
    await call("GET", "/api/memories");
    await call("DELETE", "/api/memories/title");
    await call("DELETE", "/api/memories/title");
    expect(events).toEqual([{ type: "memories.changed" }, { type: "memories.changed" }]);
  });

  it("says whether fields have their agents at all, as the setting has it now", async () => {
    let on = false;
    const set = new Hono();
    registerMemoryRoutes(set, { db, values: () => ({ ...DEFAULT_SETTINGS, "ai.memories.enabled": on }) });
    const read = async () => fieldAgentsResponseSchema.parse(await (await set.request("/api/memories")).json());
    expect((await read()).agentsOn).toBe(false);
    // The memories are there all the same, to look at and to change.
    expect((await read()).fields.filter((one) => one.memory?.on).map((one) => one.field)).toEqual(["title", "description"]);
    on = true;
    expect((await read()).agentsOn).toBe(true);
  });

  it("still answers when open pages can't be told", async () => {
    const quiet = new Hono();
    registerMemoryRoutes(quiet, { db, announce: async () => Promise.reject(new Error("no listeners")) });
    const response = await quiet.request("/api/memories/title", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: false }) });
    expect(response.status).toBe(200);
  });
});

describe("a change the chat agent proposed, and my click (remember)", () => {
  const NOW = new Date("2026-12-12T09:00:00Z");
  /** As the agent's port keeps one: waiting, or saved at once while asking is off. */
  const proposed = async (field: FieldName, request: MemoryProposalRequest, ask = true) => {
    const result = await proposeMemoryChange(db, field, request, ask, NOW);
    if ("problem" in result) throw new Error(result.problem);
    return result.change;
  };
  const list = async () => fieldAgentsResponseSchema.parse(await (await send("GET", "/api/memories")).json());

  it("shows with the memories while it waits, and by itself for its conversation", async () => {
    expect((await list()).fromAgent).toEqual([]);
    const change = await proposed("title", { action: "add", text: "Titles are in Dutch.", reason: "You said so." });
    expect((await list()).fromAgent).toEqual([change]);
    expect(memoryChangeSchema.parse(await (await send("GET", `/api/memories/changes/${change.id}`)).json())).toEqual(change);

    const none = await send("GET", "/api/memories/changes/mch_none");
    expect([none.status, await none.json()]).toEqual([404, { error: "That change to a memory isn't kept anymore. Ask the agent again if you still want it." }]);
  });

  it("is saved at my click, as the agent's, and a second click changes nothing", async () => {
    const change = await proposed("title", { action: "add", text: "Titles are in Dutch." });
    const response = await send("POST", `/api/memories/changes/${change.id}/save`);
    expect(response.status).toBe(200);
    const saved = memoryChangeSavedSchema.parse(await response.json());
    expect(saved.change).toMatchObject({ id: change.id, status: "saved", seen: true });
    expect(saved.agent.memory).toMatchObject({ entries: [{ text: "Titles are in Dutch.", by: "agent" }], changedBy: "agent" });
    expect((await list()).fromAgent).toEqual([]);

    expect((await send("POST", `/api/memories/changes/${change.id}/save`)).status).toBe(200);
    expect((await agentOf(await send("GET", "/api/memories/title"))).memory?.entries).toHaveLength(1);
    expect((await send("POST", "/api/memories/changes/mch_none/save")).status).toBe(404);
  });

  it("is dropped at my click, and can't be saved after that", async () => {
    const change = await proposed("title", { action: "switch_off" });
    const dropped = await send("POST", `/api/memories/changes/${change.id}/drop`);
    expect(memoryChangeSchema.parse(await dropped.json())).toMatchObject({ status: "dropped", seen: true });
    expect((await agentOf(await send("GET", "/api/memories/title"))).memory?.on).toBe(true);

    const late = await send("POST", `/api/memories/changes/${change.id}/save`);
    expect([late.status, await late.json()]).toEqual([409, { error: "You chose not to save this change. Ask the agent again if you want it after all." }]);
    expect((await send("POST", "/api/memories/changes/mch_none/drop")).status).toBe(404);
  });

  it("says why when the memory moved since it was proposed, and keeps it waiting", async () => {
    const before = await agentOf(await send("PATCH", "/api/memories/title", { entries: [{ text: "Titles are in Dutch." }] }));
    const change = await proposed("title", { action: "remove", entry: 1 });
    const [entry] = before.memory!.entries;
    await send("PATCH", "/api/memories/title", { entries: [{ id: entry!.id, text: "Titles are in Dutch, always." }] });

    const response = await send("POST", `/api/memories/changes/${change.id}/save`);
    expect([response.status, await response.json()]).toEqual([409, { error: "What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again." }]);
    expect((await list()).fromAgent).toMatchObject([{ id: change.id, status: "waiting" }]);
    expect((await agentOf(await send("GET", "/api/memories/title"))).memory?.entries.map((one) => one.text)).toEqual(["Titles are in Dutch, always."]);
  });

  it("wants looking at when it was saved without asking, until I say I saw it", async () => {
    const saved = await proposed("title", { action: "add", text: "Titles are in Dutch." }, false);
    const waiting = await proposed("description", { action: "switch_off" });
    expect((await list()).fromAgent.map((one) => [one.id, one.status])).toEqual(expect.arrayContaining([[saved.id, "saved"], [waiting.id, "waiting"]]));

    expect(await (await send("POST", "/api/memories/changes/seen")).json()).toEqual({ seen: 1 });
    // What waits still does.
    expect((await list()).fromAgent.map((one) => one.id)).toEqual([waiting.id]);
    expect(await (await send("POST", "/api/memories/changes/seen")).json()).toEqual({ seen: 0 });
  });

  it("tells open pages about a click that changed something", async () => {
    const events: PlannerEvent[] = [];
    const told = new Hono();
    registerMemoryRoutes(told, { db, announce: async (event) => void events.push(event), now: () => NOW });
    const post = (path: string) => told.request(path, { method: "POST" });
    const first = await proposed("title", { action: "add", text: "Titles are in Dutch." });
    const second = await proposed("title", { action: "switch_off" });

    await post(`/api/memories/changes/${first.id}/save`);
    await post(`/api/memories/changes/${second.id}/drop`);
    await post("/api/memories/changes/mch_none/save");
    await post("/api/memories/changes/seen");
    expect(events).toEqual([{ type: "memories.changed" }, { type: "memories.changed" }]);
  });
});
