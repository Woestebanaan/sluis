/**
 * What the agent knows (knowledge.ts): its name among the memories, what it is while nothing
 * is kept, the rules for a change, and the two parts of the chat agent's prompt: what it knows,
 * and the rules I gave the fields' agents.
 */
import { describe, expect, it } from "vitest";
import { FIELD_NAMES } from "./drafts/field-edit";
import { FIELD_MEMORY_LIMITS, fieldAgentOf, fieldAgentsOf, memoryEntryId, type StoredFieldMemory, type StoredMemoryEntry } from "./field-agents";
import {
  changeKnowledge,
  fieldRulesPrompt,
  KNOWLEDGE,
  KNOWLEDGE_LABEL,
  KNOWLEDGE_LIMITS,
  knowledgeChangeSchema,
  knowledgeOf,
  knowledgePrompt,
  knowledgeSchema,
  MEMORY_NAMES,
  memoryLabel,
  memoryNameSchema,
  type StoredKnowledge,
} from "./knowledge";

const NOW = new Date("2026-12-14T09:00:00.000Z");
const LATER = new Date("2026-12-15T09:00:00.000Z");
const TEAM = "The Payments team works in the project PAY.";
const SPRINT = "A sprint is two weeks and starts on a Monday.";

const mine = (text: string, at: string | null = NOW.toISOString()): StoredMemoryEntry => ({ text, by: "me", at });
/** A copy that shares nothing with what it was made from. */
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const knowing = (...texts: string[]): StoredKnowledge => ({ on: true, entries: texts.map((text) => mine(text)) });
/** A change that's kept, as something in the file: one that leaves nothing to keep is asked for by itself. */
const change = (...args: Parameters<typeof changeKnowledge>): StoredKnowledge => {
  const result = changeKnowledge(...args);
  if ("problem" in result) throw new Error(result.problem);
  if (!result.stored) throw new Error("Nothing is left to keep.");
  return result.stored;
};
const sent = (stored: StoredKnowledge) => stored.entries.map(({ text }) => ({ id: memoryEntryId(text), text }));

describe("the memories by name", () => {
  it("are what the agent knows, then every field in its order", () => {
    expect(KNOWLEDGE).toBe("knowledge");
    expect(MEMORY_NAMES).toEqual(["knowledge", ...FIELD_NAMES]);
    // No field is called that, or it couldn't be told from one in a route or as remember's field.
    expect((FIELD_NAMES as readonly string[]).includes(KNOWLEDGE)).toBe(false);
    for (const name of MEMORY_NAMES) expect([name, memoryNameSchema.safeParse(name).success]).toEqual([name, true]);
    expect(memoryNameSchema.safeParse("comment").success).toBe(false);
  });

  it("are called by a field's label, or what the agent knows", () => {
    expect(memoryLabel("knowledge")).toBe("What the agent knows");
    expect(memoryLabel("knowledge")).toBe(KNOWLEDGE_LABEL);
    expect(memoryLabel("title")).toBe("Title");
    expect(memoryLabel("state")).toBe("Status");
  });

  it("holds more than a field's memory, in sentences as long as a field's", () => {
    expect(KNOWLEDGE_LIMITS).toEqual({ entries: 3_000, entry: 300, entryCount: 60 });
    expect(KNOWLEDGE_LIMITS.entry).toBe(FIELD_MEMORY_LIMITS.entry);
  });
});

describe("what the agent knows", () => {
  it("is nothing, and on, while nothing is kept", () => {
    expect(knowledgeOf(null)).toEqual({ on: true, entries: [] });
    expect(knowledgeOf(undefined)).toEqual({ on: true, entries: [] });
  });

  it("gives each sentence the id that comes from its words, and keeps who wrote it and when", () => {
    const stored: StoredKnowledge = { on: false, entries: [mine(TEAM, null), { text: SPRINT, by: "agent", at: NOW.toISOString() }] };
    const knowledge = knowledgeOf(stored);
    expect(knowledge).toEqual({
      on: false,
      entries: [
        { id: memoryEntryId(TEAM), text: TEAM, by: "me", at: null },
        { id: memoryEntryId(SPRINT), text: SPRINT, by: "agent", at: NOW.toISOString() },
      ],
    });
    expect(knowledgeSchema.parse(knowledge)).toEqual(knowledge);
  });
});

describe("changing what the agent knows", () => {
  it("adds the first sentence to nothing, as whoever wrote it, at the time given", () => {
    expect(change(null, { entries: [{ text: TEAM }] }, "me", NOW)).toEqual({ on: true, entries: [{ text: TEAM, by: "me", at: NOW.toISOString() }] });
    expect(change(undefined, { entries: [{ text: TEAM }] }, "agent", LATER)).toEqual({ on: true, entries: [{ text: TEAM, by: "agent", at: LATER.toISOString() }] });
  });

  it("keeps who wrote a sentence and when while its words stay, and says who changed one", () => {
    const first = knowing(TEAM);
    const second = change(first, { entries: [...sent(first), { text: SPRINT }] }, "agent", LATER);
    expect(second.entries).toEqual([mine(TEAM), { text: SPRINT, by: "agent", at: LATER.toISOString() }]);
    // Sent back without its id, the same words are the same sentence; the order is as sent.
    expect(change(second, { entries: [{ text: SPRINT }, { text: TEAM }] }, "me", LATER).entries).toEqual([second.entries[1], second.entries[0]]);
    // Reworded under its id, it's the agent's from then on.
    const third = change(second, { entries: [{ id: memoryEntryId(TEAM), text: "The Payments team works in PAYOPS." }, { id: memoryEntryId(SPRINT), text: SPRINT }] }, "agent", LATER);
    expect(third.entries).toEqual([{ text: "The Payments team works in PAYOPS.", by: "agent", at: LATER.toISOString() }, second.entries[1]]);
  });

  it("keeps a sentence I typed into the file by hand, which has no time", () => {
    const byHand: StoredKnowledge = { on: true, entries: [mine(TEAM, null)] };
    expect(change(byHand, { entries: [...sent(byHand), { text: SPRINT }] }, "agent", LATER).entries).toEqual([mine(TEAM, null), { text: SPRINT, by: "agent", at: LATER.toISOString() }]);
  });

  it("switches off and on, and leaves what a change doesn't name as it was", () => {
    const off = change(knowing(TEAM), { on: false }, "me", LATER);
    expect(off).toEqual({ on: false, entries: [mine(TEAM)] });
    expect(change(off, { entries: [...sent(off), { text: SPRINT }] }, "agent", LATER)).toMatchObject({ on: false, entries: [{ text: TEAM }, { text: SPRINT }] });
    expect(change(off, { on: true }, "me", LATER)).toEqual(knowing(TEAM));
  });

  it("keeps nothing once it's on and empty: the file needs no line for it", () => {
    expect(changeKnowledge(knowing(TEAM), { entries: [] }, "me", LATER)).toEqual({ stored: null });
    expect(changeKnowledge(null, { on: true }, "me", LATER)).toEqual({ stored: null });
    expect(changeKnowledge({ on: false, entries: [] }, { on: true }, "me", LATER)).toEqual({ stored: null });
    // Off and empty is something to keep: the switch is.
    expect(changeKnowledge(null, { on: false }, "me", LATER)).toEqual({ stored: { on: false, entries: [] } });
    expect(changeKnowledge({ on: false, entries: [mine(TEAM)] }, { entries: [] }, "me", LATER)).toEqual({ stored: { on: false, entries: [] } });
  });

  it("refuses the same thing twice, and a sentence that's gone meanwhile", () => {
    expect(changeKnowledge(null, { entries: [{ text: "A sprint is two weeks." }, { text: "a sprint is two weeks." }] }, "me", NOW)).toEqual({ problem: '"a sprint is two weeks." is there twice. Once is enough: it\'s said every time.' });
    expect(changeKnowledge(knowing(TEAM), { entries: [{ id: "gone", text: TEAM }] }, "me", NOW)).toEqual({ problem: "What the agent knows has nothing with the id gone any more. Read the memory again, then change it." });
    // An id that was a sentence's before I reworded it in the file is gone too.
    expect(changeKnowledge(knowing("The Payments team works in PAYOPS."), { entries: [{ id: memoryEntryId(TEAM), text: SPRINT }] }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/has nothing with the id m[0-9a-z]+ any more/) });
  });

  it("refuses what doesn't fit, whole, and drops nothing to make room", () => {
    const letters = "abcdefghij".split("");
    const full = knowing(...letters.map((letter) => `${letter.repeat(299)}.`));
    expect(full.entries.reduce((sum, entry) => sum + entry.text.length, 0)).toBe(KNOWLEDGE_LIMITS.entries);
    // Exactly full is kept as it is.
    expect(change(full, { entries: sent(full) }, "agent", LATER)).toEqual(full);
    expect(changeKnowledge(full, { entries: [...sent(full), { text: "One more." }] }, "agent", LATER)).toEqual({
      problem: "What the agent knows would be 3,009 characters, and 3,000 fit. Shorten or remove something first; nothing was changed.",
    });
  });

  it("holds no token: a sentence that reads like one is refused, with where it belongs", () => {
    // Made up for this test: nothing here opens anything.
    for (const text of ["ghp_" + "a1B2".repeat(9), "Bearer " + "abc123".repeat(4)]) {
      const refused = changeKnowledge(knowing(TEAM), { entries: [{ text: TEAM }, { text: `Jira's key is ${text}.` }] }, "agent", NOW);
      expect(refused).toEqual({ problem: expect.stringContaining("reads like a token") });
      expect(refused).toEqual({ problem: expect.stringContaining("belong in Settings, under Secrets") });
    }
  });

  it("leaves what it was given as it was", () => {
    const stored = knowing(TEAM);
    const before = copyOf(stored);
    change(stored, { entries: [...sent(stored), { text: SPRINT }], on: false }, "agent", LATER);
    expect(stored).toEqual(before);
  });
});

describe("PATCH /api/memories/knowledge's body", () => {
  it("trims, and says in words what's too long, empty or too many", () => {
    expect(knowledgeChangeSchema.parse({ on: false, entries: [{ id: "m1abc", text: "  A sprint is two weeks. " }] })).toEqual({ on: false, entries: [{ id: "m1abc", text: "A sprint is two weeks." }] });
    expect(knowledgeChangeSchema.parse({ entries: [] })).toEqual({ entries: [] });
    const problem = (body: unknown) => knowledgeChangeSchema.safeParse(body).error?.issues[0]?.message;
    expect(problem({})).toBe("Send what should change: on or entries.");
    expect(problem({ entries: [{ text: " " }] })).toBe("Something to know can't be empty.");
    expect(problem({ entries: [{ text: "a".repeat(301) }] })).toBe("One thing to know is at most 300 characters.");
    expect(problem({ entries: Array.from({ length: 61 }, (_, index) => ({ text: `Sentence ${index + 1}.` })) })).toBe("The agent knows at most 60 things.");
    expect(knowledgeChangeSchema.safeParse({ entries: Array.from({ length: 60 }, (_, index) => ({ text: `Sentence ${index + 1}.` })) }).success).toBe(true);
  });

  it("takes nothing a field's memory has and it hasn't, and no word on who wrote a sentence", () => {
    expect(knowledgeChangeSchema.safeParse({ task: "Know things." }).success).toBe(false);
    expect(knowledgeChangeSchema.safeParse({ on: true, mayAsk: true }).success).toBe(false);
    expect(knowledgeChangeSchema.safeParse({ entries: [{ text: "A sprint is two weeks.", by: "me" }] }).success).toBe(false);
    expect(knowledgeChangeSchema.safeParse({ entries: [{ id: "", text: "A sprint is two weeks." }] }).success).toBe(false);
    expect(knowledgeChangeSchema.safeParse({ entries: [{ id: "m".repeat(65), text: "A sprint is two weeks." }] }).success).toBe(false);
  });
});

describe("what the chat agent is told it knows", () => {
  it("is nothing while it's switched off, whatever is in the list", () => {
    expect(knowledgePrompt(knowledgeOf({ on: false, entries: [mine(TEAM)] }))).toBe("");
    expect(knowledgePrompt(knowledgeOf({ on: false, entries: [] }))).toBe("");
  });

  it("is one line that says so while the list is empty, so it knows the list is there", () => {
    expect(knowledgePrompt(knowledgeOf(null))).toBe("What you know about the person and their work, from earlier conversations: nothing yet.");
  });

  it("numbers the sentences as remember numbers them, each on a line", () => {
    expect(knowledgePrompt(knowledgeOf(knowing(TEAM, SPRINT)))).toBe(
      `What you know about the person and their work, from earlier conversations and from what they wrote down for you. Go by it; where it differs from what a tool shows now, say so:\n1. ${TEAM}\n2. ${SPRINT}`,
    );
    // Who wrote a sentence, when, and its id are not the model's to read.
    const prompt = knowledgePrompt(knowledgeOf({ on: true, entries: [{ text: TEAM, by: "agent", at: NOW.toISOString() }] }));
    expect(prompt.endsWith(`say so:\n1. ${TEAM}`)).toBe(true);
    expect(prompt).not.toContain(memoryEntryId(TEAM));
    expect(prompt).not.toContain("2026");
  });
});

describe("the fields' rules the chat agent is told", () => {
  const field = (name: StoredFieldMemory["field"], over: Partial<StoredFieldMemory>): StoredFieldMemory => ({ field: name, task: null, on: true, mayAsk: false, entries: [], ...over });
  const title = field("title", { entries: [mine("Titles are in Dutch."), mine("A bug's title starts with its component.")] });
  const priority = field("priority", { task: "Say how urgent.", entries: [mine("A security bug is at least High.")] });

  it("are what each field's agent keeps in mind, a line a field, in the fields' order", () => {
    expect(fieldRulesPrompt(fieldAgentsOf([priority, title]), true)).toBe(
      "The person's rules for fields. Follow them whenever you write or choose that field's value in a draft:\n- Title: Titles are in Dutch. A bug's title starts with its component.\n- Priority: A security bug is at least High.",
    );
  });

  it("leave out a field whose agent is off, one that keeps nothing in mind, and one without an agent", () => {
    const off = field("description", { on: false, entries: [mine("Descriptions are in Dutch.")] });
    const empty = field("state", { task: "Say where it stands." });
    const prompt = fieldRulesPrompt(fieldAgentsOf([title, off, empty]), true);
    expect(prompt).toBe("The person's rules for fields. Follow them whenever you write or choose that field's value in a draft:\n- Title: Titles are in Dutch. A bug's title starts with its component.");
    // A field's task is its own agent's, not the chat agent's.
    expect(fieldRulesPrompt(fieldAgentsOf([field("title", { task: "Write a title in Dutch.", entries: [mine("No ids.")] })]), true)).not.toContain("Write a title in Dutch.");
  });

  it("are nothing when no field has a rule, and nothing while field agents are switched off", () => {
    expect(fieldRulesPrompt(fieldAgentsOf([]), true)).toBe("");
    expect(fieldRulesPrompt([fieldAgentOf("title", null), fieldAgentOf("priority", null)], true)).toBe("");
    expect(fieldRulesPrompt([], true)).toBe("");
    expect(fieldRulesPrompt(fieldAgentsOf([title, priority]), false)).toBe("");
  });
});
