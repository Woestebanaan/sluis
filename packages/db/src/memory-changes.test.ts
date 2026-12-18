/**
 * The agent's changes to a memory in the database (memory-changes.ts; PLAN.md M30): proposed,
 * waiting, saved at my click or at once, dropped, seen. The memories themselves are a file
 * (packages/memories); here they're kept in memory, behind core's MemoriesAccess. And the one
 * read of the table that held the fields' memories until 0.64.
 */
import {
  changeFieldMemory,
  changeKnowledge,
  FIELD_AGENTS,
  fieldAgentIn,
  knowledgeIn,
  MemoriesFileError,
  memoryEntryId,
  withFieldMemory,
  withKnowledge,
  type FieldMemoryChange,
  type FieldName,
  type KnowledgeChange,
  type MemoriesAccess,
  type StoredMemories,
} from "@planner/core";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { dropMemoryChange, fieldMemoriesBeforeTheFile, listMemoryChangesToSee, markMemoryChangesSeen, proposeMemoryChange, readMemoryChange, saveMemoryChange } from "./memory-changes";
import { resetData } from "./reset";
import { createTestDb } from "./test-support";

const NOW = new Date("2026-12-12T09:00:00.000Z");
const LATER = new Date("2026-12-13T09:00:00.000Z");
const DUTCH = "Titles are in Dutch.";
const SHORT = "No abbreviations.";
const SPRINTS = "Sprints run two weeks.";
const KASSA = "The checkout team is called Kassa.";
/** What the Title keeps in mind as sluis comes: its rules, as sluis's. */
const TITLE_RULES = FIELD_AGENTS.title.rules.map((text) => [text, "sluis"]);

/** The memories as a file would keep them, in memory: `update` runs the work, keeps `next`, then runs `done`. */
function inMemory() {
  let stored: StoredMemories = { knowledge: null, fields: {} };
  /** Set: the next change that would be written is refused with it, as an unreadable file refuses one. */
  let refuses: string | null = null;
  const access: MemoriesAccess = {
    read: () => Promise.resolve(stored),
    update: async (work) => {
      const { next, done } = await work(stored);
      if (next) {
        if (refuses !== null) throw new MemoriesFileError(refuses);
        stored = next;
      }
      return done();
    },
  };
  return {
    access,
    stored: () => stored,
    refuse: (message: string | null) => {
      refuses = message;
    },
    /** A change of mine, as the page makes one. */
    mine: (field: FieldName, change: FieldMemoryChange) => {
      const changed = changeFieldMemory(field, stored.fields[field], change, "me", NOW);
      if ("problem" in changed) throw new Error(changed.problem);
      stored = withFieldMemory(stored, field, changed.stored);
    },
    know: (change: KnowledgeChange) => {
      const changed = changeKnowledge(stored.knowledge, change, "me", NOW);
      if ("problem" in changed) throw new Error(changed.problem);
      stored = withKnowledge(stored, changed.stored);
    },
    kept: (field: FieldName) => fieldAgentIn(stored, field).memory?.entries.map((entry) => [entry.text, entry.by]) ?? null,
    known: () => knowledgeIn(stored).entries.map((entry) => [entry.text, entry.by]),
  };
}

let db: Db;
let close: () => Promise<void>;
let memories: ReturnType<typeof inMemory>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  memories = inMemory();
});

afterEach(async () => {
  await close();
});

const proposed = async (...args: Parameters<typeof proposeMemoryChange> extends [Db, MemoriesAccess, ...infer Rest] ? Rest : never) => {
  const result = await proposeMemoryChange(db, memories.access, ...args);
  if ("problem" in result) throw new Error(result.problem);
  return result.change;
};

describe("a change the agent proposes to a field's memory", () => {
  it("waits as it was shown, and the memory stays as it is until I save it", async () => {
    memories.mine("title", { entries: [{ text: DUTCH }] });
    const before = memories.stored();
    const change = await proposed("title", { action: "add", text: SHORT, reason: "You said so.", threadId: "chat_1" }, true, LATER);
    expect(change).toEqual({
      id: expect.stringMatching(/^mch_/),
      field: "title",
      label: "Title",
      op: { op: "add", text: SHORT },
      words: `Keep in mind for Title: "${SHORT}"`,
      was: null,
      becomes: SHORT,
      reason: "You said so.",
      status: "waiting",
      seen: false,
      createdAt: LATER.toISOString(),
      decidedAt: null,
      threadId: "chat_1",
    });
    expect(memories.stored()).toBe(before);
    expect(await listMemoryChangesToSee(db)).toEqual([change]);
    expect(await readMemoryChange(db, change.id)).toEqual(change);
    expect(await readMemoryChange(db, "mch_none")).toBeNull();
  });

  it("is saved at my click, as the agent's, once", async () => {
    memories.mine("title", { entries: [{ text: DUTCH }] });
    const change = await proposed("title", { action: "add", text: SHORT }, true, NOW);
    const result = await saveMemoryChange(db, memories.access, change.id, LATER);
    expect(result).toMatchObject({ change: { id: change.id, status: "saved", seen: true, decidedAt: LATER.toISOString() }, agent: { field: "title", memory: { asCame: false } }, knowledge: null });
    expect(memories.kept("title")).toEqual([
      [DUTCH, "me"],
      [SHORT, "agent"],
    ]);
    expect(memories.stored().fields.title?.entries?.[1]).toEqual({ text: SHORT, by: "agent", at: LATER.toISOString() });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
    // A second click changes nothing, and answers the memory as it is.
    expect(await saveMemoryChange(db, memories.access, change.id, LATER)).toMatchObject({ change: { status: "saved" }, agent: { field: "title" } });
    expect(memories.kept("title")).toHaveLength(2);
    expect(await saveMemoryChange(db, memories.access, "mch_none", LATER)).toBeNull();
  });

  it("is dropped, and then can't be saved", async () => {
    const change = await proposed("title", { action: "add", text: DUTCH }, true, NOW);
    expect(await dropMemoryChange(db, change.id, LATER)).toMatchObject({ status: "dropped", seen: true, decidedAt: LATER.toISOString() });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
    expect(await saveMemoryChange(db, memories.access, change.id, LATER)).toEqual({ problem: "You chose not to save this change. Ask the agent again if you want it after all." });
    expect(memories.kept("title")).toEqual(TITLE_RULES);
    // Dropping again, or what was never there, answers what it is.
    expect(await dropMemoryChange(db, change.id, LATER)).toMatchObject({ status: "dropped" });
    expect(await dropMemoryChange(db, "mch_none", LATER)).toBeNull();
  });

  it("says why when the memory moved before my click, and goes on waiting", async () => {
    memories.mine("title", { entries: [{ text: DUTCH }, { text: SHORT }] });
    const change = await proposed("title", { action: "remove", entry: 1 }, true, NOW);
    expect(change).toMatchObject({ op: { op: "remove", entryId: memoryEntryId(DUTCH), was: DUTCH }, was: DUTCH, becomes: null });
    // I took it out myself.
    memories.mine("title", { entries: [{ text: SHORT }] });
    expect(await saveMemoryChange(db, memories.access, change.id, LATER)).toEqual({ problem: "What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again." });
    expect((await readMemoryChange(db, change.id))?.status).toBe("waiting");
    expect(memories.kept("title")).toEqual([[SHORT, "me"]]);
  });

  it("isn't kept when it can't be: the model reads why, and nothing waits", async () => {
    memories.mine("title", { entries: [{ text: DUTCH }] });
    expect(await proposeMemoryChange(db, memories.access, "title", { action: "add", text: "titles are in dutch." }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    expect(await proposeMemoryChange(db, memories.access, "title", { action: "remove", entry: 4 }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/there's no number 4/) });
    expect(await proposeMemoryChange(db, memories.access, "priority", { action: "add", text: "A security bug is at least High." }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/no agent yet/) });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });

  it("waits once when it's asked twice, and can be proposed again once I decided", async () => {
    const first = await proposed("title", { action: "add", text: DUTCH }, true, NOW);
    expect(await proposeMemoryChange(db, memories.access, "title", { action: "add", text: DUTCH, reason: "Again." }, true, LATER)).toEqual({
      problem: "That change waits for the person's click on Save already. Say that it waits; don't propose it again.",
    });
    // Another memory's, or other words, is another change.
    await proposed("description", { action: "add", text: DUTCH }, true, NOW);
    await proposed("knowledge", { action: "add", text: DUTCH }, true, NOW);
    await proposed("title", { action: "add", text: SHORT }, true, NOW);
    expect(await listMemoryChangesToSee(db)).toHaveLength(4);

    await dropMemoryChange(db, first.id, LATER);
    expect((await proposed("title", { action: "add", text: DUTCH }, true, LATER)).status).toBe("waiting");
  });

  it("lets no more wait than I'd read", async () => {
    for (let index = 0; index < 20; index += 1) await proposed("priority", { action: "set_task", text: `Say how urgent, way ${index}.` }, true, NOW);
    expect(await proposeMemoryChange(db, memories.access, "title", { action: "switch_off" }, true, NOW)).toEqual({
      problem: "20 changes to memories wait for the person's click already, which is as many as can. Ask them to save or drop those first, under Memories.",
    });
    expect(await proposeMemoryChange(db, memories.access, "knowledge", { action: "add", text: SPRINTS }, true, NOW)).toMatchObject({ problem: expect.stringMatching(/^20 changes to memories wait/) });
    expect(await listMemoryChangesToSee(db)).toHaveLength(20);
  });

  it("is saved at once while I've switched asking off, and kept as saved", async () => {
    const change = await proposed("priority", { action: "set_task", text: "Say how urgent." }, false, NOW);
    expect(change).toMatchObject({ status: "saved", decidedAt: NOW.toISOString(), words: "A new task for Priority's agent", was: null, becomes: "Say how urgent." });
    expect(fieldAgentIn(memories.stored(), "priority").memory).toMatchObject({ task: "Say how urgent.", ownTask: true, on: true });
    // It wants looking at until I say I saw it; one that waits still does after that.
    expect(change.seen).toBe(false);
    const waiting = await proposed("title", { action: "add", text: DUTCH }, true, NOW);
    expect((await listMemoryChangesToSee(db)).map((one) => one.id).sort()).toEqual([change.id, waiting.id].sort());
    expect(await markMemoryChangesSeen(db, LATER)).toBe(1);
    expect(await listMemoryChangesToSee(db)).toEqual([waiting]);
    expect(await readMemoryChange(db, change.id)).toMatchObject({ status: "saved", seen: true });
    expect(await markMemoryChangesSeen(db, LATER)).toBe(0);

    // Forgetting takes what's kept: a field I defined has no memory again, and the title's is as it came.
    await proposed("priority", { action: "forget" }, false, LATER);
    expect(fieldAgentIn(memories.stored(), "priority").memory).toBeNull();
    expect(memories.stored().fields).toEqual({});
  });

  it("goes with Reset's Memories, and stays through its other parts", async () => {
    await proposed("title", { action: "add", text: DUTCH }, true, NOW);
    await resetData(db, ["chats", "settings"], LATER);
    expect(await listMemoryChangesToSee(db)).toHaveLength(1);
    await resetData(db, ["memories"], LATER);
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });
});

describe("a change the agent proposes to the general knowledge", () => {
  it("waits as it was shown, and what it knows stays as it is until I save it", async () => {
    const change = await proposed("knowledge", { action: "add", text: SPRINTS, reason: "You said how sprints run.", threadId: "chat_2" }, true, NOW);
    expect(change).toEqual({
      id: expect.stringMatching(/^mch_/),
      field: "knowledge",
      label: "General knowledge",
      op: { op: "add", text: SPRINTS },
      words: `Know from now on: "${SPRINTS}"`,
      was: null,
      becomes: SPRINTS,
      reason: "You said how sprints run.",
      status: "waiting",
      seen: false,
      createdAt: NOW.toISOString(),
      decidedAt: null,
      threadId: "chat_2",
    });
    expect(memories.stored().knowledge).toBeNull();
    expect(await listMemoryChangesToSee(db)).toEqual([change]);
  });

  it("is saved at my click, as the agent's, and answers what the agent knows after it", async () => {
    memories.know({ entries: [{ text: KASSA }] });
    const change = await proposed("knowledge", { action: "add", text: SPRINTS }, true, NOW);
    const result = await saveMemoryChange(db, memories.access, change.id, LATER);
    expect(result).toMatchObject({
      change: { id: change.id, field: "knowledge", status: "saved", seen: true },
      agent: null,
      knowledge: {
        entries: [
          { text: KASSA, by: "me" },
          { id: memoryEntryId(SPRINTS), text: SPRINTS, by: "agent", at: LATER.toISOString() },
        ],
      },
    });
    expect(memories.known()).toEqual([
      [KASSA, "me"],
      [SPRINTS, "agent"],
    ]);
  });

  it("changes and removes a sentence by its number, and doesn't switch the list off: that's the setting's", async () => {
    memories.know({ entries: [{ text: KASSA }, { text: SPRINTS }] });
    const changed = await proposed("knowledge", { action: "change", entry: 2, text: "Sprints run three weeks." }, true, NOW);
    expect(changed).toMatchObject({ words: `Change the general knowledge: "${SPRINTS}" becomes "Sprints run three weeks."`, was: SPRINTS, becomes: "Sprints run three weeks." });
    const removed = await proposed("knowledge", { action: "remove", entry: 1 }, true, NOW);
    expect(removed).toMatchObject({ op: { op: "remove", entryId: memoryEntryId(KASSA), was: KASSA }, was: KASSA, becomes: null });
    await saveMemoryChange(db, memories.access, changed.id, LATER);
    await saveMemoryChange(db, memories.access, removed.id, LATER);
    expect(memories.known()).toEqual([["Sprints run three weeks.", "agent"]]);

    const setting = "Whether you read what you know is a setting, General knowledge, in Settings under AI, Memories: only the person changes it there. Say so if they ask.";
    for (const ask of [true, false]) {
      expect(await proposeMemoryChange(db, memories.access, "knowledge", { action: "switch_off" }, ask, LATER)).toEqual({ problem: setting });
      expect(await proposeMemoryChange(db, memories.access, "knowledge", { action: "switch_on" }, ask, LATER)).toEqual({ problem: setting });
    }
    expect(memories.stored().knowledge).toEqual({ entries: [{ text: "Sprints run three weeks.", by: "agent", at: LATER.toISOString() }] });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });

  it("refuses at my click a switch that waited from before it became a setting, and lets me drop it", async () => {
    memories.know({ entries: [{ text: SPRINTS }] });
    const op = JSON.stringify({ op: "switch", on: false });
    await db.execute(sql`INSERT INTO memory_changes (id, field, op, was, becomes, status, created_at) VALUES ('mch_old', 'knowledge', ${op}::jsonb, 'On', 'Off', 'waiting', ${NOW.toISOString()})`);
    expect(await saveMemoryChange(db, memories.access, "mch_old", LATER)).toEqual({ problem: "The general knowledge has no task, isn't removed whole, and is switched in Settings, so this change can't be made." });
    expect(memories.known()).toEqual([[SPRINTS, "me"]]);
    expect(await dropMemoryChange(db, "mch_old", LATER)).toMatchObject({ status: "dropped", words: "General knowledge" });
  });

  it("is saved at once while I've switched asking off, as the agent's", async () => {
    const change = await proposed("knowledge", { action: "add", text: SPRINTS }, false, NOW);
    expect(change).toMatchObject({ status: "saved", seen: false, decidedAt: NOW.toISOString() });
    expect(memories.stored().knowledge).toEqual({ entries: [{ text: SPRINTS, by: "agent", at: NOW.toISOString() }] });
    expect(await listMemoryChangesToSee(db)).toEqual([change]);
  });

  it("says why when the general knowledge moved before my click, and goes on waiting", async () => {
    memories.know({ entries: [{ text: KASSA }, { text: SPRINTS }] });
    const change = await proposed("knowledge", { action: "remove", entry: 2 }, true, NOW);
    // I said it another way meanwhile: that's another sentence.
    memories.know({ entries: [{ text: KASSA }, { text: "Sprints run three weeks." }] });
    expect(await saveMemoryChange(db, memories.access, change.id, LATER)).toEqual({ problem: "General knowledge changed since this was proposed, so it no longer fits. Ask the agent again." });
    expect((await readMemoryChange(db, change.id))?.status).toBe("waiting");
    expect(memories.known()).toHaveLength(2);
  });

  it("isn't kept when it can't be: no task, not removed whole, no switch, nothing twice", async () => {
    memories.know({ entries: [{ text: SPRINTS }] });
    const refused = async (request: Parameters<typeof proposeMemoryChange>[3]) => proposeMemoryChange(db, memories.access, "knowledge", request, true, NOW);
    expect(await refused({ action: "set_task", text: "Know everything." })).toMatchObject({ problem: expect.stringMatching(/has no task/) });
    expect(await refused({ action: "forget" })).toMatchObject({ problem: expect.stringMatching(/isn't removed whole/) });
    expect(await refused({ action: "add", text: "sprints run two weeks." })).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    expect(await refused({ action: "remove", entry: 3 })).toMatchObject({ problem: expect.stringMatching(/there's no number 3/) });
    expect(await refused({ action: "switch_on" })).toMatchObject({ problem: expect.stringMatching(/is a setting, General knowledge/) });
    expect(await listMemoryChangesToSee(db)).toEqual([]);
  });
});

describe("while the file won't take a change", () => {
  const WONT = "memories.jsonc can't be read, so nothing was saved.";

  it("nothing is kept of a change that would be saved at once", async () => {
    memories.refuse(WONT);
    await expect(proposeMemoryChange(db, memories.access, "knowledge", { action: "add", text: SPRINTS }, false, NOW)).rejects.toThrow(MemoriesFileError);
    await expect(proposeMemoryChange(db, memories.access, "title", { action: "add", text: DUTCH }, false, NOW)).rejects.toThrow(WONT);
    expect(await listMemoryChangesToSee(db)).toEqual([]);
    expect(memories.stored()).toEqual({ knowledge: null, fields: {} });
  });

  it("a change that waits is still kept: it writes nothing in the file", async () => {
    memories.refuse(WONT);
    expect((await proposed("knowledge", { action: "add", text: SPRINTS }, true, NOW)).status).toBe("waiting");
  });

  it("my click on Save says so, and the change goes on waiting", async () => {
    const change = await proposed("title", { action: "add", text: DUTCH }, true, NOW);
    memories.refuse(WONT);
    await expect(saveMemoryChange(db, memories.access, change.id, LATER)).rejects.toThrow(MemoriesFileError);
    expect(await readMemoryChange(db, change.id)).toMatchObject({ status: "waiting", seen: false, decidedAt: null });
    expect(memories.kept("title")).toEqual(TITLE_RULES);
    // Once the file takes it again, the same click saves it, after the rules the Title comes with.
    memories.refuse(null);
    expect(await saveMemoryChange(db, memories.access, change.id, LATER)).toMatchObject({ change: { status: "saved" } });
    expect(memories.kept("title")).toEqual([...TITLE_RULES, [DUTCH, "agent"]]);
  });
});

describe("the fields' memories of a database from before they were a file", () => {
  it("are none where the table isn't: a database of this version has no field_memories", async () => {
    expect(await fieldMemoriesBeforeTheFile(db)).toBeNull();
  });

  it("are read from the table as it was, without the ids its sentences had", async () => {
    await db.execute(
      sql.raw(`CREATE TABLE field_memories (
        field text PRIMARY KEY NOT NULL,
        task text,
        switched_on boolean DEFAULT true NOT NULL,
        may_ask boolean DEFAULT false NOT NULL,
        entries jsonb DEFAULT '[]'::jsonb NOT NULL,
        changed_by text NOT NULL,
        changed_at timestamp with time zone NOT NULL
      )`),
    );
    try {
      expect(await fieldMemoriesBeforeTheFile(db)).toEqual({});

      const entries = JSON.stringify([
        { id: "mem_1", text: DUTCH, by: "me", at: NOW.toISOString() },
        { id: "mem_2", text: SHORT, by: "agent", at: LATER.toISOString() },
      ]);
      await db.execute(sql`INSERT INTO field_memories (field, task, switched_on, may_ask, entries, changed_by, changed_at) VALUES
        ('title', NULL, false, true, ${entries}::jsonb, 'agent', ${LATER.toISOString()}),
        ('priority', 'Say how urgent.', true, false, '[]'::jsonb, 'me', ${NOW.toISOString()}),
        ('description', NULL, false, false, '[]'::jsonb, 'me', ${NOW.toISOString()}),
        ('comment', 'A field this sluis has none of.', true, false, '[]'::jsonb, 'me', ${NOW.toISOString()})`);

      expect(await fieldMemoriesBeforeTheFile(db)).toEqual({
        title: {
          field: "title",
          task: null,
          on: false,
          mayAsk: true,
          follows: null,
          entries: [
            { text: DUTCH, by: "me", at: NOW.toISOString() },
            { text: SHORT, by: "agent", at: LATER.toISOString() },
          ],
        },
        priority: { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null },
        // The table had no rules to start with: an empty list there is what sluis comes with now.
        description: { field: "description", task: null, on: false, mayAsk: false, follows: null, entries: null },
      });
    } finally {
      await db.execute(sql.raw("DROP TABLE field_memories"));
    }
    expect(await fieldMemoriesBeforeTheFile(db)).toBeNull();
  });
});
