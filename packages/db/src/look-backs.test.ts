/** Looking back at a conversation, in the database (look-backs.ts; PLAN.md M29): which one is due, what one is given of it, and how far it was read. */
import { JOB_QUEUES, LOOK_BACK_AFTER_MS, NO_MEMORIES, type ChatMessage, type MemoriesAccess, type StoredMemories } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readChat, saveChat } from "./chats";
import type { Db } from "./client";
import { finishJobRun, startJobRun } from "./jobs";
import { lookBackDue, noteLookedBack, readLookBack, scanRunning } from "./look-backs";
import { dropMemoryChange, proposeMemoryChange } from "./memory-changes";
import { proposeSkillChange } from "./skills";
import { createTestDb } from "./test-support";

const NOW = new Date("2026-12-17T09:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => void ({ db, close } = await createTestDb()));
afterEach(() => close());

const me = (id: string, content: string): ChatMessage => ({ id, role: "user", parts: [{ type: "text", content }] });
const agent = (id: string, content: string, calls = 0): ChatMessage => ({
  id,
  role: "assistant",
  parts: [...Array.from({ length: calls }, (_, index) => ({ type: "tool-call", id: `${id}-${index}`, name: "get_work_item", arguments: "{}", output: { title: "Other people's words" } })), { type: "text", content }],
});
const save = (id: string, messages: ChatMessage[], at = NOW) => saveChat(db, id, { title: `About ${id}`, messages }, at);
const BUSY = [me("1", "How do the bugs stand?"), agent("2", "Three are open.", 5)];
const memories: MemoriesAccess = { read: () => Promise.resolve(NO_MEMORIES), update: async (work) => (await work(NO_MEMORIES as StoredMemories)).done() };

describe("the conversation that wants a look back by itself", () => {
  it("is one nobody wrote in for ten minutes, worth one, and not a week old; the longest waiting first", async () => {
    await save("busy", BUSY);
    await save("busier", BUSY, later(1));
    await save("short", [me("1", "How many bugs?"), agent("2", "Three.", 1)], later(-5));
    await save("old", BUSY, later(-8 * 24 * 60));
    expect(await lookBackDue(db, new Date(NOW.getTime() + LOOK_BACK_AFTER_MS - 1))).toBeNull();
    expect(await lookBackDue(db, later(20))).toBe("busy");
    await noteLookedBack(db, "busy", "2", later(20));
    expect(await lookBackDue(db, later(20))).toBe("busier");
    await noteLookedBack(db, "busier", "2", later(20));
    expect(await lookBackDue(db, later(20))).toBeNull();
  });

  it("wants one again once enough is added, and not for a thank you", async () => {
    await save("a", BUSY);
    await noteLookedBack(db, "a", "2", later(20));
    await save("a", [...BUSY, me("3", "Thanks"), agent("4", "Sure.")], later(30));
    expect(await lookBackDue(db, later(60))).toBeNull();
    // What wasn't worth one counts along with what's added after it.
    await save("a", [...BUSY, me("3", "Thanks"), agent("4", "Sure."), me("5", "No, per project.")], later(61));
    expect(await lookBackDue(db, later(90))).toBe("a");
    expect(await readLookBack(db, "a", { maxChars: 10_000, all: false })).toMatchObject({ to: "5", said: expect.stringMatching(/The agent: Three are open\.\nThe person: Thanks\nThe agent: Sure\.\nThe person: No, per project\.$/) });
  });

  it("goes on wanting one when something was added while it was looked at", async () => {
    await save("a", BUSY);
    await save("a", [...BUSY, me("3", "That's not what I asked"), agent("4", "Per project, then.")], later(5));
    await noteLookedBack(db, "a", "2", later(6));
    expect(await lookBackDue(db, later(30))).toBe("a");
    expect(await readChat(db, "a")).toMatchObject({ updatedAt: later(5).toISOString() });
  });

  it("is none while no more proposals can wait", async () => {
    await save("busy", BUSY);
    for (let index = 0; index < 20; index += 1) await proposeMemoryChange(db, memories, "knowledge", { action: "add", text: `Fact ${index}.` }, true, NOW);
    expect(await lookBackDue(db, later(20))).toBeNull();
  });
});

describe("what a look back is given", () => {
  it("is the conversation without what the tools answered, and what was proposed before", async () => {
    await save("a", BUSY);
    const kassa = await proposeMemoryChange(db, memories, "knowledge", { action: "add", text: "The checkout team is called Kassa.", threadId: "a" }, true, NOW);
    if ("problem" in kassa) throw new Error(kassa.problem);
    await dropMemoryChange(db, kassa.change.id, NOW);
    const skills = { list: () => Promise.resolve([]), read: () => Promise.resolve({ problem: "" }), change: async (_name: string, work: (now: null) => Promise<{ done: () => unknown }>) => (await work(null)).done() } as unknown as Parameters<typeof proposeSkillChange>[1];
    await proposeSkillChange(db, skills, "bug-report", { action: "new", description: "How bugs are reported.", instructions: "Count them." }, { ask: true, on: [], now: NOW });

    const given = await readLookBack(db, "a", { maxChars: 10_000, all: true });
    expect(given).toMatchObject({ threadId: "a", title: "About a", to: "2" });
    expect(given!.said).toContain("The agent called get_work_item with {}: it worked,");
    expect(given!.said).not.toContain("Other people's words");
    expect(given!.proposed).toEqual([expect.stringMatching(/Kassa.*\(the person didn't save it\)$/), expect.stringMatching(/bug-report: How bugs are reported\. \(waits for the person\)$/)]);
    expect(await readLookBack(db, "gone", { maxChars: 10_000, all: true })).toBeNull();
  });

  it("is all of it when I ask, whatever was looked at before", async () => {
    await save("a", BUSY);
    await noteLookedBack(db, "a", "2", NOW);
    expect((await readLookBack(db, "a", { maxChars: 10_000, all: false }))!.said).toBe("");
    expect((await readLookBack(db, "a", { maxChars: 10_000, all: true }))!.said).toContain("How do the bugs stand?");
  });
});

it("knows when a scan is at the model", async () => {
  expect(await scanRunning(db)).toBe(false);
  await startJobRun(db, JOB_QUEUES.poll, NOW);
  expect(await scanRunning(db)).toBe(false);
  const scan = await startJobRun(db, JOB_QUEUES.scanItem, NOW);
  expect(await scanRunning(db)).toBe(true);
  await finishJobRun(db, scan, { outcome: "succeeded", now: later(1) });
  expect(await scanRunning(db)).toBe(false);
});
