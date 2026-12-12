import { FIELD_AGENTS, FIELD_NAMES } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { dropMemoryChange, listFieldAgents, listMemoryChangesToSee, markMemoryChangesSeen, proposeMemoryChange, readFieldAgent, readMemoryChange, removeFieldMemory, saveFieldMemory, saveMemoryChange } from "./field-memories";
import { resetData } from "./reset";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const NOW = new Date("2026-12-12T09:00:00.000Z");
const LATER = new Date("2026-12-13T09:00:00.000Z");
const saved = async (...args: Parameters<typeof saveFieldMemory> extends [Db, ...infer Rest] ? Rest : never) => {
  const result = await saveFieldMemory(db, ...args);
  if ("problem" in result) throw new Error(result.problem);
  return result.agent;
};

describe("the fields' memories", () => {
  it("start as sluis comes with them: the title's and the description's, and no other", async () => {
    const fields = await listFieldAgents(db);
    expect(fields.map((one) => one.field)).toEqual([...FIELD_NAMES]);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description"]);
    expect((await readFieldAgent(db, "title")).memory).toEqual({ task: FIELD_AGENTS.title.task, ownTask: false, on: true, mayAsk: false, entries: [], changedBy: null, changedAt: null });
    expect((await readFieldAgent(db, "priority")).memory).toBeNull();
  });

  it("keep a memory I define, and what I change about one later", async () => {
    expect((await saved("priority", { task: "Say how urgent." }, "me", NOW)).memory).toMatchObject({ task: "Say how urgent.", ownTask: true, on: true, entries: [], changedBy: "me", changedAt: NOW.toISOString() });

    const kept = await saved("priority", { entries: [{ text: "A security bug is at least High." }] }, "agent", LATER);
    expect(kept.memory?.entries).toEqual([{ id: expect.stringMatching(/^mem_/), text: "A security bug is at least High.", by: "agent", at: LATER.toISOString() }]);
    expect(await readFieldAgent(db, "priority")).toEqual(kept);
    expect(kept.memory).toMatchObject({ task: "Say how urgent.", changedBy: "agent", changedAt: LATER.toISOString() });
  });

  it("keep only what I changed about a memory sluis comes with", async () => {
    const off = await saved("title", { on: false }, "me", NOW);
    expect(off.memory).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, on: false });
    expect((await listFieldAgents(db)).find((one) => one.field === "title")).toEqual(off);
  });

  it("say why a change can't be kept, and keep what was there", async () => {
    await saved("title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW);
    const before = await readFieldAgent(db, "title");
    expect(await saveFieldMemory(db, "title", { entries: [{ id: "gone", text: "No abbreviations." }] }, "me", LATER)).toEqual({ problem: expect.stringContaining("nothing with the id gone") });
    expect(await saveFieldMemory(db, "points", { on: true }, "me", LATER)).toEqual({ problem: "Points has no agent yet. Give it a task first: say what its agent should do." });
    expect(await readFieldAgent(db, "title")).toEqual(before);
    expect((await readFieldAgent(db, "points")).memory).toBeNull();
  });

  it("take a memory away: gone for a field I defined one for, back to how it came for the title", async () => {
    await saved("priority", { task: "Say how urgent." }, "me", NOW);
    await saved("title", { task: "Write a title in Dutch.", entries: [{ text: "No abbreviations." }] }, "me", NOW);

    expect(await removeFieldMemory(db, "priority")).toBe(true);
    expect(await removeFieldMemory(db, "priority")).toBe(false);
    expect((await readFieldAgent(db, "priority")).memory).toBeNull();

    expect(await removeFieldMemory(db, "title")).toBe(true);
    expect((await readFieldAgent(db, "title")).memory).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, entries: [], changedBy: null });
  });

  it("go with Reset's Memories, and stay through its other parts", async () => {
    await saved("priority", { task: "Say how urgent." }, "me", NOW);
    await saved("title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW);

    await resetData(db, ["chats", "ai", "items"], LATER);
    expect((await listFieldAgents(db)).filter((one) => one.memory?.changedBy).map((one) => one.field)).toEqual(["title", "priority"]);

    await resetData(db, ["memories"], LATER);
    const fields = await listFieldAgents(db);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description"]);
    expect(fields.every((one) => !one.memory?.changedBy)).toBe(true);
  });
});

describe("a change the agent proposes", () => {
  const proposed = async (...args: Parameters<typeof proposeMemoryChange> extends [Db, ...infer Rest] ? Rest : never) => {
    const result = await proposeMemoryChange(db, ...args);
    if ("problem" in result) throw new Error(result.problem);
    return result.change;
  };

  it("waits as it was shown, and the memory stays as it is until I save it", async () => {
    await saved("title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW);
    const change = await proposed("title", { action: "add", text: "No abbreviations.", reason: "You said so.", threadId: "chat_1" }, true, LATER);
    expect(change).toEqual({
      id: expect.stringMatching(/^mch_/),
      field: "title",
      label: "Title",
      op: { op: "add", text: "No abbreviations." },
      words: 'Keep in mind for Title: "No abbreviations."',
      was: null,
      becomes: "No abbreviations.",
      reason: "You said so.",
      status: "waiting",
      seen: false,
      createdAt: LATER.toISOString(),
      decidedAt: null,
      threadId: "chat_1",
    });
    expect((await readFieldAgent(db, "title")).memory?.entries.map((entry) => entry.text)).toEqual(["Titles are in Dutch."]);
    expect(await listMemoryChangesToSee(db)).toEqual([change]);
    expect(await readMemoryChange(db, change.id)).toEqual(change);
    expect(await readMemoryChange(db, "mch_none")).toBeNull();
  });

  it("is saved at my click, as the agent's, once", async () => {
    await saved("title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW);
    const change = await proposed("title", { action: "add", text: "No abbreviations." }, true, NOW);
    const result = await saveMemoryChange(db, change.id, LATER);
    expect(result).toMatchObject({ change: { id: change.id, status: "saved", seen: true, decidedAt: LATER.toISOString() }, agent: { field: "title" } });
    const memory = (await readFieldAgent(db, "title")).memory!;
    expect(memory.entries.map((entry) => [entry.text, entry.by])).toEqual([
      ["Titles are in Dutch.", "me"],
      ["No abbreviations.", "agent"],
    ]);
    expect(memory).toMatchObject({ changedBy: "agent", changedAt: LATER.toISOString() });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
    // A second click changes nothing.
    expect(await saveMemoryChange(db, change.id, LATER)).toMatchObject({ change: { status: "saved" } });
    expect((await readFieldAgent(db, "title")).memory?.entries).toHaveLength(2);
    expect(await saveMemoryChange(db, "mch_none", LATER)).toBeNull();
  });

  it("is dropped, and then can't be saved", async () => {
    const change = await proposed("title", { action: "add", text: "Titles are in Dutch." }, true, NOW);
    expect(await dropMemoryChange(db, change.id, LATER)).toMatchObject({ status: "dropped", seen: true, decidedAt: LATER.toISOString() });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
    expect(await saveMemoryChange(db, change.id, LATER)).toEqual({ problem: "You chose not to save this change. Ask the agent again if you want it after all." });
    expect((await readFieldAgent(db, "title")).memory?.entries).toEqual([]);
    // Dropping again, or what was saved, answers what it is.
    expect(await dropMemoryChange(db, change.id, LATER)).toMatchObject({ status: "dropped" });
    expect(await dropMemoryChange(db, "mch_none", LATER)).toBeNull();
  });

  it("says why when the memory moved before my click, and goes on waiting", async () => {
    const before = await saved("title", { entries: [{ text: "Titles are in Dutch." }, { text: "No abbreviations." }] }, "me", NOW);
    const change = await proposed("title", { action: "remove", entry: 1 }, true, NOW);
    expect(change).toMatchObject({ op: { op: "remove", entryId: before.memory!.entries[0]!.id, was: "Titles are in Dutch." }, was: "Titles are in Dutch.", becomes: null });
    // I took it out myself.
    await saved("title", { entries: [{ id: before.memory!.entries[1]!.id, text: "No abbreviations." }] }, "me", NOW);
    expect(await saveMemoryChange(db, change.id, LATER)).toEqual({ problem: "What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again." });
    expect((await readMemoryChange(db, change.id))?.status).toBe("waiting");
    expect((await readFieldAgent(db, "title")).memory?.entries.map((entry) => entry.text)).toEqual(["No abbreviations."]);
  });

  it("isn't kept when it can't be: the model reads why, and nothing waits", async () => {
    await saved("title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW);
    expect(await proposeMemoryChange(db, "title", { action: "add", text: "titles are in dutch." }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    expect(await proposeMemoryChange(db, "title", { action: "remove", entry: 4 }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/there's no number 4/) });
    expect(await proposeMemoryChange(db, "priority", { action: "add", text: "A security bug is at least High." }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/no agent yet/) });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });

  it("waits once when it's asked twice, and can be proposed again once I decided", async () => {
    const first = await proposed("title", { action: "add", text: "Titles are in Dutch." }, true, NOW);
    expect(await proposeMemoryChange(db, "title", { action: "add", text: "Titles are in Dutch.", reason: "Again." }, true, LATER)).toEqual({
      problem: "That change waits for the person's click on Save already. Say that it waits; don't propose it again.",
    });
    // Another field's, or other words, is another change.
    await proposed("description", { action: "add", text: "Titles are in Dutch." }, true, NOW);
    await proposed("title", { action: "add", text: "No abbreviations." }, true, NOW);
    expect(await listMemoryChangesToSee(db)).toHaveLength(3);

    await dropMemoryChange(db, first.id, LATER);
    expect((await proposed("title", { action: "add", text: "Titles are in Dutch." }, true, LATER)).status).toBe("waiting");
  });

  it("lets no more wait than I'd read", async () => {
    for (let index = 0; index < 20; index += 1) await proposed("priority", { action: "set_task", text: `Say how urgent, way ${index}.` }, true, NOW);
    expect(await proposeMemoryChange(db, "title", { action: "switch_off" }, true, NOW)).toEqual({
      problem: "20 changes to memories wait for the person's click already, which is as many as can. Ask them to save or drop those first, in Settings under Memories.",
    });
    expect(await listMemoryChangesToSee(db)).toHaveLength(20);
  });

  it("is saved at once while I've switched asking off, and kept as saved", async () => {
    const change = await proposed("priority", { action: "set_task", text: "Say how urgent." }, false, NOW);
    expect(change).toMatchObject({ status: "saved", decidedAt: NOW.toISOString(), words: "A new task for Priority's agent", was: null, becomes: "Say how urgent." });
    expect((await readFieldAgent(db, "priority")).memory).toMatchObject({ task: "Say how urgent.", changedBy: "agent" });
    // It wants looking at until I say I saw it; one that waits still does after that.
    expect(change.seen).toBe(false);
    const waiting = await proposed("title", { action: "add", text: "Titles are in Dutch." }, true, NOW);
    expect((await listMemoryChangesToSee(db)).map((one) => one.id).sort()).toEqual([change.id, waiting.id].sort());
    expect(await markMemoryChangesSeen(db, LATER)).toBe(1);
    expect(await listMemoryChangesToSee(db)).toEqual([waiting]);
    expect(await readMemoryChange(db, change.id)).toMatchObject({ status: "saved", seen: true });
    expect(await markMemoryChangesSeen(db, LATER)).toBe(0);

    // Forgetting takes the row: a field I defined has no memory again, and the title's is as it came.
    await proposed("priority", { action: "forget" }, false, LATER);
    expect((await readFieldAgent(db, "priority")).memory).toBeNull();
  });

  it("goes with Reset's Memories", async () => {
    await proposed("title", { action: "add", text: "Titles are in Dutch." }, true, NOW);
    await resetData(db, ["chats", "ai"], LATER);
    expect(await listMemoryChangesToSee(db)).toHaveLength(1);
    await resetData(db, ["memories"], LATER);
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });
});
