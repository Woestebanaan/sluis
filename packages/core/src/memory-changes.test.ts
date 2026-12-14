/**
 * A change the agent proposes to a memory (memory-changes.ts): what its request comes to
 * against the memories as they are, the change in words, and making it at my click, for a
 * field's memory and for what the agent knows.
 */
import { describe, expect, it } from "vitest";
import { FIELD_AGENTS, memoryEntryId, type MemoryAuthor, type StoredMemoryEntry } from "./field-agents";
import { KNOWLEDGE_LIMITS } from "./knowledge";
import { fieldAgentIn, fieldAgentsIn, knowledgeIn, NO_MEMORIES, type StoredMemories } from "./memories";
import {
  applyMemoryOp,
  fieldAgentsResponseSchema,
  memoriesViewSchema,
  memoryChangeSavedSchema,
  memoryChangeSchema,
  memoryOpPreview,
  memoryOpTitle,
  memoryOpWords,
  memoryProposalRequestSchema,
  memoryProposalResponseSchema,
  resolveMemoryProposal,
  type MemoryOp,
} from "./memory-changes";

const NOW = new Date("2026-12-12T09:00:00Z");
const LATER = new Date("2026-12-13T10:00:00Z");
const DUTCH = "Titles are in Dutch.";
const COMPONENT = "A bug's title starts with its component.";
const TEAM = "The Payments team works in the project PAY.";
const SPRINT = "A sprint is two weeks and starts on a Monday.";

const mine = (text: string): StoredMemoryEntry => ({ text, by: "me", at: NOW.toISOString() });
/** A copy that shares nothing with what it was made from. */
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The title's memory with these things kept in mind, by me. */
const titleWith = (...texts: string[]): StoredMemories => ({ knowledge: null, fields: { title: { field: "title", task: null, on: true, mayAsk: false, entries: texts.map(mine) } } });
/** What the agent knows with these sentences, by me. */
const knowing = (...texts: string[]): StoredMemories => ({ knowledge: { on: true, entries: texts.map(mine) }, fields: {} });

type Name = Parameters<typeof resolveMemoryProposal>[1];
type Request = Parameters<typeof resolveMemoryProposal>[2];
const opOf = (resolved: ReturnType<typeof resolveMemoryProposal>): MemoryOp => {
  if ("problem" in resolved) throw new Error(resolved.problem);
  return resolved.op;
};
const problemOf = (memories: StoredMemories, name: Name, request: Request): string => {
  const resolved = resolveMemoryProposal(memories, name, request);
  return "problem" in resolved ? resolved.problem : "no problem";
};
const made = (memories: StoredMemories, name: Name, op: MemoryOp, by: MemoryAuthor = "agent", now = LATER): StoredMemories => {
  const applied = applyMemoryOp(memories, name, op, by, now);
  if ("problem" in applied) throw new Error(applied.problem);
  return applied.memories;
};

describe("what the agent asks for", () => {
  it("takes an action with its text, a number, a reason and the conversation, and nothing else", () => {
    expect(memoryProposalRequestSchema.parse({ action: "add", text: "  Titles are in Dutch. ", reason: "You said so.", threadId: "chat_1" })).toEqual({ action: "add", text: DUTCH, reason: "You said so.", threadId: "chat_1" });
    expect(memoryProposalRequestSchema.safeParse({ action: "show" }).success).toBe(false);
    expect(memoryProposalRequestSchema.safeParse({ action: "remove", entry: 0 }).success).toBe(false);
    expect(memoryProposalRequestSchema.safeParse({ action: "add", text: "x", by: "me" }).success).toBe(false);
  });

  it("numbers as far as the longest list goes, which is what the agent knows", () => {
    expect(memoryProposalRequestSchema.safeParse({ action: "remove", entry: KNOWLEDGE_LIMITS.entryCount }).success).toBe(true);
    expect(memoryProposalRequestSchema.safeParse({ action: "remove", entry: KNOWLEDGE_LIMITS.entryCount + 1 }).success).toBe(false);
  });

  it("is kept for a field or for what the agent knows, and for nothing else", () => {
    const change = { id: "mc_1", label: "What the agent knows", op: { op: "add", text: TEAM }, words: `Know from now on: "${TEAM}"`, was: null, becomes: TEAM, reason: null, status: "waiting", seen: false, createdAt: NOW.toISOString(), decidedAt: null, threadId: null };
    expect(memoryChangeSchema.safeParse({ ...change, field: "knowledge" }).success).toBe(true);
    expect(memoryChangeSchema.safeParse({ ...change, field: "title" }).success).toBe(true);
    expect(memoryChangeSchema.safeParse({ ...change, field: "comment" }).success).toBe(false);
    expect(memoryProposalResponseSchema.safeParse({ id: "mc_1", field: "knowledge", label: "What the agent knows", words: change.words, waits: true }).success).toBe(true);
  });
});

describe("what's read of the memories", () => {
  const read = { agentsOn: true, knowledge: knowledgeIn(knowing(TEAM)), fields: fieldAgentsIn(titleWith(DUTCH)), fromAgent: [] };

  it("is what the agent knows beside every field's agent, for the agent and for the page", () => {
    expect(fieldAgentsResponseSchema.parse(read)).toEqual(read);
    expect(read.knowledge).toEqual({ on: true, entries: [{ id: memoryEntryId(TEAM), ...mine(TEAM) }] });
    expect(fieldAgentsResponseSchema.safeParse({ ...read, knowledge: undefined }).success).toBe(false);
  });

  it("says for the page alone which file they're in, and what's wrong in it", () => {
    const file = { path: "/data/memories.jsonc", canOpen: true, problems: [{ message: "Line 4: a sentence can't be empty.", line: 4, memory: "knowledge" }, { message: "There's a comma too many." }] };
    expect(memoriesViewSchema.parse({ ...read, file })).toEqual({ ...read, file });
    expect(memoriesViewSchema.safeParse(read).success).toBe(false);
    expect(memoriesViewSchema.safeParse({ ...read, file: { ...file, problems: [{ message: "x", memory: "comment" }] } }).success).toBe(false);
  });

  it("answers a saved change with the memory it changed: the field's agent, or what the agent knows", () => {
    const change = { id: "mc_1", field: "knowledge", label: "What the agent knows", op: { op: "add", text: TEAM }, words: "x", was: null, becomes: TEAM, reason: null, status: "saved", seen: true, createdAt: NOW.toISOString(), decidedAt: LATER.toISOString(), threadId: null };
    expect(memoryChangeSavedSchema.safeParse({ change, agent: null, knowledge: read.knowledge }).success).toBe(true);
    expect(memoryChangeSavedSchema.safeParse({ change: { ...change, field: "title" }, agent: fieldAgentIn(titleWith(DUTCH), "title"), knowledge: null }).success).toBe(true);
    expect(memoryChangeSavedSchema.safeParse({ change }).success).toBe(false);
  });
});

describe("the change a request comes to, for a field", () => {
  it("adds a sentence, to a memory as sluis came with it too", () => {
    expect(resolveMemoryProposal(NO_MEMORIES, "title", { action: "add", text: DUTCH })).toEqual({ op: { op: "add", text: DUTCH } });
  });

  it("names what it changes or removes by its number, and keeps the id and the words it had", () => {
    const memories = titleWith(DUTCH, COMPONENT);
    expect(resolveMemoryProposal(memories, "title", { action: "remove", entry: 2 })).toEqual({ op: { op: "remove", entryId: memoryEntryId(COMPONENT), was: COMPONENT } });
    expect(resolveMemoryProposal(memories, "title", { action: "change", entry: 1, text: "Titles are in English." })).toEqual({
      op: { op: "change", entryId: memoryEntryId(DUTCH), was: DUTCH, text: "Titles are in English." },
    });
  });

  it("says what's missing or wrong in words the model can act on", () => {
    const memories = titleWith(DUTCH);
    expect(problemOf(memories, "title", { action: "remove" })).toBe("Say which one, by its number. Call remember with action show for title to see what it keeps in mind, numbered.");
    expect(problemOf(memories, "title", { action: "remove", entry: 3 })).toBe("Title's agent keeps in mind one thing; there's no number 3. Call remember with action show for title to see what it keeps in mind, numbered.");
    expect(problemOf(NO_MEMORIES, "title", { action: "change", entry: 1, text: "x" })).toMatch(/^Title's agent keeps in mind nothing; there's no number 1\./);
    expect(problemOf(titleWith(DUTCH, COMPONENT), "title", { action: "remove", entry: 5 })).toMatch(/^Title's agent keeps in mind 2 things; there's no number 5\./);
    expect(problemOf(memories, "title", { action: "change", entry: 1 })).toBe("Give the sentence as it should be as text.");
    expect(problemOf(memories, "title", { action: "change", entry: 1, text: DUTCH })).toBe('Number 1 says that already: "Titles are in Dutch.".');
    expect(problemOf(memories, "title", { action: "add" })).toBe("Give the sentence to keep in mind as text.");
    expect(problemOf(memories, "title", { action: "add", text: "a".repeat(301) })).toBe("One sentence is at most 300 characters; this is 301. Say it shorter.");
    expect(problemOf(memories, "title", { action: "change", entry: 1, text: "a".repeat(301) })).toMatch(/at most 300 characters; this is 301/);
    expect(problemOf(memories, "title", { action: "set_task" })).toBe("Give the whole task as text.");
    expect(problemOf(memories, "title", { action: "set_task", text: FIELD_AGENTS.title.task })).toBe("That is Title's task already.");
    expect(problemOf(memories, "title", { action: "switch_on" })).toBe("Title's agent is on already.");
    expect(resolveMemoryProposal(memories, "title", { action: "switch_off" })).toEqual({ op: { op: "switch", on: false } });
    expect(problemOf(NO_MEMORIES, "title", { action: "forget" })).toBe("Title's memory is as sluis came with it: there's nothing to reset.");
    expect(resolveMemoryProposal(memories, "title", { action: "forget" })).toEqual({ op: { op: "forget" } });
  });

  it("asks for a task first where a field has no agent yet", () => {
    const noAgent = "Priority has no agent yet. Propose its task first: action set_task, with what its agent should do as text.";
    expect(problemOf(NO_MEMORIES, "priority", { action: "add", text: "A security bug is at least High." })).toBe(noAgent);
    expect(problemOf(NO_MEMORIES, "priority", { action: "remove", entry: 1 })).toBe(noAgent);
    expect(problemOf(NO_MEMORIES, "priority", { action: "switch_off" })).toBe(noAgent);
    expect(problemOf(NO_MEMORIES, "priority", { action: "forget" })).toBe("Priority has no memory to remove.");
    expect(resolveMemoryProposal(NO_MEMORIES, "priority", { action: "set_task", text: "Say how urgent." })).toEqual({ op: { op: "task", task: "Say how urgent." } });
  });

  it("reads only the memory it names: what the agent knows doesn't count as a field's", () => {
    expect(problemOf(knowing(TEAM), "title", { action: "remove", entry: 1 })).toMatch(/keeps in mind nothing/);
    expect(problemOf(titleWith(DUTCH), "knowledge", { action: "remove", entry: 1 })).toMatch(/^You know nothing/);
  });
});

describe("the change a request comes to, for what the agent knows", () => {
  it("adds a sentence, to nothing too, and names one by its number", () => {
    expect(resolveMemoryProposal(NO_MEMORIES, "knowledge", { action: "add", text: TEAM })).toEqual({ op: { op: "add", text: TEAM } });
    const memories = knowing(TEAM, SPRINT);
    expect(resolveMemoryProposal(memories, "knowledge", { action: "remove", entry: 2 })).toEqual({ op: { op: "remove", entryId: memoryEntryId(SPRINT), was: SPRINT } });
    expect(resolveMemoryProposal(memories, "knowledge", { action: "change", entry: 1, text: "The Payments team works in PAY and in PAYOPS." })).toEqual({
      op: { op: "change", entryId: memoryEntryId(TEAM), was: TEAM, text: "The Payments team works in PAY and in PAYOPS." },
    });
  });

  it("switches it off and on, and says when it is that already", () => {
    expect(resolveMemoryProposal(knowing(TEAM), "knowledge", { action: "switch_off" })).toEqual({ op: { op: "switch", on: false } });
    expect(problemOf(NO_MEMORIES, "knowledge", { action: "switch_on" })).toBe("What you know is switched on already.");
    const off: StoredMemories = { knowledge: { on: false, entries: [mine(TEAM)] }, fields: {} };
    expect(problemOf(off, "knowledge", { action: "switch_off" })).toBe("What you know is switched off already.");
    expect(resolveMemoryProposal(off, "knowledge", { action: "switch_on" })).toEqual({ op: { op: "switch", on: true } });
  });

  it("says what's missing or wrong in words the model can act on", () => {
    const memories = knowing(TEAM);
    const toSee = "Call remember with action show and field knowledge to see what you know, numbered.";
    expect(problemOf(memories, "knowledge", { action: "add" })).toBe("Give the sentence to know as text.");
    expect(problemOf(memories, "knowledge", { action: "add", text: "a".repeat(301) })).toBe("One sentence is at most 300 characters; this is 301. Say it shorter.");
    expect(problemOf(memories, "knowledge", { action: "remove" })).toBe(`Say which one, by its number. ${toSee}`);
    expect(problemOf(NO_MEMORIES, "knowledge", { action: "remove", entry: 1 })).toBe(`You know nothing; there's no number 1. ${toSee}`);
    expect(problemOf(memories, "knowledge", { action: "remove", entry: 2 })).toBe(`You know one thing; there's no number 2. ${toSee}`);
    expect(problemOf(knowing(TEAM, SPRINT), "knowledge", { action: "change", entry: 3, text: "x" })).toBe(`You know 2 things; there's no number 3. ${toSee}`);
    expect(problemOf(memories, "knowledge", { action: "change", entry: 1 })).toBe("Give the sentence as it should be as text.");
    expect(problemOf(memories, "knowledge", { action: "change", entry: 1, text: TEAM })).toBe(`Number 1 says that already: "${TEAM}".`);
  });

  it("has no task, and isn't removed whole", () => {
    expect(problemOf(knowing(TEAM), "knowledge", { action: "set_task", text: "Know things." })).toBe(
      "What you know has no task: it's a list of sentences. Add one with action add, or name a field whose agent's task you mean.",
    );
    expect(problemOf(knowing(TEAM), "knowledge", { action: "forget" })).toBe("What you know isn't removed whole. Remove a sentence by its number with action remove, or switch it off with switch_off.");
  });
});

describe("a change in words, and what it was and becomes", () => {
  const memories = titleWith(DUTCH);
  const id = memoryEntryId(DUTCH);
  it.each([
    [{ op: "add", text: "No abbreviations." }, "Keep in mind for Title", 'Keep in mind for Title: "No abbreviations."', null, "No abbreviations."],
    [
      { op: "change", entryId: id, was: DUTCH, text: "Titles are in English." },
      "Change what Title's agent keeps in mind",
      'Change what Title\'s agent keeps in mind: "Titles are in Dutch." becomes "Titles are in English."',
      DUTCH,
      "Titles are in English.",
    ],
    [{ op: "remove", entryId: id, was: DUTCH }, "No longer keep in mind for Title", 'No longer keep in mind for Title: "Titles are in Dutch."', DUTCH, null],
    [{ op: "task", task: "Write a title." }, "A new task for Title's agent", "A new task for Title's agent", FIELD_AGENTS.title.task, "Write a title."],
    [{ op: "switch", on: false }, "Switch Title's agent off", "Switch Title's agent off", "On", "Off"],
    [{ op: "forget" }, "Reset Title's memory to how sluis came with it", "Reset Title's memory to how sluis came with it", `${FIELD_AGENTS.title.task}\n- Titles are in Dutch.`, FIELD_AGENTS.title.task],
  ] as const)("for a field: %o", (op, title, words, was, becomes) => {
    expect(memoryOpTitle("title", op)).toBe(title);
    expect(memoryOpWords("title", op)).toBe(words);
    expect(memoryOpPreview(memories, "title", op)).toEqual({ was, becomes });
  });

  it("removes a memory I defined, and defines one from nothing", () => {
    expect(memoryOpWords("priority", { op: "forget" })).toBe("Remove Priority's memory");
    expect(memoryOpPreview(NO_MEMORIES, "priority", { op: "task", task: "Say how urgent." })).toEqual({ was: null, becomes: "Say how urgent." });
    const priority: StoredMemories = { knowledge: null, fields: { priority: { field: "priority", task: "Say how urgent.", on: false, mayAsk: false, entries: [mine("A security bug is at least High.")] } } };
    expect(memoryOpPreview(priority, "priority", { op: "forget" })).toEqual({ was: "Say how urgent.\n- A security bug is at least High.", becomes: null });
    expect(memoryOpPreview(priority, "priority", { op: "switch", on: true })).toEqual({ was: "Off", becomes: "On" });
    expect(memoryOpPreview(NO_MEMORIES, "priority", { op: "switch", on: true })).toEqual({ was: null, becomes: "On" });
  });

  const known = knowing(TEAM);
  const knownId = memoryEntryId(TEAM);
  it.each([
    [{ op: "add", text: SPRINT }, "Know from now on", `Know from now on: "${SPRINT}"`, null, SPRINT],
    [{ op: "change", entryId: knownId, was: TEAM, text: "The Payments team works in PAYOPS." }, "Change what the agent knows", `Change what the agent knows: "${TEAM}" becomes "The Payments team works in PAYOPS."`, TEAM, "The Payments team works in PAYOPS."],
    [{ op: "remove", entryId: knownId, was: TEAM }, "No longer know", `No longer know: "${TEAM}"`, TEAM, null],
    [{ op: "switch", on: false }, "Stop the agent reading what it knows", "Stop the agent reading what it knows", "On", "Off"],
    [{ op: "switch", on: true }, "Have the agent read what it knows again", "Have the agent read what it knows again", "On", "On"],
  ] as const)("for what the agent knows: %o", (op, title, words, was, becomes) => {
    expect(memoryOpTitle("knowledge", op)).toBe(title);
    expect(memoryOpWords("knowledge", op)).toBe(words);
    expect(memoryOpPreview(known, "knowledge", op)).toEqual({ was, becomes });
  });

  it("has a heading for a change what the agent knows can't take, and nothing to show for it", () => {
    expect(memoryOpTitle("knowledge", { op: "forget" })).toBe("What the agent knows");
    expect(memoryOpPreview(known, "knowledge", { op: "task", task: "Know things." })).toEqual({ was: null, becomes: null });
    expect(memoryOpPreview({ knowledge: { on: false, entries: [mine(TEAM)] }, fields: {} }, "knowledge", { op: "switch", on: true })).toEqual({ was: "Off", becomes: "On" });
  });
});

describe("a kept change to a field's memory, made at my click", () => {
  it("adds as the agent's, and leaves what I wrote as mine", () => {
    const next = made(titleWith(DUTCH), "title", { op: "add", text: "No abbreviations." });
    expect(next.fields.title?.entries).toEqual([mine(DUTCH), { text: "No abbreviations.", by: "agent", at: LATER.toISOString() }]);
    expect(next.knowledge).toBeNull();
  });

  it("adds to a field that's as sluis came with it, which gets its line in the file from that", () => {
    expect(made(NO_MEMORIES, "title", { op: "add", text: DUTCH })).toEqual({ knowledge: null, fields: { title: { field: "title", task: null, on: true, mayAsk: false, entries: [{ text: DUTCH, by: "agent", at: LATER.toISOString() }] } } });
  });

  it("changes and removes the sentence that was shown, and leaves the others as they were", () => {
    const memories = titleWith(DUTCH, COMPONENT);
    const changed = made(memories, "title", opOf(resolveMemoryProposal(memories, "title", { action: "change", entry: 1, text: "Titles are in English." })));
    expect(changed.fields.title?.entries).toEqual([{ text: "Titles are in English.", by: "agent", at: LATER.toISOString() }, mine(COMPONENT)]);
    const removed = made(memories, "title", opOf(resolveMemoryProposal(memories, "title", { action: "remove", entry: 2 })));
    expect(removed.fields.title?.entries).toEqual([mine(DUTCH)]);
  });

  it("finds a sentence by its words where the change was kept with an id from before", () => {
    const memories = titleWith(DUTCH, COMPONENT);
    expect(made(memories, "title", { op: "remove", entryId: "mem_17", was: COMPONENT }).fields.title?.entries).toEqual([mine(DUTCH)]);
    expect(made(memories, "title", { op: "change", entryId: "mem_16", was: DUTCH, text: "Titles are in English." }).fields.title?.entries.map((entry) => entry.text)).toEqual(["Titles are in English.", COMPONENT]);
  });

  it("refuses when the memory moved since it was proposed: nothing else is touched in its place", () => {
    const memories = titleWith(DUTCH, COMPONENT);
    const remove = opOf(resolveMemoryProposal(memories, "title", { action: "remove", entry: 1 }));
    const moved = { problem: "What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again." };
    // I removed it myself meanwhile, so the second is the first now.
    const meanwhile = made(memories, "title", remove, "me");
    expect(meanwhile.fields.title?.entries).toEqual([mine(COMPONENT)]);
    expect(applyMemoryOp(meanwhile, "title", remove, "agent", LATER)).toEqual(moved);
    // Or I reworded it, on the page or in the file.
    expect(applyMemoryOp(titleWith("Titles are in Dutch, always.", COMPONENT), "title", remove, "agent", LATER)).toEqual(moved);
    expect(applyMemoryOp(titleWith("Titles are in Dutch, always.", COMPONENT), "title", { op: "change", entryId: memoryEntryId(DUTCH), was: DUTCH, text: "Titles are in English." }, "agent", LATER)).toEqual(moved);
    // Or the whole memory went.
    expect(applyMemoryOp(NO_MEMORIES, "title", remove, "agent", LATER)).toEqual(moved);
  });

  it("goes through the memory's own rules: nothing twice, no token, and what fits", () => {
    const memories = titleWith(DUTCH);
    expect(applyMemoryOp(memories, "title", { op: "add", text: "titles are in dutch." }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    // Made up for this test: it opens nothing.
    expect(applyMemoryOp(memories, "title", { op: "add", text: `Use ghp_${"a1B2".repeat(9)} for Jira.` }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/Secrets/) });
    const full = titleWith("a".repeat(300), "b".repeat(300), "c".repeat(300));
    expect(applyMemoryOp(full, "title", { op: "add", text: "d".repeat(200) }, "agent", NOW)).toEqual({
      problem: "What Title's agent keeps in mind would be 1,100 characters, and 1,000 fit. Shorten or remove something first; nothing was changed.",
    });
  });

  it("sets a task, switches, and forgets", () => {
    const memories = titleWith(DUTCH);
    const kept = memories.fields.title!.entries;
    expect(made(memories, "title", { op: "task", task: "Write a title." }).fields.title).toEqual({ field: "title", task: "Write a title.", on: true, mayAsk: false, entries: kept });
    expect(made(memories, "title", { op: "switch", on: false }).fields.title).toMatchObject({ on: false, entries: kept });
    expect(made(memories, "title", { op: "forget" })).toEqual(NO_MEMORIES);
    // A field without a memory gets one from its task.
    expect(made(NO_MEMORIES, "priority", { op: "task", task: "Say how urgent." }).fields).toEqual({ priority: { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, entries: [] } });
    expect(applyMemoryOp(NO_MEMORIES, "priority", { op: "add", text: "A security bug is at least High." }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/no agent yet/) });
  });

  it("takes a field's line out of the file again when a change leaves it as sluis came with it", () => {
    const off: StoredMemories = { knowledge: null, fields: { title: { field: "title", task: null, on: false, mayAsk: false, entries: [] } } };
    expect(made(off, "title", { op: "switch", on: true })).toEqual(NO_MEMORIES);
    expect(made(titleWith(DUTCH), "title", { op: "remove", entryId: memoryEntryId(DUTCH), was: DUTCH })).toEqual(NO_MEMORIES);
  });

  it("leaves every other memory, and the memories it was given, as they were", () => {
    const memories: StoredMemories = { knowledge: { on: true, entries: [mine(TEAM)] }, fields: { ...titleWith(DUTCH).fields, priority: { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, entries: [] } } };
    const before = copyOf(memories);
    const next = made(memories, "title", { op: "add", text: "No abbreviations." });
    expect(memories).toEqual(before);
    expect(next.knowledge).toEqual(before.knowledge);
    expect(next.fields.priority).toEqual(before.fields.priority);
    expect(made(memories, "title", { op: "forget" })).toEqual({ knowledge: before.knowledge, fields: { priority: before.fields.priority } });
    expect(memories).toEqual(before);
  });
});

describe("a kept change to what the agent knows, made at my click", () => {
  it("adds as the agent's to nothing, and after what I wrote", () => {
    expect(made(NO_MEMORIES, "knowledge", { op: "add", text: TEAM })).toEqual({ knowledge: { on: true, entries: [{ text: TEAM, by: "agent", at: LATER.toISOString() }] }, fields: {} });
    expect(made(knowing(TEAM), "knowledge", { op: "add", text: SPRINT }).knowledge?.entries).toEqual([mine(TEAM), { text: SPRINT, by: "agent", at: LATER.toISOString() }]);
  });

  it("changes and removes a sentence, and keeps nothing once the last one went", () => {
    const memories = knowing(TEAM, SPRINT);
    const changed = made(memories, "knowledge", opOf(resolveMemoryProposal(memories, "knowledge", { action: "change", entry: 2, text: "A sprint is three weeks." })));
    expect(changed.knowledge).toEqual({ on: true, entries: [mine(TEAM), { text: "A sprint is three weeks.", by: "agent", at: LATER.toISOString() }] });
    const removed = made(memories, "knowledge", opOf(resolveMemoryProposal(memories, "knowledge", { action: "remove", entry: 1 })));
    expect(removed.knowledge).toEqual({ on: true, entries: [mine(SPRINT)] });
    expect(made(removed, "knowledge", { op: "remove", entryId: memoryEntryId(SPRINT), was: SPRINT })).toEqual(NO_MEMORIES);
  });

  it("switches off with its list kept, and on again", () => {
    const off = made(knowing(TEAM), "knowledge", { op: "switch", on: false });
    expect(off.knowledge).toEqual({ on: false, entries: [mine(TEAM)] });
    expect(made(off, "knowledge", { op: "switch", on: true }).knowledge).toEqual({ on: true, entries: [mine(TEAM)] });
    // Off with nothing in it is still something to keep; on with nothing is not.
    expect(made(NO_MEMORIES, "knowledge", { op: "switch", on: false }).knowledge).toEqual({ on: false, entries: [] });
    expect(made({ knowledge: { on: false, entries: [] }, fields: {} }, "knowledge", { op: "switch", on: true })).toEqual(NO_MEMORIES);
    // A sentence added while it's off is kept, and it stays off.
    expect(made(off, "knowledge", { op: "add", text: SPRINT }).knowledge).toMatchObject({ on: false, entries: [{ text: TEAM }, { text: SPRINT }] });
  });

  it("refuses when it moved since the change was proposed", () => {
    const memories = knowing(TEAM, SPRINT);
    const remove = opOf(resolveMemoryProposal(memories, "knowledge", { action: "remove", entry: 1 }));
    const moved = { problem: "What the agent knows changed since this was proposed, so it no longer fits. Ask the agent again." };
    expect(applyMemoryOp(made(memories, "knowledge", remove, "me"), "knowledge", remove, "agent", LATER)).toEqual(moved);
    expect(applyMemoryOp(knowing("The Payments team works in PAYOPS.", SPRINT), "knowledge", remove, "agent", LATER)).toEqual(moved);
    expect(applyMemoryOp(NO_MEMORIES, "knowledge", remove, "agent", LATER)).toEqual(moved);
  });

  it("goes through its own rules: nothing twice, no token, and what fits, which is more than a field's", () => {
    const memories = knowing(TEAM);
    expect(applyMemoryOp(memories, "knowledge", { op: "add", text: TEAM.toUpperCase() }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    // Made up for this test: it opens nothing.
    expect(applyMemoryOp(memories, "knowledge", { op: "add", text: `Jira's key is ghp_${"a1B2".repeat(9)}.` }, "agent", NOW)).toMatchObject({ problem: expect.stringMatching(/Secrets/) });
    const letters = "abcdefghij".split("");
    const full = knowing(...letters.map((letter) => letter.repeat(290)));
    expect(made(knowing(...letters.slice(0, 4).map((letter) => letter.repeat(290))), "knowledge", { op: "add", text: "z".repeat(200) }).knowledge?.entries).toHaveLength(5);
    expect(applyMemoryOp(full, "knowledge", { op: "add", text: "z".repeat(200) }, "agent", NOW)).toEqual({
      problem: "What the agent knows would be 3,100 characters, and 3,000 fit. Shorten or remove something first; nothing was changed.",
    });
  });

  it("refuses a task for it, and removing it whole, and leaves the fields alone", () => {
    const refused = { problem: "What the agent knows has no task and isn't removed whole, so this change can't be made." };
    expect(applyMemoryOp(knowing(TEAM), "knowledge", { op: "task", task: "Know things." }, "agent", NOW)).toEqual(refused);
    expect(applyMemoryOp(knowing(TEAM), "knowledge", { op: "forget" }, "agent", NOW)).toEqual(refused);
    const memories: StoredMemories = { ...knowing(TEAM), fields: titleWith(DUTCH).fields };
    expect(made(memories, "knowledge", { op: "add", text: SPRINT }).fields).toEqual(memories.fields);
  });
});
