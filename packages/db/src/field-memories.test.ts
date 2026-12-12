import { FIELD_AGENTS, FIELD_NAMES } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { listFieldAgents, readFieldAgent, removeFieldMemory, saveFieldMemory } from "./field-memories";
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
