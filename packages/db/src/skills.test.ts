/** The agent's changes to a skill in the database (skills.ts; PLAN.md M29): proposed, waiting, saved at my click or at once, dropped, seen; and how often a skill was used. */
import { SkillsFolderError, type SkillsAccess, type SkillText } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { countSkillLoad, dropSkillChange, forgetSkill, listSkillChangesToSee, markSkillChangesSeen, proposeSkillChange, readSkillChange, readSkillLoads, saveSkillChange } from "./skills";
import { createTestDb } from "./test-support";

const NOW = new Date("2026-12-17T09:00:00.000Z");
const LATER = new Date("2026-12-17T10:00:00.000Z");
const NEW = { action: "new", description: "Reading a web page.", instructions: "1. Open it.\n2. Search it." } as const;
const CHANGE = { action: "change", find: "2. Search it.", replace: "2. Search it for the words you need." } as const;

let db: Db;
let close: () => Promise<void>;
let folder: Map<string, SkillText>;
let broken: boolean;
let skills: SkillsAccess;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = new Map();
  broken = false;
  skills = {
    list: () => Promise.resolve([]),
    read: () => Promise.resolve({ problem: "not asked here" }),
    change: async (name, work) => {
      const { next, done } = await work(folder.get(name) ?? null);
      if (next && broken) throw new SkillsFolderError("The disk is full.");
      if (next) folder.set(name, next);
      return done();
    },
  };
});
afterEach(() => close());

const propose = async (name: string, request: Parameters<typeof proposeSkillChange>[3], how: { ask?: boolean; on?: string[] } = {}) => {
  const proposed = await proposeSkillChange(db, skills, name, request, { ask: how.ask ?? true, on: how.on ?? [], now: NOW });
  if ("problem" in proposed) throw new Error(proposed.problem);
  return proposed.change;
};

describe("a skill the agent proposes", () => {
  it("waits, writes nothing until I save it, and is then no longer looked at", async () => {
    const change = await propose("web", { ...NEW, reason: "You asked.", threadId: "t1" });
    expect(change).toMatchObject({ name: "web", status: "waiting", seen: false, reason: "You asked.", threadId: "t1" });
    expect(folder.size).toBe(0);
    expect(await markSkillChangesSeen(db, LATER)).toBe(0);
    expect(await listSkillChangesToSee(db)).toHaveLength(1);

    const saved = await saveSkillChange(db, skills, change.id, LATER);
    expect(saved).toMatchObject({ change: { status: "saved", seen: true, decidedAt: LATER.toISOString() } });
    expect(folder.get("web")).toEqual({ description: NEW.description, body: NEW.instructions });
    expect(await listSkillChangesToSee(db)).toEqual([]);
    // A second click is answered as the first.
    expect(await saveSkillChange(db, skills, change.id, LATER)).toMatchObject({ change: { status: "saved" } });
  });

  it("is written at once while I've switched asking off, and wants looking at until I have", async () => {
    const change = await propose("web", NEW, { ask: false });
    expect(change).toMatchObject({ status: "saved", seen: false });
    expect(folder.get("web")?.body).toBe(NEW.instructions);
    // A new skill is off, and one that's off isn't the agent's to change: I switched it on.
    await expect(propose("web", CHANGE, { ask: false })).rejects.toThrow("The skill web is off");
    expect(await propose("web", CHANGE, { ask: false, on: ["web"] })).toMatchObject({ status: "saved" });
    expect(folder.get("web")?.body).toContain("for the words you need");
    expect(await markSkillChangesSeen(db, LATER)).toBe(2);
    expect(await listSkillChangesToSee(db)).toEqual([]);
  });

  it("stays as it was when I drop it, and can't be saved after that", async () => {
    const change = await propose("web", NEW);
    expect(await dropSkillChange(db, change.id, LATER)).toMatchObject({ status: "dropped", seen: true });
    expect(await saveSkillChange(db, skills, change.id, LATER)).toHaveProperty("problem");
    expect(folder.size).toBe(0);
    expect(await saveSkillChange(db, skills, "skc_none", LATER)).toBeNull();
    expect(await dropSkillChange(db, "skc_none", LATER)).toBeNull();
  });

  it("is one at a time for a skill, at most ten in all, and never under a name that's on without a skill", async () => {
    await propose("web", NEW);
    await expect(propose("web", NEW)).rejects.toThrow("waits for the person's click on Save already");
    await expect(propose("gone", NEW, { on: ["gone"] })).rejects.toThrow("still switched on");
    for (let index = 1; index < 10; index += 1) await propose(`web-${index}`, NEW);
    await expect(propose("web-10", NEW)).rejects.toThrow("as many as can");
    expect(await listSkillChangesToSee(db)).toHaveLength(10);
  });

  it("goes on waiting when the skill changed meanwhile, or the folder wouldn't take it", async () => {
    folder.set("web", { description: NEW.description, body: NEW.instructions });
    const change = await propose("web", CHANGE, { on: ["web"] });
    folder.set("web", { description: NEW.description, body: "Mine now." });
    expect(await saveSkillChange(db, skills, change.id, LATER)).toEqual({ problem: "That passage isn't in web as it is now." });
    folder.set("web", { description: NEW.description, body: NEW.instructions });
    broken = true;
    await expect(saveSkillChange(db, skills, change.id, LATER)).rejects.toThrow("The disk is full.");
    expect(await readSkillChange(db, change.id)).toMatchObject({ status: "waiting" });
  });
});

describe("how often a skill was used", () => {
  it("is counted with when last, and goes with the skill", async () => {
    await countSkillLoad(db, "web", NOW);
    await countSkillLoad(db, "web", LATER);
    expect(await readSkillLoads(db)).toEqual(new Map([["web", { loads: 2, loadedAt: LATER.toISOString() }]]));
    const change = await propose("web", NEW);
    await forgetSkill(db, "web", LATER);
    expect(await readSkillLoads(db)).toEqual(new Map());
    expect(await readSkillChange(db, change.id)).toMatchObject({ status: "dropped" });
  });
});
