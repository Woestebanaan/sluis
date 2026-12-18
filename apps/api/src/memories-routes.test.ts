/**
 * The memories on the public port (memories-routes.ts; PLAN.md M30): the fields' memories and
 * the general knowledge, changed as me, with whether the settings have them used; the file they're kept in, opened in an editor and read
 * with its mistakes; and my click on a change the chat agent proposed. The memories are kept in
 * memory here, and in a real memories.jsonc in a folder of the test's own where the file counts.
 */
import {
  DEFAULT_SETTINGS,
  FIELD_AGENTS,
  FIELD_NAMES,
  fieldAgentSchema,
  knowledgeSchema,
  MemoriesFileError,
  memoriesViewSchema,
  memoryChangeSavedSchema,
  memoryChangeSchema,
  withKnowledge,
  type MemoryName,
  type MemoryProposalRequest,
  type PlannerEvent,
} from "@planner/core";
import { proposeMemoryChange, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { memoriesInMemory, openMemoriesStore, type MemoriesStore } from "@planner/memories";
import { Hono } from "hono";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createFakeWriters } from "./apply/writers";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import { registerMemoryRoutes } from "./memories-routes";

const env: ApiEnv = {};
/** What a field keeps in mind as sluis comes: the rules it comes with, as sluis's. */
const rulesOf = (field: keyof typeof FIELD_AGENTS) => FIELD_AGENTS[field].rules.map((text) => ({ id: expect.any(String), text, by: "sluis", at: null }));

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;
/** The memories the app has, kept in memory: a test reaches them as the agent's port would. */
let memories: MemoriesStore;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const applier = createApplier({ db, writers: createFakeWriters(db), log: () => {} });
  memories = memoriesInMemory();
  app = createPublicApp({ db, env, events: createEventHub(), sync: { requestSync: async () => "queued", stop: async () => {} }, applier, memories: { memories } });
});

afterEach(async () => {
  await close();
});

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
const agentOf = async (response: Response) => fieldAgentSchema.parse(await response.json());
const knowledgeOf = async (response: Response) => knowledgeSchema.parse(await response.json());
const viewOf = async (response: Response) => memoriesViewSchema.parse(await response.json());
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;
/** The routes on a Hono of the test's own, with what it gives them. */
const routes = (deps: Omit<Parameters<typeof registerMemoryRoutes>[1], "db">) => {
  const own = new Hono();
  registerMemoryRoutes(own, { db, ...deps });
  return (method: string, at: string, body?: unknown) => own.request(at, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
};

describe("the fields' memories on the public port", () => {
  it("lists every field with its agent: the title's and the description's memory from the start", async () => {
    const response = await send("GET", "/api/memories");
    expect(response.status).toBe(200);
    const { fields, agentsOn, knowledgeOn, knowledge, file } = await viewOf(response);
    // Fields have their agents unless the setting says otherwise.
    expect(agentsOn).toBe(true);
    // The agent knows nothing yet, and reads the list once there is one, unless the setting says otherwise.
    expect(knowledgeOn).toBe(true);
    expect(knowledge).toEqual({ entries: [] });
    // Where they're kept, and that this api has nothing to open a file with.
    expect(file).toEqual({ path: memories.file, canOpen: false, problems: [] });
    // The item's fields, then the New item dialog's own: its title and description, which sluis comes with a memory for too, and its parent, which has none until I give it one.
    expect(fields.map((one) => one.field)).toEqual([...FIELD_NAMES, "newTitle", "newDescription", "newParent"]);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description", "newTitle", "newDescription"]);
    expect(fields[0]).toMatchObject({ label: "Title", kind: "write", fromStart: true, memory: { task: FIELD_AGENTS.title.task, ownTask: false, on: true, entries: rulesOf("title"), asCame: true } });
    expect(fields.find((one) => one.field === "priority")).toMatchObject({ label: "Priority", kind: "choose", proposedTask: FIELD_AGENTS.priority.task, memory: null });
  });

  it("defines a memory from its task, changes it as mine, and reads it back", async () => {
    const defined = await send("PATCH", "/api/memories/priority", { task: " Say how urgent. " });
    expect(defined.status).toBe(200);
    expect((await agentOf(defined)).memory).toMatchObject({ task: "Say how urgent.", ownTask: true, on: true, asCame: false });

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

    const { fields } = await viewOf(await send("GET", "/api/memories"));
    expect(fields.filter((one) => one.memory && !one.memory.asCame)).toEqual([]);
  });

  it("changes the New item dialog's description agent and what it follows, and puts it back as sluis came with it", async () => {
    const before = await agentOf(await send("GET", "/api/memories/newDescription"));
    expect(before).toMatchObject({ field: "newDescription", label: "New item description", kind: "write", writes: "description", place: "newItem", proposedTask: FIELD_AGENTS.newDescription.task, memory: { follows: ["description"], asCame: true } });

    const changed = await send("PATCH", "/api/memories/newDescription", { follows: ["description", "title"], entries: [{ text: "Always a ## Steps heading." }] });
    expect(changed.status).toBe(200);
    expect((await agentOf(changed)).memory).toMatchObject({ follows: ["description", "title"], entries: [{ text: "Always a ## Steps heading.", by: "me" }], asCame: false });
    expect((await agentOf(await send("GET", "/api/memories/newDescription"))).memory?.follows).toEqual(["description", "title"]);
    // An empty list follows none; null is as sluis comes.
    expect((await agentOf(await send("PATCH", "/api/memories/newDescription", { follows: [] }))).memory?.follows).toEqual([]);
    expect((await agentOf(await send("PATCH", "/api/memories/newDescription", { follows: null }))).memory?.follows).toEqual(["description"]);
    // The item's Description is left as it was.
    expect((await agentOf(await send("GET", "/api/memories/description"))).memory).toMatchObject({ follows: [], asCame: true });

    const back = await agentOf(await send("DELETE", "/api/memories/newDescription"));
    expect(back.memory).toEqual({ task: FIELD_AGENTS.newDescription.task, ownTask: false, on: true, mayAsk: false, follows: ["description"], entries: rulesOf("newDescription"), asCame: true });
  });

  it("keeps nothing in mind once I take the rules sluis comes with away, and has them back with the reset", async () => {
    const none = await agentOf(await send("PATCH", "/api/memories/description", { entries: [] }));
    expect(none.memory).toMatchObject({ entries: [], asCame: false });
    expect((await agentOf(await send("GET", "/api/memories/description"))).memory?.entries).toEqual([]);
    // The rules again, as they're sent from the page: back as it came.
    const back = await agentOf(await send("PATCH", "/api/memories/description", { entries: FIELD_AGENTS.description.rules.map((text) => ({ text })) }));
    expect(back.memory).toMatchObject({ entries: rulesOf("description"), asCame: true });
    // Or emptied again, and reset.
    await send("PATCH", "/api/memories/description", { entries: [] });
    expect((await agentOf(await send("DELETE", "/api/memories/description"))).memory).toMatchObject({ entries: rulesOf("description"), asCame: true });
  });

  it("says in words why what a memory follows isn't kept", async () => {
    const refused = async (field: string, body: unknown, status: number, words: string | RegExp) => {
      const response = await send("PATCH", `/api/memories/${field}`, body);
      expect([field, response.status]).toEqual([field, status]);
      expect(await errorOf(response)).toMatch(words);
    };
    await refused("newDescription", { follows: ["newDescription"] }, 409, "New item description's agent can't follow itself: name another field's memory.");
    await refused("newTitle", { follows: ["title", "title"] }, 409, "New item title's agent follows title twice. Once is enough.");
    await refused("newTitle", { follows: ["comment"] }, 400, /^That change to a memory isn't valid\. .*follows/);
    await refused("newTitle", { follows: "title" }, 400, /^That change to a memory isn't valid\. .*follows/);
    await refused("newComment", { follows: [] }, 404, `There's no field "newComment" to have a memory. The fields are: ${[...FIELD_NAMES, "newTitle", "newDescription", "newParent"].join(", ")}.`);
    expect((await agentOf(await send("GET", "/api/memories/newTitle"))).memory).toMatchObject({ follows: ["title"], asCame: true });
  });

  it("takes a memory away: gone where I defined it, back to how sluis came with it for the title", async () => {
    await send("PATCH", "/api/memories/priority", { task: "Say how urgent." });
    await send("PATCH", "/api/memories/title", { task: "Write a title in Dutch.", entries: [{ text: "No abbreviations." }] });

    const gone = await send("DELETE", "/api/memories/priority");
    expect(gone.status).toBe(200);
    expect((await agentOf(gone)).memory).toBeNull();

    expect((await agentOf(await send("DELETE", "/api/memories/title"))).memory).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, on: true, entries: rulesOf("title"), asCame: true });
    // Nothing to take away is no problem.
    expect((await send("DELETE", "/api/memories/title")).status).toBe(200);
    expect((await send("DELETE", "/api/memories/mood")).status).toBe(404);
  });

  it("tells open pages about each change, and about nothing when nothing changed", async () => {
    const events: PlannerEvent[] = [];
    const call = routes({ memories: memoriesInMemory(), announce: async (event) => void events.push(event), now: () => new Date("2026-12-12T09:00:00Z") });
    /** How often open pages were told while this ran: a change is told by its route and by the store, which a page takes in its stride. */
    const told = async (work: () => unknown) => {
      const before = events.length;
      await work();
      return events.length - before;
    };

    expect(await told(async () => expect((await agentOf(await call("PATCH", "/api/memories/title", { on: false, entries: [{ text: "In Dutch." }] }))).memory).toMatchObject({ on: false, entries: [{ at: "2026-12-12T09:00:00.000Z" }] }))).toBeGreaterThan(0);
    expect(await told(() => call("PATCH", "/api/memories/points", { on: true }))).toBe(0);
    expect(await told(() => call("GET", "/api/memories"))).toBe(0);
    expect(await told(() => call("PATCH", "/api/memories/knowledge", { entries: [{ text: "Sprints run two weeks." }] }))).toBeGreaterThan(0);
    expect(await told(() => call("DELETE", "/api/memories/title"))).toBeGreaterThan(0);
    expect(await told(() => call("DELETE", "/api/memories/title"))).toBe(0);
    expect(new Set(events.map((event) => event.type))).toEqual(new Set(["memories.changed"]));
  });

  it("tells open pages when the memories change by themselves: a save of the file in my editor", async () => {
    const events: PlannerEvent[] = [];
    const own = memoriesInMemory();
    routes({ memories: own, announce: async (event) => void events.push(event) });
    // As the store does when the file was saved elsewhere: no route was called.
    await own.update((stored) => ({ next: withKnowledge(stored, { entries: [{ text: "Sprints run two weeks.", by: "me", at: null }] }), done: () => undefined }));
    expect(events).toEqual([{ type: "memories.changed" }]);
    // The same again changes nothing, and says nothing.
    await own.update((stored) => ({ next: stored, done: () => undefined }));
    expect(events).toHaveLength(1);
  });

  it("says whether fields have their agents at all, as the setting has it now", async () => {
    let on = false;
    const call = routes({ memories: memoriesInMemory(), values: () => ({ ...DEFAULT_SETTINGS, "ai.memories.enabled": on }) });
    const read = async () => viewOf(await call("GET", "/api/memories"));
    expect((await read()).agentsOn).toBe(false);
    // The memories are there all the same, to look at and to change.
    expect((await read()).fields.filter((one) => one.memory?.on).map((one) => one.field)).toEqual(["title", "description", "newTitle", "newDescription"]);
    on = true;
    expect((await read()).agentsOn).toBe(true);
  });

  it("says whether the agent reads the general knowledge, as its own setting has it now, apart from field agents", async () => {
    let knowledge = false;
    const own = memoriesInMemory();
    await own.update((stored) => ({ next: withKnowledge(stored, { entries: [{ text: "Sprints run two weeks.", by: "me", at: null }] }), done: () => undefined }));
    const call = routes({ memories: own, values: () => ({ ...DEFAULT_SETTINGS, "ai.memories.knowledge": knowledge }) });
    const read = async () => viewOf(await call("GET", "/api/memories"));
    expect(await read()).toMatchObject({ knowledgeOn: false, agentsOn: true });
    // The list is there all the same, to look at and to change.
    expect((await read()).knowledge.entries.map((one) => one.text)).toEqual(["Sprints run two weeks."]);
    knowledge = true;
    expect(await read()).toMatchObject({ knowledgeOn: true, agentsOn: true });
  });

  it("still answers when open pages can't be told", async () => {
    const quiet = routes({ memories: memoriesInMemory(), announce: async () => Promise.reject(new Error("no listeners")) });
    expect((await quiet("PATCH", "/api/memories/title", { on: false })).status).toBe(200);
  });
});

describe("the general knowledge, on the public port", () => {
  const SPRINT = "Sprints run two weeks, from Thursday to Wednesday.";
  const TEAM = "The checkout team is called Kassa.";
  const change = (body: unknown) => send("PATCH", "/api/memories/knowledge", body);

  it("is added to, changed and taken from as mine, and a sentence that stays keeps who wrote it and when", async () => {
    expect(await knowledgeOf(await send("GET", "/api/memories/knowledge"))).toEqual({ entries: [] });

    const added = await change({ entries: [{ text: ` ${SPRINT} ` }] });
    expect(added.status).toBe(200);
    const [first] = (await knowledgeOf(added)).entries;
    expect(first).toEqual({ id: expect.any(String), text: SPRINT, by: "me", at: expect.any(String) });

    // One the agent wrote, as its change does when I save it.
    const proposed = await proposeMemoryChange(db, memories, "knowledge", { action: "add", text: TEAM }, false, new Date("2026-12-12T09:00:00Z"));
    expect(proposed).toMatchObject({ change: { status: "saved" } });
    const both = (await knowledgeOf(await send("GET", "/api/memories/knowledge"))).entries;
    expect(both.map((one) => [one.text, one.by])).toEqual([[SPRINT, "me"], [TEAM, "agent"]]);

    // The whole list as it should be: the first reworded is mine now, the agent's stays the agent's.
    const reworded = await knowledgeOf(await change({ entries: [{ id: both[0]!.id, text: "Sprints run three weeks." }, { id: both[1]!.id, text: TEAM }] }));
    expect(reworded.entries).toEqual([{ id: expect.any(String), text: "Sprints run three weeks.", by: "me", at: expect.any(String) }, both[1]]);
    expect(reworded.entries[0]!.id).not.toBe(both[0]!.id);

    // Taken out, and the list itself is in the list of every memory.
    expect((await knowledgeOf(await change({ entries: [{ id: both[1]!.id, text: TEAM }] }))).entries).toEqual([both[1]]);
    expect((await viewOf(await send("GET", "/api/memories"))).knowledge.entries).toEqual([both[1]]);
  });

  it("isn't switched here: that's the setting General knowledge, and a switch sent is refused with the list kept", async () => {
    await change({ entries: [{ text: SPRINT }] });
    for (const body of [{ on: false }, { on: true, entries: [] }]) expect([body, (await change(body)).status]).toEqual([body, 400]);
    expect(await knowledgeOf(await send("GET", "/api/memories/knowledge"))).toMatchObject({ entries: [{ text: SPRINT }] });
    // Emptied, nothing is kept: the file needs no line for it.
    expect(await knowledgeOf(await change({ entries: [] }))).toEqual({ entries: [] });
    expect(memories.state().memories.knowledge).toBeNull();
  });

  it("says in words why a change isn't kept, and keeps what was there", async () => {
    await change({ entries: [{ text: SPRINT }] });
    const refused = async (body: unknown, status: number, words: RegExp) => {
      const response = await change(body);
      expect([body, response.status]).toEqual([body, status]);
      expect(await errorOf(response)).toMatch(words);
    };
    // Eleven sentences of 300 characters: each fits, together they don't.
    const long = (index: number) => `Sentence ${index} ${"goes on and on ".repeat(20)}`.slice(0, 299) + ".";
    await refused({ entries: Array.from({ length: 11 }, (_, index) => ({ text: long(index) })) }, 409, /General knowledge would be 3,300 characters, and 3,000 fit/);
    await refused({ entries: [{ text: TEAM }, { text: TEAM.toUpperCase() }] }, 409, /is there twice/);
    // Made up for this test: it opens nothing.
    await refused({ entries: [{ text: `The Jira token is ghp_${"a1B2".repeat(9)}.` }] }, 409, /belong in Settings, under Secrets/);
    await refused({ entries: [{ id: "m_gone", text: TEAM }] }, 409, /has nothing with the id m_gone any more/);
    await refused({}, 400, /entries/);
    await refused({ entries: [{ text: "a".repeat(301) }] }, 400, /at most 300 characters/);
    await refused({ entries: [{ text: "  " }] }, 400, /can't be empty/);
    await refused({ task: "Know things." }, 400, /isn't valid/);
    expect((await send("PATCH", "/api/memories/knowledge", "{")).status).toBe(400);
    // The general knowledge is no field: it isn't taken away whole.
    expect((await send("DELETE", "/api/memories/knowledge")).status).toBe(404);

    expect((await knowledgeOf(await send("GET", "/api/memories/knowledge"))).entries.map((one) => one.text)).toEqual([SPRINT]);
  });
});

describe("memories.jsonc, opened in my editor", () => {
  it("says where the file is when this sluis can't open one", async () => {
    const response = await send("POST", "/api/memories/open");
    expect([response.status, await response.json()]).toEqual([404, { error: `This sluis can't open a file for you. memories.jsonc is at ${memories.file}.` }]);
    expect((await viewOf(await send("GET", "/api/memories"))).file.canOpen).toBe(false);
  });

  it("makes the file when there's none, then hands it to the editor", async () => {
    const done: string[] = [];
    const own: MemoriesStore = { ...memoriesInMemory(), create: async () => void done.push("create") };
    const call = routes({ memories: own, open: async (file) => void done.push(`open ${file}`) });
    const response = await call("POST", "/api/memories/open");
    expect([response.status, await response.json()]).toEqual([200, { file: own.file }]);
    expect(done).toEqual(["create", `open ${own.file}`]);
    expect((await viewOf(await call("GET", "/api/memories"))).file).toEqual({ path: own.file, canOpen: true, problems: [] });
  });

  it("says in words when the file didn't open, with where it is", async () => {
    const own = memoriesInMemory();
    const call = routes({ memories: own, open: async () => Promise.reject(new Error("No application knows how to open it.")) });
    const response = await call("POST", "/api/memories/open");
    expect([response.status, await response.json()]).toEqual([500, { error: `memories.jsonc couldn't be opened: No application knows how to open it. It's at ${own.file}.` }]);
  });
});

describe("the memories in a real memories.jsonc", () => {
  let folder: string;
  let store: MemoriesStore;
  let call: ReturnType<typeof routes>;
  const text = () => readFileSync(store.file, "utf8");

  beforeEach(async () => {
    folder = mkdtempSync(path.join(tmpdir(), "sluis-memories-routes-"));
    // Not followed: a test that writes the file reads it again itself, as the watch would.
    store = await openMemoriesStore({ folder, watch: false });
    call = routes({ memories: store });
  });

  afterEach(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("writes what I change into the file, and reads what I wrote there", async () => {
    expect((await viewOf(await call("GET", "/api/memories"))).file).toEqual({ path: path.join(folder, "memories.jsonc"), canOpen: false, problems: [] });

    expect((await call("PATCH", "/api/memories/title", { entries: [{ text: "Titles are in Dutch." }] })).status).toBe(200);
    expect((await call("PATCH", "/api/memories/knowledge", { entries: [{ text: "Sprints run two weeks." }] })).status).toBe(200);
    expect(text()).toContain('"Titles are in Dutch."');
    expect(text()).toContain('"Sprints run two weeks."');

    // A sentence I type into the file is mine, with no day.
    writeFileSync(store.file, '{\n  // Mine.\n  "knowledge": { "knows": ["The release is the epic Checkout redesign."] }\n}\n');
    await store.reload();
    const view = await viewOf(await call("GET", "/api/memories"));
    expect(view.knowledge.entries).toEqual([{ id: expect.any(String), text: "The release is the epic Checkout redesign.", by: "me", at: null }]);
    expect(view.fields.find((one) => one.field === "title")?.memory).toMatchObject({ entries: rulesOf("title"), asCame: true });
  });

  it("writes nothing in a file it can't read: the change is refused in the store's words, and the list says where the mistake is", async () => {
    await call("PATCH", "/api/memories/knowledge", { entries: [{ text: "Sprints run two weeks." }] });
    // A comma is missing between the two sentences, on the file's third line.
    const broken = '{\n  "knowledge": {\n    "knows": ["Sprints run two weeks." "Kassa is the checkout team."]\n  }\n}\n';
    writeFileSync(store.file, broken);
    await store.reload();

    const refused = await call("PATCH", "/api/memories/title", { entries: [{ text: "Titles are in Dutch." }] });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toMatch(/memories\.jsonc can't be read: near line 3,.*sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away\./s);
    expect(text()).toBe(broken);
    expect((await call("DELETE", "/api/memories/title")).status).toBe(200);
    expect(text()).toBe(broken);

    const view = await viewOf(await call("GET", "/api/memories"));
    expect(view.file.problems).toEqual([{ line: 3, message: expect.stringMatching(/^memories\.jsonc can't be read: near line 3,/) }]);
    // What was read before stays in use meanwhile.
    expect(view.knowledge.entries.map((one) => one.text)).toEqual(["Sprints run two weeks."]);
  });

  it("refuses a change to the one memory that has a mistake in the file, and goes on changing the others", async () => {
    const withMistake = `{\n  "knowledge": { "knows": ["${"a".repeat(301)}"] },\n  "fields": {}\n}\n`;
    writeFileSync(store.file, withMistake);
    await store.reload();
    const { file } = await viewOf(await call("GET", "/api/memories"));
    expect(file.problems).toMatchObject([{ line: 2, memory: "knowledge" }]);

    const refused = await call("PATCH", "/api/memories/knowledge", { entries: [{ text: "Sprints run two weeks." }] });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toMatch(/^General knowledge can't be changed while memories\.jsonc has a mistake in it, on line 2: .*Nothing was saved: fix it in the file first\.$/s);

    expect((await call("PATCH", "/api/memories/title", { entries: [{ text: "Titles are in Dutch." }] })).status).toBe(200);
    // The line with the mistake is as I wrote it.
    expect(text()).toContain(`"knows": ["${"a".repeat(301)}"]`);
    expect(text()).toContain('"Titles are in Dutch."');
  });
});

describe("a change the chat agent proposed, and my click (remember)", () => {
  const NOW = new Date("2026-12-12T09:00:00Z");
  /** As the agent's port keeps one: waiting, or saved at once while asking is off. */
  const proposed = async (name: MemoryName, request: MemoryProposalRequest, ask = true) => {
    const result = await proposeMemoryChange(db, memories, name, request, ask, NOW);
    if ("problem" in result) throw new Error(result.problem);
    return result.change;
  };
  const list = async () => viewOf(await send("GET", "/api/memories"));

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
    // After the rules the Title comes with.
    expect(saved.agent?.memory).toMatchObject({ entries: [...rulesOf("title"), { text: "Titles are in Dutch.", by: "agent" }], asCame: false });
    // A field's change answers with the field's agent, and not with what the agent knows.
    expect(saved.knowledge).toBeNull();
    expect((await list()).fromAgent).toEqual([]);

    expect((await send("POST", `/api/memories/changes/${change.id}/save`)).status).toBe(200);
    expect((await agentOf(await send("GET", "/api/memories/title"))).memory?.entries).toHaveLength(FIELD_AGENTS.title.rules.length + 1);
    expect((await send("POST", "/api/memories/changes/mch_none/save")).status).toBe(404);
  });

  it("is saved to what the agent knows at my click, and answers with the list and no field's agent", async () => {
    const change = await proposed("knowledge", { action: "add", text: "Sprints run two weeks.", reason: "You said so." });
    expect(change).toMatchObject({ field: "knowledge", label: "General knowledge", status: "waiting", becomes: "Sprints run two weeks." });
    // Nothing is known until the click.
    expect((await list()).knowledge.entries).toEqual([]);

    const response = await send("POST", `/api/memories/changes/${change.id}/save`);
    expect(response.status).toBe(200);
    const saved = memoryChangeSavedSchema.parse(await response.json());
    expect(saved.change).toMatchObject({ id: change.id, field: "knowledge", status: "saved", seen: true });
    expect(saved.agent).toBeNull();
    expect(saved.knowledge).toEqual({ entries: [{ id: expect.any(String), text: "Sprints run two weeks.", by: "agent", at: expect.any(String) }] });
    expect((await list()).knowledge).toEqual(saved.knowledge);
  });

  it("stays waiting when the file won't take it, and says so in the store's words", async () => {
    const change = await proposed("title", { action: "add", text: "Titles are in Dutch." });
    const closed: MemoriesStore = { ...memories, update: () => Promise.reject(new MemoriesFileError("memories.jsonc can't be read: near line 3, a comma is missing. Nothing was saved.")) };
    const call = routes({ memories: closed });
    const response = await call("POST", `/api/memories/changes/${change.id}/save`);
    expect([response.status, await response.json()]).toEqual([409, { error: "memories.jsonc can't be read: near line 3, a comma is missing. Nothing was saved." }]);
    expect((await list()).fromAgent).toMatchObject([{ id: change.id, status: "waiting" }]);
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
    // On the memories the changes were proposed on. Told by the route alone: a memory that changes is told by the store too.
    const call = routes({ memories: { ...memories, onChange: () => () => undefined }, announce: async (event) => void events.push(event), now: () => NOW });
    const post = (at: string) => call("POST", at);
    const first = await proposed("title", { action: "add", text: "Titles are in Dutch." });
    const second = await proposed("title", { action: "switch_off" });

    await post(`/api/memories/changes/${first.id}/save`);
    await post(`/api/memories/changes/${second.id}/drop`);
    await post("/api/memories/changes/mch_none/save");
    await post("/api/memories/changes/seen");
    expect(events).toEqual([{ type: "memories.changed" }, { type: "memories.changed" }]);
  });
});
