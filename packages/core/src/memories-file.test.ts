/**
 * The shape of memories.jsonc (memories-file.ts): reading its value into the memories with
 * what's wrong in it, memory by memory; the value written for a memory; the words a new file
 * starts with; and its JSON schema. And the memories as one value (memories.ts): putting one
 * memory into the whole, and whether two readings keep the same for a memory.
 */
import { describe, expect, it } from "vitest";
import { FIELD_NAMES } from "./drafts/field-edit";
import { AGENT_NAMES, FIELD_AGENTS, FIELD_MEMORY_LIMITS, fieldMemoryOf, type AgentName, type StoredFieldMemory, type StoredMemoryEntry } from "./field-agents";
import { KNOWLEDGE_LIMITS, type StoredKnowledge } from "./knowledge";
import { fieldAgentIn, fieldAgentPressAt, fieldAgentPressIn, fieldAgentsIn, knowledgeIn, NO_MEMORIES, sameMemory, withFieldMemory, withKnowledge, type StoredMemories } from "./memories";
import {
  entryFileValue,
  fieldFileValue,
  knowledgeFileValue,
  MEMORIES_FILE,
  MEMORIES_SCHEMA_FILE,
  memoriesJsonSchema,
  NEW_MEMORIES_FILE,
  readMemoriesValue,
} from "./memories-file";

const AT = "2026-12-14T09:30:00.000Z";
const TEAM = "The Payments team works in the project PAY.";
const SPRINT = "Sprints run two weeks, from Thursday to Wednesday.";
const DUTCH = "Titles are in Dutch.";

const byHand = (text: string): StoredMemoryEntry => ({ text, by: "me", at: null });
/** What a switch left in the general knowledge is told, since whether the agent reads it became a setting. */
const ON_GONE = 'knowledge has "on", which it no longer takes: whether the agent reads it is General knowledge, in Settings, under AI, Memories. Take the line out.';
/** A copy that shares nothing with what it was made from. */
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The one thing wrong with a value, which keeps one memory from being read. */
const problemOf = (value: unknown) => {
  const reading = readMemoriesValue(value);
  expect(reading.problems).toHaveLength(1);
  return reading.problems[0]!;
};
/** A file's text as its value: whole-line comments taken out, as packages/memories' parser does for any comment. */
const valueOf = (text: string): unknown =>
  JSON.parse(
    text
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n"),
  );
/** The value written for these memories, the way packages/memories puts each memory's value in its place. */
const fileValue = (memories: StoredMemories) => ({
  ...(memories.knowledge ? { knowledge: knowledgeFileValue(memories.knowledge) } : {}),
  fields: Object.fromEntries(Object.values(memories.fields).map((stored) => [stored.field, fieldFileValue(stored)])),
});

describe("the file", () => {
  it("is memories.jsonc, with its schema beside it", () => {
    expect(MEMORIES_FILE).toBe("memories.jsonc");
    expect(MEMORIES_SCHEMA_FILE).toBe("memories.schema.json");
  });
});

describe("reading the file's value", () => {
  it("reads nothing from an empty file, and from one that only names its schema", () => {
    expect(readMemoriesValue({})).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
    expect(readMemoriesValue({ $schema: "./memories.schema.json", knowledge: { knows: [] }, fields: {} })).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
    expect(readMemoriesValue({ knowledge: {} }).memories.knowledge).toBeNull();
  });

  it("reads the general knowledge: a plain sentence is mine, without a time; an object says who wrote it and when", () => {
    const reading = readMemoriesValue({ knowledge: { knows: [`  ${TEAM} `, { text: SPRINT, by: "agent", at: AT }, { text: "I plan on Mondays.", at: AT }, { text: "I work in Dutch.", by: "me", at: null }] } });
    expect(reading).toEqual({
      memories: {
        knowledge: {
          entries: [byHand(TEAM), { text: SPRINT, by: "agent", at: AT }, { text: "I plan on Mondays.", by: "me", at: AT }, byHand("I work in Dutch.")],
        },
        fields: {},
      },
      problems: [],
      broken: [],
    });
  });

  it("says where a switch left in the general knowledge went, and leaves its list unread until the line is out", () => {
    // Whether the agent reads it is a setting since 2026-12-14: the file's "on" is a mistake, true or false.
    for (const on of [false, true]) {
      const reading = readMemoriesValue({ knowledge: { on, knows: [TEAM] }, fields: { title: { keepsInMind: [DUTCH] } } });
      expect(reading.problems).toEqual([{ message: ON_GONE, memory: "knowledge", path: ["knowledge", "on"] }]);
      expect(reading.broken).toEqual(["knowledge"]);
      expect(reading.memories).toEqual({ knowledge: null, fields: { title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand(DUTCH)] } } });
    }
    expect(readMemoriesValue({ knowledge: { knows: [TEAM] } }).memories.knowledge).toEqual({ entries: [byHand(TEAM)] });
  });

  it("reads a field's memory: on, not asking and the task sluis comes with unless it says otherwise", () => {
    const reading = readMemoriesValue({
      fields: {
        title: { keepsInMind: [DUTCH] },
        description: { task: "  Write what's needed, in Dutch. ", on: false, mayAsk: true, keepsInMind: [{ text: "No headings.", by: "agent", at: AT }] },
        priority: { task: "Say how urgent." },
      },
    });
    expect(reading.problems).toEqual([]);
    expect(reading.broken).toEqual([]);
    expect(reading.memories).toEqual({
      knowledge: null,
      fields: {
        title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand(DUTCH)] },
        description: { field: "description", task: "Write what's needed, in Dutch.", on: false, mayAsk: true, follows: null, entries: [{ text: "No headings.", by: "agent", at: AT }] },
        priority: { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null },
      },
    });
  });

  it("takes a task written out as sluis has it for the one sluis comes with, so a later version's reaches it", () => {
    expect(readMemoriesValue({ fields: { title: { task: `${FIELD_AGENTS.title.task}\n`, on: false } } }).memories.fields.title).toMatchObject({ task: null, on: false });
    // With nothing else said, that's the field as sluis comes with it: nothing is kept for it.
    expect(readMemoriesValue({ fields: { title: { task: FIELD_AGENTS.title.task }, description: {} } }).memories.fields).toEqual({});
    // A field I defined keeps its task, also when it's the one proposed for it.
    expect(readMemoriesValue({ fields: { priority: { task: FIELD_AGENTS.priority.task } } }).memories.fields.priority).toMatchObject({ task: FIELD_AGENTS.priority.task });
  });

  it("passes over a line that means nothing, and reads the rest", () => {
    const reading = readMemoriesValue({ knowlege: { knows: [TEAM] }, knowledge: { knows: [SPRINT] }, fields: { comment: { task: "Write one." }, title: { keepsInMind: [DUTCH] } } });
    expect(reading.problems).toEqual([
      { message: '"knowlege" means nothing in memories.jsonc, so it\'s passed over. It takes "knowledge" and "fields".', path: ["knowlege"] },
      { message: `There's no field "comment", so it's passed over. The fields are: ${AGENT_NAMES.join(", ")}.`, path: ["fields", "comment"] },
    ]);
    expect(reading.broken).toEqual([]);
    expect(reading.memories).toEqual({ knowledge: { entries: [byHand(SPRINT)] }, fields: { title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand(DUTCH)] } } });
  });

  it("reads no field from fields that isn't an object: each keeps what was read of it before", () => {
    const reading = readMemoriesValue({ knowledge: { knows: [TEAM] }, fields: [{ title: {} }] });
    expect(reading.problems).toHaveLength(1);
    expect(reading.problems[0]).toMatchObject({ path: ["fields"] });
    expect(reading.problems[0]?.message).toContain('"fields" has to be an object');
    expect(reading.broken).toEqual([...AGENT_NAMES]);
    expect(reading.memories).toEqual({ knowledge: { entries: [byHand(TEAM)] }, fields: {} });
  });

  it("reads what a field keeps in mind: left out is what sluis comes with, [] is nothing, and sluis's own rules written out are as it comes", () => {
    const rules = FIELD_AGENTS.title.rules;
    expect(readMemoriesValue({ fields: { title: { on: false } } }).memories.fields.title).toEqual({ field: "title", task: null, on: false, mayAsk: false, follows: null, entries: null });
    expect(readMemoriesValue({ fields: { title: { keepsInMind: [] } } })).toEqual({
      memories: { knowledge: null, fields: { title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [] } } },
      problems: [],
      broken: [],
    });
    // The rules as sluis has them, in their order, plain or as sluis's: the field as it came.
    expect(readMemoriesValue({ fields: { title: { keepsInMind: [...rules] } } }).memories.fields).toEqual({});
    expect(readMemoriesValue({ fields: { title: { keepsInMind: rules.map((text) => ({ text, by: "sluis" })) } } }).memories.fields).toEqual({});
    expect(readMemoriesValue({ fields: { newDescription: { keepsInMind: [...FIELD_AGENTS.newDescription.rules], on: false } } }).memories.fields.newDescription).toMatchObject({ entries: null, on: false });
    // One of them, or them with mine, is a list of mine, with who wrote each.
    expect(readMemoriesValue({ fields: { title: { keepsInMind: [{ text: rules[1], by: "sluis" }, DUTCH] } } }).memories.fields.title?.entries).toEqual([{ text: rules[1], by: "sluis", at: null }, byHand(DUTCH)]);
    expect(readMemoriesValue({ fields: { title: { keepsInMind: [...rules].reverse() } } }).memories.fields.title?.entries).toEqual([...rules].reverse().map(byHand));
    // A field sluis comes with no rules for keeps nothing in mind either way.
    expect(readMemoriesValue({ fields: { priority: { task: "Say how urgent.", keepsInMind: [] } } }).memories.fields.priority?.entries).toBeNull();
  });

  it("reads the New item dialog's agents by their names, as fields", () => {
    const reading = readMemoriesValue({ fields: { newTitle: { keepsInMind: ["Start with a verb."] }, newDescription: { task: "Write it short.", mayAsk: true } } });
    expect(reading.problems).toEqual([]);
    expect(reading.memories.fields).toEqual({
      newTitle: { field: "newTitle", task: null, on: true, mayAsk: false, follows: null, entries: [byHand("Start with a verb.")] },
      newDescription: { field: "newDescription", task: "Write it short.", on: true, mayAsk: true, follows: null, entries: null },
    });
    // Its task written out as sluis has it is the one sluis comes with: nothing to keep.
    expect(readMemoriesValue({ fields: { newDescription: { task: FIELD_AGENTS.newDescription.task } } }).memories.fields).toEqual({});
  });

  it("reads the memories a field follows: as sluis comes is kept as that, a list of mine as it is, and an empty list as following none", () => {
    // What sluis has it follow says nothing sluis doesn't: the field is as it came.
    expect(readMemoriesValue({ fields: { newTitle: { follows: ["title"] }, newDescription: { follows: ["description"] }, title: { follows: [] } } })).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
    expect(readMemoriesValue({ fields: { newTitle: { follows: ["title"], on: false } } }).memories.fields.newTitle).toEqual({ field: "newTitle", task: null, on: false, mayAsk: false, follows: null, entries: null });
    const reading = readMemoriesValue({ fields: { newDescription: { follows: [] }, newTitle: { follows: ["title", "description"] }, title: { follows: ["newTitle"] }, priority: { task: "Say how urgent.", follows: ["description"] } } });
    expect(reading.problems).toEqual([]);
    expect(reading.memories.fields).toEqual({
      newDescription: { field: "newDescription", task: null, on: true, mayAsk: false, follows: [], entries: null },
      newTitle: { field: "newTitle", task: null, on: true, mayAsk: false, follows: ["title", "description"], entries: null },
      title: { field: "title", task: null, on: true, mayAsk: false, follows: ["newTitle"], entries: null },
      priority: { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: ["description"], entries: null },
    });
    // Following none, it follows none, not sluis's.
    expect(fieldMemoryOf("newDescription", reading.memories.fields.newDescription)?.follows).toEqual([]);
    expect(fieldMemoryOf("newTitle", readMemoriesValue({ fields: { newTitle: { on: false } } }).memories.fields.newTitle)?.follows).toEqual(["title"]);
  });

  it("reads nothing from a value that isn't an object: the text's own mistakes aren't said here", () => {
    for (const value of [null, undefined, [], "knowledge", 3]) expect(readMemoriesValue(value)).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
  });

  it("gives a reading of its own each time: one changed afterwards changes no other", () => {
    const first = readMemoriesValue({});
    first.memories.fields.title = { field: "title", task: null, on: false, mayAsk: false, follows: null, entries: null };
    first.broken.push("title");
    expect(readMemoriesValue({})).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
    expect(NO_MEMORIES).toEqual({ knowledge: null, fields: {} });
  });
});

describe("a mistake in the general knowledge", () => {
  it("leaves it unread, by name, and reads the fields all the same", () => {
    const reading = readMemoriesValue({ knowledge: { knows: [TEAM, ""] }, fields: { title: { keepsInMind: [DUTCH] } } });
    expect(reading.problems).toEqual([{ message: "knowledge.knows[2] is empty. Write a sentence there, or take the line out.", memory: "knowledge", path: ["knowledge", "knows", 1] }]);
    expect(reading.broken).toEqual(["knowledge"]);
    expect(reading.memories).toEqual({ knowledge: null, fields: { title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand(DUTCH)] } } });
  });

  it.each([
    [["a list"], 'knowledge has to be an object: { "knows": [ … ] }.', ["knowledge"]],
    [{ knows: [], task: "Know things." }, 'knowledge has "task", which means nothing there. It takes "knows".', ["knowledge", "task"]],
    [{ on: "no" }, ON_GONE, ["knowledge", "on"]],
    [{ on: false }, ON_GONE, ["knowledge", "on"]],
    [{ knows: TEAM }, "knowledge.knows has to be a list of sentences, between [ and ].", ["knowledge", "knows"]],
    [{ knows: [TEAM, 3] }, "knowledge.knows[2] has to be a sentence in double quotes.", ["knowledge", "knows", 1]],
    [{ knows: [[TEAM]] }, "knowledge.knows[1] has to be a sentence in double quotes.", ["knowledge", "knows", 0]],
    [{ knows: [null] }, "knowledge.knows[1] has to be a sentence in double quotes.", ["knowledge", "knows", 0]],
    [{ knows: [{ text: TEAM, id: "m1" }] }, 'knowledge.knows[1] has "id", which means nothing there. A sentence is a text, or { "text", "by", "at" }.', ["knowledge", "knows", 0]],
    [{ knows: [{ by: "agent" }] }, 'knowledge.knows[1] needs its sentence as "text".', ["knowledge", "knows", 0]],
    [{ knows: [{ text: TEAM, by: "someone" }] }, 'knowledge.knows[1]: "by" is "me", "agent" or "sluis".', ["knowledge", "knows", 0]],
    [{ knows: [{ text: TEAM, at: "yesterday" }] }, 'knowledge.knows[1]: "at" is a moment such as "2026-12-14T09:30:00.000Z", or left out.', ["knowledge", "knows", 0]],
    [{ knows: [{ text: TEAM, at: 1765704600 }] }, 'knowledge.knows[1]: "at" is a moment such as "2026-12-14T09:30:00.000Z", or left out.', ["knowledge", "knows", 0]],
    [{ knows: [TEAM, { text: "   " }] }, "knowledge.knows[2] is empty. Write a sentence there, or take the line out.", ["knowledge", "knows", 1]],
    [{ knows: ["a".repeat(301)] }, "knowledge.knows[1] is 301 characters, and one sentence is at most 300. Say it shorter.", ["knowledge", "knows", 0]],
    [{ knows: [TEAM, SPRINT, ` ${TEAM.toUpperCase()}`] }, "knowledge.knows[3] is there twice. Once is enough: take one out.", ["knowledge", "knows", 2]],
  ] as const)("%j", (knowledge, message, path) => {
    expect(problemOf({ knowledge })).toEqual({ message, memory: "knowledge", path });
    expect(readMemoriesValue({ knowledge })).toMatchObject({ broken: ["knowledge"], memories: NO_MEMORIES });
  });

  it("says when there are too many sentences, or too much together", () => {
    const many = Array.from({ length: 61 }, (_, index) => `Sentence ${index + 1}.`);
    expect(problemOf({ knowledge: { knows: many } })).toEqual({ message: "knowledge.knows has 61 sentences, and at most 60 fit. Take some out.", memory: "knowledge", path: ["knowledge", "knows"] });
    expect(readMemoriesValue({ knowledge: { knows: many.slice(0, 60) } }).problems).toEqual([]);

    const letters = "abcdefghijk".split("");
    const full = letters.slice(0, 10).map((letter) => letter.repeat(300));
    expect(readMemoriesValue({ knowledge: { knows: full } }).memories.knowledge?.entries).toHaveLength(10);
    expect(problemOf({ knowledge: { knows: [...full, "k"] } })).toEqual({
      message: "knowledge.knows is 3,001 characters together, and 3,000 fit: it's said to the model every time. Shorten or take out some.",
      memory: "knowledge",
      path: ["knowledge", "knows"],
    });
    expect(KNOWLEDGE_LIMITS.entries).toBe(3_000);
  });

  it("holds no token: a sentence that reads like one isn't read, and the message doesn't repeat it", () => {
    // Made up for this test: it opens nothing.
    const made = `ghp_${"a1B2".repeat(9)}`;
    const problem = problemOf({ knowledge: { knows: [TEAM, `Jira's key is ${made}.`] } });
    expect(problem).toEqual({
      message: "knowledge.knows[2] reads like a token or a key. A memory is said to the model, so it can't hold one: tokens and keys belong in Settings, under Secrets.",
      memory: "knowledge",
      path: ["knowledge", "knows", 1],
    });
    expect(JSON.stringify(readMemoriesValue({ knowledge: { knows: [TEAM, `Jira's key is ${made}.`] } }))).not.toContain(made);
  });
});

describe("a mistake in a field's memory", () => {
  it("leaves that field unread, by name, and reads the others and the general knowledge", () => {
    const reading = readMemoriesValue({ knowledge: { knows: [TEAM] }, fields: { title: { keepsInMind: [DUTCH, DUTCH] }, description: { on: false }, priority: {} } });
    expect(reading.problems).toEqual([
      { message: "fields.title.keepsInMind[2] is there twice. Once is enough: take one out.", memory: "title", path: ["fields", "title", "keepsInMind", 1] },
      { message: `fields.priority needs a "task": Priority has no agent until it says what its agent should do. Such as: ${JSON.stringify(FIELD_AGENTS.priority.task)}`, memory: "priority", path: ["fields", "priority"] },
    ]);
    expect(reading.broken).toEqual(["title", "priority"]);
    expect(reading.memories).toEqual({ knowledge: { entries: [byHand(TEAM)] }, fields: { description: { field: "description", task: null, on: false, mayAsk: false, follows: null, entries: null } } });
  });

  const field = (name: AgentName, value: unknown) => ({ fields: { [name]: value } });
  it.each([
    ["title", "Titles are in Dutch.", 'fields.title has to be an object: { "task": "…", "keepsInMind": [ … ] }.', ["fields", "title"]],
    ["title", [DUTCH], 'fields.title has to be an object: { "task": "…", "keepsInMind": [ … ] }.', ["fields", "title"]],
    ["title", { knows: [DUTCH] }, 'fields.title has "knows", which means nothing there. A field takes "task", "keepsInMind", "follows", "on" and "mayAsk".', ["fields", "title", "knows"]],
    ["title", { task: "  " }, "fields.title.task has to be a text that says what Title's agent does.", ["fields", "title", "task"]],
    ["state", { task: null }, "fields.state.task has to be a text that says what Status's agent does.", ["fields", "state", "task"]],
    ["priority", { task: "a".repeat(2_001) }, "fields.priority.task is 2,001 characters, and a task is at most 2,000.", ["fields", "priority", "task"]],
    ["title", { on: 0 }, "fields.title.on is true or false.", ["fields", "title", "on"]],
    ["description", { mayAsk: "yes" }, "fields.description.mayAsk is true or false.", ["fields", "description", "mayAsk"]],
    ["priority", { task: "Say how urgent.", mayAsk: true }, "fields.priority.mayAsk is for title and description only: Priority's agent can always ask.", ["fields", "priority", "mayAsk"]],
    ["title", { keepsInMind: DUTCH }, "fields.title.keepsInMind has to be a list of sentences, between [ and ].", ["fields", "title", "keepsInMind"]],
    ["title", { keepsInMind: [DUTCH, { text: "No ids.", at: "2026-12-14" }] }, 'fields.title.keepsInMind[2]: "at" is a moment such as "2026-12-14T09:30:00.000Z", or left out.', ["fields", "title", "keepsInMind", 1]],
    ["labels", { task: "Say which tags fit.", keepsInMind: ["a".repeat(301)] }, "fields.labels.keepsInMind[1] is 301 characters, and one sentence is at most 300. Say it shorter.", ["fields", "labels", "keepsInMind", 0]],
    ["title", { follows: "description" }, 'fields.title.follows is a list of fields\' names, such as ["title"].', ["fields", "title", "follows"]],
    ["newTitle", { follows: ["title", 3] }, 'fields.newTitle.follows is a list of fields\' names, such as ["title"].', ["fields", "newTitle", "follows"]],
    ["newTitle", { follows: ["title", "comment"] }, `fields.newTitle.follows names "comment", which has no memory. The names are: ${AGENT_NAMES.join(", ")}.`, ["fields", "newTitle", "follows"]],
    ["description", { follows: ["knowledge"] }, `fields.description.follows names "knowledge", which has no memory. The names are: ${AGENT_NAMES.join(", ")}.`, ["fields", "description", "follows"]],
    ["newTitle", { follows: ["newTitle"] }, "fields.newTitle.follows: New item title's agent can't follow itself: name another field's memory.", ["fields", "newTitle", "follows"]],
    ["newDescription", { follows: ["description", "title", "description"] }, "fields.newDescription.follows: New item description's agent follows description twice. Once is enough.", ["fields", "newDescription", "follows"]],
  ] as const)("%s: %j", (name, value, message, path) => {
    expect(problemOf(field(name, value))).toEqual({ message, memory: name, path });
    expect(readMemoriesValue(field(name, value))).toMatchObject({ broken: [name], memories: NO_MEMORIES });
  });

  it("takes mayAsk as false for any field, and as true for the two its agent writes", () => {
    expect(readMemoriesValue(field("priority", { task: "Say how urgent.", mayAsk: false })).problems).toEqual([]);
    expect(readMemoriesValue(field("title", { mayAsk: true })).memories.fields.title).toMatchObject({ mayAsk: true });
    expect(readMemoriesValue(field("description", { mayAsk: true })).memories.fields.description).toMatchObject({ mayAsk: true });
  });

  it("asks every field sluis doesn't come with a memory for its task, and none of the four it does", () => {
    for (const name of AGENT_NAMES) {
      const reading = readMemoriesValue(field(name, { keepsInMind: ["Keep it short."] }));
      expect([name, reading.broken]).toEqual([name, FIELD_AGENTS[name].fromStart ? [] : [name]]);
    }
  });

  it("says when a field keeps too many sentences in mind, or too much together: less than the general knowledge holds", () => {
    const many = Array.from({ length: 41 }, (_, index) => `Rule ${index + 1}.`);
    expect(problemOf(field("title", { keepsInMind: many }))).toMatchObject({ message: "fields.title.keepsInMind has 41 sentences, and at most 40 fit. Take some out.", path: ["fields", "title", "keepsInMind"] });
    expect(problemOf(field("title", { keepsInMind: ["a".repeat(300), "b".repeat(300), "c".repeat(300), "d".repeat(101)] }))).toMatchObject({
      message: "fields.title.keepsInMind is 1,001 characters together, and 1,000 fit: it's said to the model every time. Shorten or take out some.",
      memory: "title",
    });
    expect(FIELD_MEMORY_LIMITS.entries).toBe(1_000);
  });

  it("holds no token in a task or in a sentence", () => {
    // Made up for this test: it opens nothing.
    const made = `Bearer ${"abc123".repeat(4)}`;
    expect(problemOf(field("priority", { task: `Say how urgent. Use ${made}.` }))).toEqual({
      message: "fields.priority.task reads like a token or a key. A memory is said to the model, so it can't hold one: tokens and keys belong in Settings, under Secrets.",
      memory: "priority",
      path: ["fields", "priority", "task"],
    });
    expect(problemOf(field("title", { keepsInMind: [`Use ${made}.`] }))).toMatchObject({ message: expect.stringMatching(/^fields\.title\.keepsInMind\[1\] reads like a token or a key\./), memory: "title" });
  });
});

describe("what's written for a memory", () => {
  it("is a plain sentence while it says no more than its words, else who wrote it and when", () => {
    expect(entryFileValue(byHand(DUTCH))).toBe(DUTCH);
    expect(entryFileValue({ text: DUTCH, by: "me", at: AT })).toEqual({ text: DUTCH, at: AT });
    expect(entryFileValue({ text: DUTCH, by: "agent", at: AT })).toEqual({ text: DUTCH, by: "agent", at: AT });
    expect(entryFileValue({ text: DUTCH, by: "agent", at: null })).toEqual({ text: DUTCH, by: "agent" });
    // The keys in the order they're read in the file.
    expect(Object.keys(entryFileValue({ text: DUTCH, by: "agent", at: AT }))).toEqual(["text", "by", "at"]);
  });

  it("is for a field only what differs from how a memory starts", () => {
    const start: StoredFieldMemory = { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: null };
    expect(fieldFileValue(start)).toEqual({});
    expect(fieldFileValue({ ...start, entries: [byHand(DUTCH)] })).toEqual({ keepsInMind: [DUTCH] });
    expect(fieldFileValue({ ...start, on: false })).toEqual({ on: false });
    expect(fieldFileValue({ ...start, mayAsk: true })).toEqual({ mayAsk: true });
    const all = fieldFileValue({ field: "description", task: "Write it in Dutch.", on: false, mayAsk: true, follows: null, entries: [byHand("No headings."), { text: "No ids.", by: "agent", at: AT }] });
    expect(all).toEqual({ task: "Write it in Dutch.", on: false, mayAsk: true, keepsInMind: ["No headings.", { text: "No ids.", by: "agent", at: AT }] });
    expect(Object.keys(all)).toEqual(["task", "on", "mayAsk", "keepsInMind"]);
    // Which field it is, is the key it's written under.
    expect(all).not.toHaveProperty("field");
  });

  it("writes what a field keeps in mind only when it's a list of its own: an empty one too, and a rule of sluis's as sluis's", () => {
    const start: StoredFieldMemory = { field: "title", task: null, on: false, mayAsk: false, follows: null, entries: null };
    expect(fieldFileValue(start)).toEqual({ on: false });
    expect(fieldFileValue({ ...start, entries: [] })).toEqual({ on: false, keepsInMind: [] });
    const rule = FIELD_AGENTS.title.rules[0]!;
    expect(fieldFileValue({ ...start, entries: [{ text: rule, by: "sluis", at: null }, byHand(DUTCH)] })).toEqual({ on: false, keepsInMind: [{ text: rule, by: "sluis" }, DUTCH] });
    expect(entryFileValue({ text: rule, by: "sluis", at: null })).toEqual({ text: rule, by: "sluis" });
    // And reads back as it was.
    for (const entries of [null, [], [{ text: rule, by: "sluis" as const, at: null }, byHand(DUTCH)]]) {
      const memories: StoredMemories = { knowledge: null, fields: { title: { ...start, entries } } };
      expect(readMemoriesValue(fileValue(memories))).toEqual({ memories, problems: [], broken: [] });
    }
  });

  it("names the memories a field follows only when they're mine: an empty list too, and after mayAsk", () => {
    const start: StoredFieldMemory = { field: "newDescription", task: null, on: true, mayAsk: false, follows: null, entries: null };
    expect(fieldFileValue(start)).toEqual({});
    expect(fieldFileValue({ ...start, follows: [] })).toEqual({ follows: [] });
    expect(fieldFileValue({ ...start, follows: ["title", "description"] })).toEqual({ follows: ["title", "description"] });
    const all = fieldFileValue({ ...start, task: "Write it short.", on: false, mayAsk: true, follows: ["title"], entries: [byHand("No headings.")] });
    expect(Object.keys(all)).toEqual(["task", "on", "mayAsk", "follows", "keepsInMind"]);
  });

  it("is for the general knowledge its list, always, and no switch: that's the setting's", () => {
    expect(knowledgeFileValue({ entries: [byHand(TEAM), { text: SPRINT, by: "agent", at: AT }] })).toEqual({ knows: [TEAM, { text: SPRINT, by: "agent", at: AT }] });
    expect(knowledgeFileValue({ entries: [] })).toEqual({ knows: [] });
    expect(Object.keys(knowledgeFileValue({ entries: [byHand(TEAM)] }))).toEqual(["knows"]);
  });

  it("reads back as the same memories, whoever wrote each sentence", () => {
    const entries: StoredMemoryEntry[] = [byHand("By hand."), { text: "Mine, on the page.", by: "me", at: AT }, { text: "The agent's.", by: "agent", at: AT }, { text: "The agent's, without a time.", by: "agent", at: null }];
    const knowledge: StoredKnowledge[] = [{ entries }, { entries: entries.slice(0, 1) }];
    const fields: StoredFieldMemory[] = [
      { field: "title", task: null, on: true, mayAsk: false, follows: null, entries },
      { field: "title", task: "Write a title in Dutch.", on: false, mayAsk: true, follows: null, entries: [] },
      { field: "description", task: null, on: true, mayAsk: true, follows: null, entries: [] },
      { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null },
      { field: "points", task: FIELD_AGENTS.points.task, on: false, mayAsk: false, follows: null, entries },
      { field: "title", task: null, on: true, mayAsk: false, follows: ["newTitle", "description"], entries: [] },
      { field: "newTitle", task: null, on: true, mayAsk: true, follows: null, entries },
      { field: "newDescription", task: null, on: true, mayAsk: false, follows: [], entries: [] },
      { field: "newDescription", task: "Write it short.", on: false, mayAsk: false, follows: ["title"], entries },
    ];
    for (const known of knowledge) {
      const memories: StoredMemories = { knowledge: known, fields: {} };
      expect(readMemoriesValue(fileValue(memories))).toEqual({ memories, problems: [], broken: [] });
    }
    for (const stored of fields) {
      const memories: StoredMemories = { knowledge: null, fields: { [stored.field]: stored } };
      expect(readMemoriesValue(fileValue(memories))).toEqual({ memories, problems: [], broken: [] });
    }
    const all: StoredMemories = { knowledge: knowledge[0]!, fields: { title: fields[0]!, description: fields[2]!, priority: fields[3]!, points: fields[4]!, newTitle: fields[6]!, newDescription: fields[7]! } };
    expect(readMemoriesValue(JSON.parse(JSON.stringify(fileValue(all))))).toEqual({ memories: all, problems: [], broken: [] });
  });
});

describe("a new file", () => {
  it("is JSON with comments that reads as no memories at all, without a mistake", () => {
    const value = valueOf(NEW_MEMORIES_FILE);
    expect(value).toEqual({ $schema: "./memories.schema.json", knowledge: { knows: [] }, fields: {} });
    expect(readMemoriesValue(value)).toEqual({ memories: NO_MEMORIES, problems: [], broken: [] });
    expect(NEW_MEMORIES_FILE.endsWith("}\n")).toBe(true);
  });

  it("says in its comments what it is, where a token belongs, every field's name and how much fits", () => {
    const comments = NEW_MEMORIES_FILE.split("\n").filter((line) => line.trim().startsWith("//"));
    expect(comments[0]).toBe("// sluis's memories, as JSON with comments. sluis reads this file again whenever it's saved,");
    const said = comments.join("\n");
    expect(said).toContain("No token or key belongs in it: those are in Settings, under Secrets.");
    for (const name of FIELD_NAMES) expect([name, new RegExp(`[ ,]${name}[,.]`).test(said)]).toEqual([name, true]);
    expect(said).toContain("the New item dialog's own: newTitle, newDescription and newParent.");
    for (const key of ["task", "keepsInMind", "follows", "on", "mayAsk"]) expect([key, said.includes(`"${key}"`)]).toEqual([key, true]);
    expect(said).toContain("newTitle follows title, newDescription description\n  //                  and newParent parentId.");
    expect(said).toContain("At most 3,000 characters together, 300 a sentence.");
    expect(said).toContain("At most 1,000 characters together.");
    // No line runs off an editor's side.
    for (const line of NEW_MEMORIES_FILE.split("\n")) expect([line, line.length <= 110]).toEqual([line, true]);
  });

  it("gives examples that read without a mistake when I copy them in", () => {
    const knows = /Such as: ("Sprints[^\n]*")/.exec(NEW_MEMORIES_FILE)?.[1];
    const title = /Such as: "title": (\{[^\n]*\})/.exec(NEW_MEMORIES_FILE)?.[1];
    expect(knows).toBeDefined();
    expect(title).toBeDefined();
    const reading = readMemoriesValue({ knowledge: { knows: [JSON.parse(knows!)] }, fields: { title: JSON.parse(title!) } });
    expect(reading.problems).toEqual([]);
    expect(reading.memories).toEqual({ knowledge: { entries: [byHand(SPRINT)] }, fields: { title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand("Titles are at most eight words.")] } } });
  });
});

describe("the file's JSON schema", () => {
  type Schema = { type?: string; required?: string[]; additionalProperties?: boolean; properties?: Record<string, Schema>; items?: { anyOf: Schema[] }; maxItems?: number; maxLength?: number; minLength?: number; enum?: string[]; uniqueItems?: boolean; description?: string };
  const schema = memoriesJsonSchema() as Schema & { $schema: string; title: string };
  const top = schema.properties!;
  const fields = top.fields!.properties!;

  it("is draft-07, plain JSON, and takes the three things the file has and nothing else", () => {
    expect(schema.$schema).toBe("http://json-schema.org/draft-07/schema#");
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(top)).toEqual(["$schema", "knowledge", "fields"]);
    expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
    // Made anew each time: whoever writes it can't change the next one.
    expect(memoriesJsonSchema()).toEqual(schema);
    expect(memoriesJsonSchema()).not.toBe(memoriesJsonSchema());
  });

  it("takes for the general knowledge its list alone, with the list's limits: no switch", () => {
    const knowledge = top.knowledge!;
    expect(knowledge.additionalProperties).toBe(false);
    expect(Object.keys(knowledge.properties!)).toEqual(["knows"]);
    expect(knowledge.required).toBeUndefined();
    expect(knowledge.properties!.knows).toMatchObject({ type: "array", maxItems: 60, description: "Short sentences. At most 3,000 characters together." });
  });

  it("takes a sentence as a text, or as an object with its text, who wrote it and when", () => {
    const [plain, whole] = top.knowledge!.properties!.knows!.items!.anyOf;
    expect(plain).toEqual({ type: "string", minLength: 1, maxLength: 300 });
    expect(whole).toMatchObject({ type: "object", required: ["text"], additionalProperties: false });
    expect(Object.keys(whole!.properties!)).toEqual(["text", "by", "at"]);
    expect(whole!.properties!.text).toEqual({ type: "string", minLength: 1, maxLength: 300 });
    expect(whole!.properties!.by!.enum).toEqual(["me", "agent", "sluis"]);
    expect(whole!.properties!.at).toMatchObject({ type: "string", format: "date-time" });
    expect(fields.title!.properties!.keepsInMind!.items!.anyOf).toEqual([plain, whole]);
  });

  it("names every field, in the fields' order, then the New item dialog's two, and no other", () => {
    expect(Object.keys(fields)).toEqual([...AGENT_NAMES]);
    expect(top.fields!.additionalProperties).toBe(false);
    for (const name of AGENT_NAMES) {
      const one = fields[name]!;
      expect([name, one.type, one.additionalProperties, one.description]).toEqual([name, "object", false, `${FIELD_AGENTS[name].label}'s agent.`]);
      expect([name, one.properties!.task]).toEqual([name, expect.objectContaining({ type: "string", minLength: 1, maxLength: 2_000 })]);
      expect([name, one.properties!.keepsInMind]).toEqual([name, expect.objectContaining({ type: "array", maxItems: 40 })]);
    }
  });

  it("asks a task of every field sluis doesn't come with a memory for, and says which task is proposed", () => {
    for (const name of AGENT_NAMES) {
      const { fromStart, task } = FIELD_AGENTS[name];
      expect([name, fields[name]!.required]).toEqual([name, fromStart ? undefined : ["task"]]);
      expect([name, fields[name]!.properties!.task!.description]).toEqual([name, fromStart ? "What its button does. Left out: the task sluis comes with." : `What its button does. The task proposed for it: ${task}`]);
    }
  });

  it("has the switch to ask first only for the fields their agent writes", () => {
    expect(AGENT_NAMES.filter((name) => "mayAsk" in fields[name]!.properties!)).toEqual(["title", "description", "newTitle", "newDescription"]);
    for (const name of AGENT_NAMES) expect([name, Object.keys(fields[name]!.properties!)]).toEqual([name, FIELD_AGENTS[name].kind === "write" ? ["task", "keepsInMind", "follows", "on", "mayAsk"] : ["task", "keepsInMind", "follows", "on"]]);
  });

  it("takes for follows each other memory's name once, and says what it follows as sluis comes", () => {
    for (const name of AGENT_NAMES) {
      const follows = fields[name]!.properties!.follows as Schema & { items: { enum: string[] } };
      expect([name, follows.type, follows.uniqueItems, follows.items.enum]).toEqual([name, "array", true, AGENT_NAMES.filter((other) => other !== name)]);
    }
    expect(fields.newTitle!.properties!.follows!.description).toBe('Other fields\' memories whose rules it keeps in mind too. Left out: ["title"], as sluis comes.');
    expect(fields.newDescription!.properties!.follows!.description).toBe('Other fields\' memories whose rules it keeps in mind too. Left out: ["description"], as sluis comes.');
    expect(fields.title!.properties!.follows!.description).toBe("Other fields' memories whose rules it keeps in mind too. Left out: none, as sluis comes.");
  });

  it("allows exactly the keys the reading takes: what an editor marks, sluis wouldn't read, and the other way round", () => {
    const fine: Record<string, unknown> = { task: "Say what fits.", keepsInMind: ["Keep it short."], follows: [], on: false, mayAsk: true, knows: [TEAM] };
    const unknownKey = (reading: ReturnType<typeof readMemoriesValue>) => reading.problems.some((problem) => problem.message.includes("means nothing"));
    for (const key of Object.keys(top.knowledge!.properties!)) expect([key, readMemoriesValue({ knowledge: { [key]: fine[key] } }).problems]).toEqual([key, []]);
    for (const key of ["task", "keepsInMind", "mayAsk", "follows", "entries"]) expect([key, unknownKey(readMemoriesValue({ knowledge: { [key]: fine[key] ?? [] } }))]).toEqual([key, true]);
    // A switch there is a mistake of its own, which says where it went.
    expect(readMemoriesValue({ knowledge: { on: fine.on } }).problems.map((problem) => problem.message)).toEqual([ON_GONE]);
    for (const name of AGENT_NAMES) {
      const whole = Object.fromEntries(Object.keys(fields[name]!.properties!).map((key) => [key, fine[key]]));
      expect([name, readMemoriesValue({ fields: { [name]: whole } }).problems]).toEqual([name, []]);
      expect([name, unknownKey(readMemoriesValue({ fields: { [name]: { ...whole, knows: [TEAM] } } }))]).toEqual([name, true]);
    }
    for (const key of Object.keys(top)) expect([key, unknownKey(readMemoriesValue({ [key]: key === "$schema" ? "./memories.schema.json" : {} }))]).toEqual([key, false]);
    expect(unknownKey(readMemoriesValue({ memories: {} }))).toBe(true);
  });
});

describe("the memories as one value", () => {
  const title: StoredFieldMemory = { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [byHand(DUTCH)] };
  const priority: StoredFieldMemory = { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null };
  const known: StoredKnowledge = { entries: [byHand(TEAM)] };

  it("takes one memory in or out, and leaves the others and what it was given as they were", () => {
    const start: StoredMemories = { knowledge: known, fields: { title } };
    const before = copyOf(start);
    expect(withFieldMemory(start, "priority", priority)).toEqual({ knowledge: known, fields: { title, priority } });
    expect(withFieldMemory(start, "title", { ...title, on: false })).toEqual({ knowledge: known, fields: { title: { ...title, on: false } } });
    expect(withFieldMemory(start, "title", null)).toEqual({ knowledge: known, fields: {} });
    expect(withFieldMemory(start, "priority", null)).toEqual(start);
    expect(withKnowledge(start, null)).toEqual({ knowledge: null, fields: { title } });
    expect(withKnowledge(NO_MEMORIES, known)).toEqual({ knowledge: known, fields: {} });
    expect(start).toEqual(before);
    expect(NO_MEMORIES).toEqual({ knowledge: null, fields: {} });
  });

  it("is read as every field's agent in the fields' order, one field's agent, and the general knowledge", () => {
    const memories: StoredMemories = { knowledge: known, fields: { priority, title } };
    expect(fieldAgentsIn(memories).map((agent) => agent.field)).toEqual([...AGENT_NAMES]);
    expect(fieldAgentsIn(memories).filter((agent) => agent.memory?.asCame === false).map((agent) => agent.field)).toEqual(["title", "priority"]);
    expect(fieldAgentIn(memories, "priority")).toMatchObject({ field: "priority", label: "Priority", memory: { task: "Say how urgent.", ownTask: true, asCame: false } });
    expect(fieldAgentIn(memories, "points")).toMatchObject({ field: "points", memory: null });
    expect(fieldAgentIn(NO_MEMORIES, "title")).toMatchObject({ memory: { asCame: true, entries: FIELD_AGENTS.title.rules.map((text) => expect.objectContaining({ text, by: "sluis", at: null })) } });
    expect(knowledgeIn(memories)).toMatchObject({ entries: [{ text: TEAM, by: "me", at: null }] });
    expect(knowledgeIn(NO_MEMORIES)).toEqual({ entries: [] });
  });

  it("is read for a press at a place: the New item dialog's own Parent once it has a memory, the item's Parent before that (PLAN.md M35)", () => {
    const parent = { field: "parentId" as const, task: "Find the epic it belongs under.", on: true, mayAsk: false, follows: null, entries: [{ text: "Bugs go under a feature.", by: "me" as const, at: null }] };
    expect(fieldAgentPressAt(NO_MEMORIES, "parentId", "newItem", true)).toMatchObject({ field: "parentId", memory: null });
    expect(fieldAgentPressAt({ knowledge: null, fields: { parentId: parent } }, "parentId", "newItem", true)).toMatchObject({ field: "parentId", memory: { task: "Find the epic it belongs under." } });
    const own: StoredMemories = { knowledge: null, fields: { parentId: parent, newParent: { field: "newParent", task: "Find the feature it belongs under.", on: false, mayAsk: false, follows: null, entries: [] } } };
    // Its own, off as it is: the dialog's button is then gone, not handed back to the item's.
    expect(fieldAgentPressAt(own, "parentId", "newItem", true)).toMatchObject({ field: "newParent", memory: { task: "Find the feature it belongs under.", on: false }, followed: [{ field: "parentId" }] });
    expect(fieldAgentPressAt(own, "parentId", "item", true)).toMatchObject({ field: "parentId" });
    expect(fieldAgentPressAt(NO_MEMORIES, "title", "newItem", true)).toMatchObject({ field: "newTitle", memory: { asCame: true } });
  });

  it("is read for a press with the switch for all fields and the rules of the memories it follows", () => {
    const memories: StoredMemories = { knowledge: known, fields: { title: { ...title, on: false }, newTitle: { field: "newTitle", task: null, on: true, mayAsk: false, follows: ["description", "title"], entries: [byHand("Start with a verb.")] } } };
    const press = fieldAgentPressIn(memories, "newTitle", true);
    // The Description as sluis comes gives the rules it comes with; the Title, off, its own all the same.
    expect(press).toEqual({
      ...fieldAgentIn(memories, "newTitle"),
      agentsOn: true,
      followed: [
        { field: "description", label: "Description", entries: fieldAgentIn(NO_MEMORIES, "description").memory!.entries },
        { field: "title", label: "Title", entries: fieldAgentIn(memories, "title").memory!.entries },
      ],
    });
    expect(press.followed[0]!.entries.map((entry) => entry.text)).toEqual(FIELD_AGENTS.description.rules);
    expect(fieldAgentPressIn(memories, "newTitle", false)).toMatchObject({ agentsOn: false, followed: [{ field: "description" }, { field: "title" }] });
    // As sluis comes: the New item dialog's title follows the item's Title, with the rules each comes with.
    expect(fieldAgentPressIn(NO_MEMORIES, "newTitle", true)).toMatchObject({
      agentsOn: true,
      followed: [{ field: "title", entries: FIELD_AGENTS.title.rules.map((text) => expect.objectContaining({ text, by: "sluis" })) }],
      memory: { follows: ["title"], entries: FIELD_AGENTS.newTitle.rules.map((text) => expect.objectContaining({ text, by: "sluis" })) },
    });
    // The Title keeping nothing in mind gives none.
    expect(fieldAgentPressIn({ knowledge: null, fields: { title: { ...title, entries: [] } } }, "newTitle", true).followed).toEqual([]);
    expect(fieldAgentPressIn(memories, "priority", true)).toMatchObject({ memory: null, followed: [] });
  });

  it("says whether two readings keep the same for one memory, whatever the others do", () => {
    const one: StoredMemories = { knowledge: known, fields: { title } };
    const other: StoredMemories = { knowledge: { entries: [byHand(TEAM), byHand(SPRINT)] }, fields: { title: copyOf(title), priority } };
    expect(sameMemory(one, other, "title")).toBe(true);
    expect(sameMemory(one, other, "knowledge")).toBe(false);
    expect(sameMemory(one, other, "priority")).toBe(false);
    // Neither has one for it: the same.
    expect(sameMemory(one, other, "points")).toBe(true);
    expect(sameMemory(NO_MEMORIES, { knowledge: null, fields: {} }, "knowledge")).toBe(true);
    // Who wrote a sentence and when count: the file says them.
    expect(sameMemory(one, { ...one, fields: { title: { ...title, entries: [{ text: DUTCH, by: "agent", at: AT }] } } }, "title")).toBe(false);
    expect(sameMemory(one, withKnowledge(one, { entries: [{ text: TEAM, by: "agent", at: AT }] }), "knowledge")).toBe(false);
    expect(sameMemory(one, withKnowledge(one, copyOf(known)), "knowledge")).toBe(true);
  });

  it("keeps a memory the file has a mistake at out of a change's reach: the reading before and the one after differ only there", () => {
    const before = readMemoriesValue({ knowledge: { knows: [TEAM] }, fields: { title: { keepsInMind: [DUTCH] } } });
    const after = readMemoriesValue({ knowledge: { knows: [TEAM, ""] }, fields: { title: { keepsInMind: [DUTCH] } } });
    expect(after.broken).toEqual(["knowledge"]);
    expect(sameMemory(before.memories, after.memories, "title")).toBe(true);
    expect(sameMemory(before.memories, after.memories, "knowledge")).toBe(false);
  });
});

describe("memories.jsonc's schema, as published", () => {
  it("is what docs/memories.schema.json shows: a change of the file's shape is one made on purpose", async () => {
    await expect(`${JSON.stringify(memoriesJsonSchema(), null, 2)}\n`).toMatchFileSnapshot("../../../docs/memories.schema.json");
  });

  it("starts a new file with what docs/memories.new.jsonc shows", async () => {
    await expect(NEW_MEMORIES_FILE).toMatchFileSnapshot("../../../docs/memories.new.jsonc");
  });
});
