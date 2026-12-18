/** Looking back at a conversation, in the database (look-backs.ts; PLAN.md M29): what one is given of it. */
import { NO_MEMORIES, type ChatMessage, type MemoriesAccess, type StoredMemories } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveChat } from "./chats";
import type { Db } from "./client";
import { readLookBack } from "./look-backs";
import { dropMemoryChange, proposeMemoryChange } from "./memory-changes";
import { dropSkillChange, proposeSkillChange } from "./skills";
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
const skills = { list: () => Promise.resolve([]), read: () => Promise.resolve({ problem: "" }), change: async (_name: string, work: (now: null) => Promise<{ done: () => unknown }>) => (await work(null)).done() } as unknown as Parameters<typeof proposeSkillChange>[1];

/** A sentence proposed in a conversation, and then not saved. */
async function refused(text: string, threadId: string, at: Date): Promise<void> {
  const proposed = await proposeMemoryChange(db, memories, "knowledge", { action: "add", text, threadId }, true, at);
  if ("problem" in proposed) throw new Error(proposed.problem);
  await dropMemoryChange(db, proposed.change.id, at);
}

describe("what a look back is given", () => {
  it("is the conversation without what the tools answered, and what was proposed before", async () => {
    await save("a", BUSY);
    await refused("The checkout team is called Kassa.", "a", NOW);
    await proposeSkillChange(db, skills, "bug-report", { action: "new", description: "How bugs are reported.", instructions: "Count them." }, { ask: true, on: [], now: NOW });

    const given = await readLookBack(db, "a", 10_000);
    expect(given).toMatchObject({ threadId: "a", title: "About a" });
    expect(given!.said).toContain("The person: How do the bugs stand?");
    expect(given!.said).toContain("The agent called get_work_item with {}: it worked,");
    expect(given!.said).not.toContain("Other people's words");
    expect(given!.proposed).toEqual([expect.stringMatching(/Kassa.*\(the person didn't save it\)$/), expect.stringMatching(/bug-report: How bugs are reported\. \(waits for the person\)$/)]);
    expect(await readLookBack(db, "gone", 10_000)).toBeNull();
  });

  it("names what I didn't save in another conversation too, the last ten, and not what I saved there", async () => {
    await save("a", BUSY);
    await save("b", BUSY);
    for (let index = 1; index <= 12; index += 1) await refused(`Refused ${index}.`, "b", later(index));
    await proposeMemoryChange(db, memories, "knowledge", { action: "add", text: "Saved elsewhere.", threadId: "b" }, false, NOW);
    const sprint = await proposeSkillChange(db, skills, "sprint-clean-up", { action: "new", description: "How a sprint is cleaned up.", instructions: "Carry over." }, { ask: true, on: [], now: NOW });
    if ("problem" in sprint) throw new Error(sprint.problem);
    await dropSkillChange(db, sprint.change.id, later(1));

    const { proposed } = (await readLookBack(db, "a", 10_000))!;
    expect(proposed.filter((one) => one.includes("Refused"))).toHaveLength(10);
    expect(proposed.join("\n")).not.toMatch(/Refused [12]\./);
    expect(proposed.join("\n")).toContain("Refused 12.");
    expect(proposed.join("\n")).not.toContain("Saved elsewhere.");
    expect(proposed.at(-1)).toMatch(/sprint-clean-up: How a sprint is cleaned up\. \(the person didn't save it\)$/);
  });
});
