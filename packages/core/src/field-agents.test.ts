/**
 * A field's agent and its memory (field-agents.ts): the fields, what a memory is while nothing
 * is kept for it, what's said to the model, the rules for a change, and a sentence's id from
 * its words.
 */
import { describe, expect, it } from "vitest";
import { FIELD_NAMES } from "./drafts/field-edit";
import {
  AGENT_NAMES,
  agentAt,
  agentNameSchema,
  agentServing,
  asSluisCameWithIt,
  changeFieldMemory,
  FIELD_AGENTS,
  FIELD_MEMORY_LIMITS,
  fieldAgentCalls,
  fieldAgentOf,
  fieldAgentsOf,
  fieldMemoryChangeSchema,
  fieldMemoryOf,
  fieldMemoryPrompt,
  followedRules,
  isItemField,
  keptEntries,
  memoryEntryId,
  NEW_ITEM_AGENTS,
  ownEntries,
  placesOf,
  pressedMemory,
  readsLikeToken,
  rulesKept,
  shownEntries,
  startingEntries,
  type StoredFieldMemory,
} from "./field-agents";

const NOW = new Date("2026-12-12T09:00:00.000Z");
const LATER = new Date("2026-12-13T09:00:00.000Z");
/** A change that's kept, as something in the file: one that leaves nothing to keep is asked for by itself. */
const change = (...args: Parameters<typeof changeFieldMemory>) => {
  const result = changeFieldMemory(...args);
  if ("problem" in result) throw new Error(result.problem);
  if (!result.stored) throw new Error("Nothing is left to keep for this field.");
  return result.stored;
};
const DUTCH = "Titles are in Dutch.";
const KEEP = "The person who uses this added the rules below. Follow every one of them, every time, also where it differs from what is said above:";
/** What's said to the model: the task, and the rules after it when there are any. */
const said = (task: string, rules: readonly string[]) => (rules.length === 0 ? task : `${task}\n\n${KEEP}\n${rules.map((rule) => `- ${rule}`).join("\n")}`);
/** A rule sluis comes with, as the page and the agent read it. */
const sluisRule = (text: string) => ({ id: memoryEntryId(text), text, by: "sluis" as const, at: null });

describe("the fields", () => {
  it("gives every field of a work item, and the New item dialog's two, an agent's kind and a task to start with, within the size a task may have", () => {
    expect(Object.keys(FIELD_AGENTS)).toEqual([...AGENT_NAMES]);
    for (const field of AGENT_NAMES) {
      expect([field, FIELD_AGENTS[field].task.length > 0 && FIELD_AGENTS[field].task.length <= FIELD_MEMORY_LIMITS.task]).toEqual([field, true]);
      expect([field, fieldMemoryChangeSchema.safeParse({ task: FIELD_AGENTS[field].task }).success]).toEqual([field, true]);
    }
  });

  it("comes with a memory for the two fields that had a button before, and for no other", () => {
    expect(FIELD_NAMES.filter((field) => FIELD_AGENTS[field].fromStart)).toEqual(["title", "description"]);
    expect(FIELD_NAMES.filter((field) => FIELD_AGENTS[field].kind === "write")).toEqual(["title", "description"]);
    expect(FIELD_AGENTS.title.task).toHaveLength(406);
    expect(FIELD_AGENTS.description.task).toHaveLength(1_320);
  });

  it("are a work item's fields, then the New item dialog's own, each by a name of its own", () => {
    expect(AGENT_NAMES).toEqual([...FIELD_NAMES, "newTitle", "newDescription", "newParent"]);
    expect(NEW_ITEM_AGENTS).toEqual(["newTitle", "newDescription", "newParent"]);
    for (const name of AGENT_NAMES) expect([name, agentNameSchema.safeParse(name).success]).toEqual([name, true]);
    expect(agentNameSchema.safeParse("comment").success).toBe(false);
    expect(agentNameSchema.safeParse("knowledge").success).toBe(false);
  });

  it("has a work item's field fill itself, at the item, following no other memory as sluis comes", () => {
    for (const field of FIELD_NAMES) {
      expect([field, FIELD_AGENTS[field].writes, FIELD_AGENTS[field].place, FIELD_AGENTS[field].follows]).toEqual([field, field, "item", []]);
      expect([field, isItemField(field)]).toEqual([field, true]);
    }
  });

  it("gives the New item dialog a title agent and a description agent of its own, which follow the item's Title and Description as sluis comes", () => {
    expect(FIELD_AGENTS.newTitle).toEqual({ label: "New item title", kind: "write", task: FIELD_AGENTS.title.task, fromStart: true, writes: "title", place: "newItem", follows: ["title"], rules: expect.any(Array) });
    expect(FIELD_AGENTS.newDescription).toMatchObject({ label: "New item description", kind: "write", fromStart: true, writes: "description", place: "newItem", follows: ["description"] });
    expect(isItemField("newTitle")).toBe(false);
    expect(isItemField("newDescription")).toBe(false);
    // A first description from the title and the notes, not the item's description improved.
    const task = FIELD_AGENTS.newDescription.task;
    expect(task).not.toBe(FIELD_AGENTS.description.task);
    expect(task.startsWith("You write the description of a new work item in Jira, Azure DevOps or GitHub.")).toBe(true);
    expect(task).toContain('after "Title:"');
    expect(task).toContain('after "Notes:"');
    expect(task).toContain("Don't make up facts");
  });

  it("gives the New item dialog a parent agent of its own, which has no memory until I give it one, and follows the item's Parent as sluis comes", () => {
    expect(FIELD_AGENTS.newParent).toEqual({ label: "New item parent", kind: "choose", task: expect.any(String), fromStart: false, writes: "parentId", place: "newItem", follows: ["parentId"], rules: [] });
    expect(isItemField("newParent")).toBe(false);
    expect(fieldMemoryOf("newParent", null)).toBeNull();
    expect(fieldAgentOf("newParent", null)).toMatchObject({ field: "newParent", writes: "parentId", place: "newItem", memory: null });
  });

  it("has an agent for each place a field's button is: every field at the item, and the title, the description and the parent in the New item dialog (PLAN.md M35)", () => {
    for (const field of FIELD_NAMES) expect([field, agentAt(field, "item")]).toEqual([field, field]);
    expect(FIELD_NAMES.map((field) => agentAt(field, "newItem")).filter(Boolean)).toEqual(["newTitle", "newDescription", "newParent"]);
    expect(agentAt("priority", "newItem")).toBeUndefined();
    expect(placesOf("title")).toEqual(["item", "newItem"]);
    expect(placesOf("parentId")).toEqual(["item", "newItem"]);
    expect(placesOf("priority")).toEqual(["item"]);
  });

  it("has a press at a place use that place's own agent when it has a memory, on or off, and the item's when it has none", () => {
    expect(agentServing("parentId", "newItem", () => false)).toBe("parentId");
    expect(agentServing("parentId", "newItem", (name) => name === "newParent")).toBe("newParent");
    expect(agentServing("title", "newItem", (name) => name === "newTitle")).toBe("newTitle");
    // At the item it's the field's own, whatever the others have; a field the dialog doesn't show has only that one.
    expect(agentServing("parentId", "item", () => true)).toBe("parentId");
    expect(agentServing("priority", "newItem", () => true)).toBe("priority");
  });

  it("comes with a few rules for the four it comes with a memory for, and none for the others, each of which a memory takes", () => {
    expect(AGENT_NAMES.filter((name) => FIELD_AGENTS[name].rules.length > 0)).toEqual(["title", "description", "newTitle", "newDescription"]);
    for (const name of AGENT_NAMES) {
      const { rules } = FIELD_AGENTS[name];
      // Each a sentence a memory keeps: not too long, none twice, nothing like a token, all of them within what fits.
      expect([name, rules.every((rule) => rule.trim() === rule && rule.length > 0 && rule.length <= FIELD_MEMORY_LIMITS.entry && !readsLikeToken(rule))]).toEqual([name, true]);
      expect([name, new Set(rules.map((rule) => rule.toLowerCase())).size]).toEqual([name, rules.length]);
      expect([name, rules.join("").length <= FIELD_MEMORY_LIMITS.entries]).toEqual([name, true]);
      expect([name, fieldMemoryChangeSchema.safeParse({ entries: rules.map((text) => ({ text })) }).success]).toEqual([name, true]);
    }
    // The New item dialog's are their own, not the ones it follows again.
    expect(FIELD_AGENTS.newTitle.rules.some((rule) => FIELD_AGENTS.title.rules.includes(rule))).toBe(false);
    expect(FIELD_AGENTS.newDescription.rules.some((rule) => FIELD_AGENTS.description.rules.includes(rule))).toBe(false);
  });

  it("gives those rules as sentences of sluis's, without a time", () => {
    expect(startingEntries("title")).toEqual(FIELD_AGENTS.title.rules.map((text) => ({ text, by: "sluis", at: null })));
    expect(startingEntries("priority")).toEqual([]);
    // Null in what's kept is sluis's rules; a list, even an empty one, is mine.
    expect(keptEntries({ field: "description", entries: null })).toEqual(startingEntries("description"));
    expect(keptEntries({ field: "description", entries: [] })).toEqual([]);
    const mine = [{ text: DUTCH, by: "me" as const, at: null }];
    expect(keptEntries({ field: "title", entries: mine })).toBe(mine);
    // A list that says sluis's rules, in their order, is kept as theirs, whoever wrote it.
    expect(ownEntries("title", FIELD_AGENTS.title.rules.map((text) => ({ text, by: "me", at: NOW.toISOString() })))).toBeNull();
    expect(ownEntries("title", [...startingEntries("title")].reverse())).toEqual([...startingEntries("title")].reverse());
    expect(ownEntries("title", startingEntries("title").slice(1))).toEqual(startingEntries("title").slice(1));
    expect(ownEntries("title", [])).toEqual([]);
    expect(ownEntries("priority", [])).toBeNull();
  });
});

describe("a field's memory", () => {
  it("is as sluis came with it while nothing is stored: on, its task, the rules it comes with", () => {
    expect(fieldMemoryOf("title", null)).toEqual({ task: FIELD_AGENTS.title.task, ownTask: false, on: true, mayAsk: false, follows: [], entries: FIELD_AGENTS.title.rules.map(sluisRule), asCame: true });
    expect(fieldMemoryOf("description", null)?.entries).toEqual(FIELD_AGENTS.description.rules.map(sluisRule));
    expect(fieldMemoryOf("priority", null)).toBeNull();
  });

  it("keeps the rules sluis comes with while what's kept has no list of its own, and none for an empty one", () => {
    const kept = (entries: StoredFieldMemory["entries"]): StoredFieldMemory => ({ field: "title", task: null, on: false, mayAsk: false, follows: null, entries });
    expect(fieldMemoryOf("title", kept(null))).toMatchObject({ on: false, entries: FIELD_AGENTS.title.rules.map(sluisRule), asCame: false });
    expect(fieldMemoryOf("title", kept([]))).toMatchObject({ on: false, entries: [], asCame: false });
    expect(fieldMemoryOf("title", kept([{ text: DUTCH, by: "me", at: null }]))?.entries).toEqual([{ id: memoryEntryId(DUTCH), text: DUTCH, by: "me", at: null }]);
    // A field I defined keeps nothing in mind until I give it something.
    expect(fieldMemoryOf("priority", { field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null })?.entries).toEqual([]);
  });

  it("lists every field, then the New item dialog's two, with a memory only where there is one", () => {
    const stored = change("priority", null, { task: "Say how urgent." }, "me", NOW);
    const fields = fieldAgentsOf([stored]);
    expect(fields.map((one) => one.field)).toEqual([...AGENT_NAMES]);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description", "priority", "newTitle", "newDescription"]);
    expect(fields.find((one) => one.field === "priority")).toMatchObject({ label: "Priority", kind: "choose", fromStart: false, memory: { task: "Say how urgent.", ownTask: true, on: true } });
  });

  it("gives the New item dialog's agents what they write, where, and the memories they follow", () => {
    expect(fieldAgentOf("newTitle", null)).toEqual({
      field: "newTitle",
      label: "New item title",
      kind: "write",
      writes: "title",
      place: "newItem",
      proposedTask: FIELD_AGENTS.title.task,
      fromStart: true,
      memory: { task: FIELD_AGENTS.title.task, ownTask: false, on: true, mayAsk: false, follows: ["title"], entries: FIELD_AGENTS.newTitle.rules.map(sluisRule), asCame: true },
    });
    expect(fieldAgentOf("priority", null)).toMatchObject({ writes: "priority", place: "item", memory: null });
    // Null in what's kept: as sluis comes. A list, even an empty one, is mine.
    const kept = (follows: StoredFieldMemory["follows"]): StoredFieldMemory => ({ field: "newDescription", task: null, on: false, mayAsk: false, follows, entries: [] });
    expect(fieldMemoryOf("newDescription", kept(null))?.follows).toEqual(["description"]);
    expect(fieldMemoryOf("newDescription", kept([]))?.follows).toEqual([]);
    expect(fieldMemoryOf("newDescription", kept(["title", "description"]))?.follows).toEqual(["title", "description"]);
  });
});

describe("what's said to the model", () => {
  it("is the task alone, to the byte, while nothing is kept in mind", () => {
    for (const field of ["title", "description"] as const) {
      const none = change(field, null, { entries: [] }, "me", NOW);
      expect(none.entries).toEqual([]);
      expect(fieldMemoryPrompt(fieldMemoryOf(field, none)!)).toBe(FIELD_AGENTS[field].task);
    }
  });

  it("is the task and the rules sluis comes with, as sluis comes", () => {
    for (const field of ["title", "description", "newTitle", "newDescription"] as const) {
      expect([field, fieldMemoryPrompt(fieldMemoryOf(field, null)!)]).toEqual([field, said(FIELD_AGENTS[field].task, FIELD_AGENTS[field].rules)]);
    }
  });

  it("says what it keeps in mind after the task, each on a line", () => {
    const stored = change("title", null, { entries: [{ text: DUTCH }, { text: "A bug's title starts with its component." }] }, "me", NOW);
    const prompt = fieldMemoryPrompt(fieldMemoryOf("title", stored)!);
    expect(prompt.startsWith(`${FIELD_AGENTS.title.task}\n\n`)).toBe(true);
    expect(prompt.slice(FIELD_AGENTS.title.task.length)).toBe("\n\nThe person who uses this added the rules below. Follow every one of them, every time, also where it differs from what is said above:\n- Titles are in Dutch.\n- A bug's title starts with its component.");
  });

  it("is as before when it follows no rules: the same with no followed memory, or one that keeps nothing in mind", () => {
    const stored = change("title", null, { entries: [{ text: DUTCH }] }, "me", NOW);
    const memory = fieldMemoryOf("title", stored)!;
    expect(fieldMemoryPrompt(memory, [])).toBe(fieldMemoryPrompt(memory));
    expect(fieldMemoryPrompt(memory, [{ entries: [] }])).toBe(fieldMemoryPrompt(memory));
    expect(fieldMemoryPrompt(fieldMemoryOf("newTitle", null)!, [])).toBe(said(FIELD_AGENTS.title.task, FIELD_AGENTS.newTitle.rules));
  });

  it("says the rules it follows before its own, each once, after the task", () => {
    const own = fieldMemoryOf("newTitle", change("newTitle", null, { entries: [{ text: "Start with a verb." }, { text: "titles are in dutch." }] }, "me", NOW))!;
    const followed = [{ entries: shownEntries([{ text: DUTCH, by: "me", at: null }]) }];
    expect(fieldMemoryPrompt(own, followed)).toBe(
      `${FIELD_AGENTS.title.task}\n\nThe person who uses this added the rules below. Follow every one of them, every time, also where it differs from what is said above:\n- Titles are in Dutch.\n- Start with a verb.`,
    );
    // Only followed rules, none of its own: they're said all the same.
    const none = fieldMemoryOf("newTitle", change("newTitle", null, { entries: [] }, "me", NOW))!;
    expect(fieldMemoryPrompt(none, followed)).toBe(said(FIELD_AGENTS.title.task, [DUTCH]));
    // As sluis comes: the followed ones, then the rules it comes with.
    expect(fieldMemoryPrompt(fieldMemoryOf("newTitle", null)!, followed)).toBe(said(FIELD_AGENTS.title.task, [DUTCH, ...FIELD_AGENTS.newTitle.rules]));
  });

  it("says, as sluis comes, the item's rules before the New item dialog's own", () => {
    const all = fieldAgentsOf([]);
    for (const [name, item] of [["newTitle", "title"], ["newDescription", "description"]] as const) {
      const agent = all.find((one) => one.field === name)!;
      expect([name, fieldMemoryPrompt(agent.memory!, followedRules(agent, all))]).toEqual([name, said(FIELD_AGENTS[name].task, [...FIELD_AGENTS[item].rules, ...FIELD_AGENTS[name].rules])]);
    }
  });
});

describe("the rules a memory follows", () => {
  const stored = (field: StoredFieldMemory["field"], over: Partial<StoredFieldMemory> = {}): StoredFieldMemory => ({ field, task: null, on: true, mayAsk: false, follows: null, entries: [], ...over });
  const mine = (...texts: string[]) => texts.map((text) => ({ text, by: "me" as const, at: null }));
  const agentIn = (all: ReturnType<typeof fieldAgentsOf>, name: StoredFieldMemory["field"]) => all.find((one) => one.field === name)!;

  it("are each followed memory's own sentences, in the order it names them, whether that agent is on or not", () => {
    const all = fieldAgentsOf([
      stored("title", { on: false, entries: mine(DUTCH) }),
      stored("description", { entries: mine("No headings.") }),
      stored("newTitle", { follows: ["description", "title"] }),
    ]);
    expect(followedRules(agentIn(all, "newTitle"), all)).toEqual([
      { field: "description", label: "Description", entries: shownEntries(mine("No headings.")) },
      { field: "title", label: "Title", entries: shownEntries(mine(DUTCH)) },
    ]);
    // As sluis comes: the New item dialog's title follows the item's Title.
    expect(followedRules(agentIn(fieldAgentsOf([stored("title", { entries: mine(DUTCH) })]), "newTitle"), fieldAgentsOf([stored("title", { entries: mine(DUTCH) })]))).toEqual([
      { field: "title", label: "Title", entries: shownEntries(mine(DUTCH)) },
    ]);
  });

  it("go one level deep: not what a followed memory follows in turn, so two can follow each other", () => {
    const all = fieldAgentsOf([
      stored("title", { follows: ["description"], entries: mine(DUTCH) }),
      stored("description", { follows: ["title"], entries: mine("No headings.") }),
      stored("newTitle", { follows: ["title"] }),
    ]);
    expect(followedRules(agentIn(all, "newTitle"), all)).toEqual([{ field: "title", label: "Title", entries: shownEntries(mine(DUTCH)) }]);
    expect(followedRules(agentIn(all, "title"), all)).toEqual([{ field: "description", label: "Description", entries: shownEntries(mine("No headings.")) }]);
    expect(followedRules(agentIn(all, "description"), all)).toEqual([{ field: "title", label: "Title", entries: shownEntries(mine(DUTCH)) }]);
  });

  it("skip a memory there isn't, one that keeps nothing in mind, and are none for an agent without a memory", () => {
    const all = fieldAgentsOf([stored("newTitle", { follows: ["priority", "description", "title"] }), stored("title", { entries: mine(DUTCH) }), stored("description", { entries: [] })]);
    expect(followedRules(agentIn(all, "newTitle"), all)).toEqual([{ field: "title", label: "Title", entries: shownEntries(mine(DUTCH)) }]);
    // One as sluis comes gives the rules it comes with.
    const asCame = fieldAgentsOf([stored("newTitle", { follows: ["description"] })]);
    expect(followedRules(agentIn(asCame, "newTitle"), asCame)).toEqual([{ field: "description", label: "Description", entries: FIELD_AGENTS.description.rules.map(sluisRule) }]);
    expect(followedRules(agentIn(all, "priority"), all)).toEqual([]);
    expect(followedRules({ memory: null }, all)).toEqual([]);
    // Following none, it gets none.
    expect(followedRules(agentIn(fieldAgentsOf([stored("newTitle", { follows: [] }), stored("title", { entries: mine(DUTCH) })]), "newTitle"), all)).toEqual([]);
  });

  it("come first in what it keeps in mind, then its own, each sentence once whatever its capitals", () => {
    const own = { entries: shownEntries(mine("Start with a verb.", "Titles are in Dutch.")) };
    const followed = [{ entries: shownEntries(mine("titles are in dutch.", "No ids.")) }, { entries: shownEntries(mine("NO IDS.", "Short.")) }];
    expect(rulesKept(own, followed).map((entry) => entry.text)).toEqual(["titles are in dutch.", "No ids.", "Short.", "Start with a verb."]);
    expect(rulesKept(own).map((entry) => entry.text)).toEqual(["Start with a verb.", "Titles are in Dutch."]);
    expect(rulesKept(own, [])).toEqual(own.entries);
    expect(rulesKept({ entries: [] }, followed.slice(0, 1))).toEqual(followed[0]!.entries);
  });

  it("are in the memory a press works from, with the rest of it as it is", () => {
    const memory = fieldMemoryOf("newTitle", stored("newTitle", { mayAsk: true, entries: mine("Start with a verb.") }))!;
    const followed = [{ field: "title" as const, label: "Title", entries: shownEntries(mine(DUTCH)) }];
    expect(pressedMemory({ memory, followed })).toEqual({ ...memory, entries: [...followed[0]!.entries, ...memory.entries] });
    expect(pressedMemory({ memory, followed: [] })).toEqual(memory);
    expect(pressedMemory({ memory: null, followed })).toBeNull();
  });
});

describe("a sentence's id", () => {
  it("comes from its words alone: the same for the same sentence, another for another, and short enough to send back", () => {
    expect(memoryEntryId(DUTCH)).toBe(memoryEntryId(DUTCH));
    expect(memoryEntryId(DUTCH)).toMatch(/^m[0-9a-z]+$/);
    expect(memoryEntryId(DUTCH).length).toBeLessThanOrEqual(64);
    const texts = [DUTCH, "titles are in Dutch.", "Titles are in Dutch", "Titles are in English.", "", "a", "b", "ab", "ba"];
    expect(new Set(texts.map(memoryEntryId)).size).toBe(texts.length);
  });

  it("is given to each kept sentence where the page and the agent read them", () => {
    expect(shownEntries([{ text: DUTCH, by: "me", at: null }])).toEqual([{ id: memoryEntryId(DUTCH), text: DUTCH, by: "me", at: null }]);
    const stored = change("title", null, { entries: [{ text: DUTCH }] }, "agent", NOW);
    expect(fieldMemoryOf("title", stored)).toMatchObject({ asCame: false, entries: [{ id: memoryEntryId(DUTCH), text: DUTCH, by: "agent", at: NOW.toISOString() }] });
  });
});

describe("changing a memory", () => {
  it("defines one for a field that had none, from its task", () => {
    expect(change("priority", null, { task: "Say how urgent." }, "me", NOW)).toEqual({ field: "priority", task: "Say how urgent.", on: true, mayAsk: false, follows: null, entries: null });
    // It comes with no rules, so an empty list is as it comes.
    expect(change("priority", null, { task: "Say how urgent.", entries: [] }, "me", NOW).entries).toBeNull();
    expect(changeFieldMemory("priority", null, { on: false }, "me", NOW)).toEqual({ problem: "Priority has no agent yet. Give it a task first: say what its agent should do." });
  });

  it("keeps the task sluis comes with as that, so a later version's reaches it", () => {
    const off = change("title", null, { on: false }, "me", NOW);
    expect(off).toMatchObject({ task: null, on: false });
    expect(fieldMemoryOf("title", off)).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, on: false, asCame: false });
    // Saving the task as it is changes nothing about that.
    expect(change("title", off, { task: FIELD_AGENTS.title.task }, "me", LATER).task).toBeNull();
  });

  it("keeps nothing for a field that's as sluis came with it again: the file needs no line for it", () => {
    const off = change("title", null, { on: false }, "me", NOW);
    expect(asSluisCameWithIt(off)).toBe(false);
    expect(changeFieldMemory("title", off, { on: true }, "me", LATER)).toEqual({ stored: null });
    expect(changeFieldMemory("title", null, { task: FIELD_AGENTS.title.task }, "me", NOW)).toEqual({ stored: null });
    const rules = FIELD_AGENTS.description.rules.map((text) => ({ text }));
    expect(changeFieldMemory("description", change("description", null, { entries: [{ text: "In Dutch." }] }, "me", NOW), { entries: rules }, "me", LATER)).toEqual({ stored: null });
    // A field I defined keeps its memory, however little it says.
    expect(asSluisCameWithIt(change("priority", null, { task: "Say how urgent." }, "me", NOW))).toBe(false);
    expect(asSluisCameWithIt({ field: "title", task: null, on: true, mayAsk: true, follows: null, entries: null })).toBe(false);
    // Keeping nothing in mind is mine, not how it comes.
    expect(asSluisCameWithIt({ field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [] })).toBe(false);
    expect(asSluisCameWithIt({ field: "title", task: null, on: true, mayAsk: false, follows: null, entries: null })).toBe(true);
  });

  it("starts from the rules sluis comes with: adds to them, removes one or all, and goes back to them", () => {
    const [first, second] = FIELD_AGENTS.title.rules as [string, string];
    const kept = (text: string) => ({ id: memoryEntryId(text), text });
    const sluis = (text: string) => ({ text, by: "sluis" as const, at: null });

    const added = change("title", null, { entries: [kept(first), kept(second), { text: DUTCH }] }, "me", NOW);
    expect(added.entries).toEqual([sluis(first), sluis(second), { text: DUTCH, by: "me", at: NOW.toISOString() }]);
    expect(fieldMemoryOf("title", added)?.entries.map((entry) => entry.by)).toEqual(["sluis", "sluis", "me"]);

    const removed = change("title", null, { entries: [kept(second)] }, "agent", NOW);
    expect(removed.entries).toEqual([sluis(second)]);
    // One of sluis's that I reword is mine from then on.
    expect(change("title", null, { entries: [{ id: memoryEntryId(first), text: "Say what it is about in a few words." }, kept(second)] }, "me", NOW).entries).toEqual([
      { text: "Say what it is about in a few words.", by: "me", at: NOW.toISOString() },
      sluis(second),
    ]);

    const none = change("title", added, { entries: [] }, "me", LATER);
    expect(none.entries).toEqual([]);
    expect(fieldMemoryOf("title", none)).toMatchObject({ entries: [], asCame: false });
    expect(fieldMemoryPrompt(fieldMemoryOf("title", none)!)).toBe(FIELD_AGENTS.title.task);

    // Back to sluis's rules, in their order: as sluis comes, so a later version's reach it. Sent without ids too.
    expect(changeFieldMemory("title", none, { entries: [{ text: first }, { text: second }] }, "me", LATER)).toEqual({ stored: null });
    expect(changeFieldMemory("title", added, { entries: [kept(first), kept(second)] }, "me", LATER)).toEqual({ stored: null });
    // With something else of mine, only the list goes back.
    expect(change("title", { ...none, on: false }, { entries: [{ text: first }, { text: second }] }, "me", LATER)).toEqual({ field: "title", task: null, on: false, mayAsk: false, follows: null, entries: null });
    // In another order, they're a list of mine, still sluis's sentences; typed again into an emptied list, they're mine.
    expect(change("title", null, { entries: [{ text: second }, { text: first }] }, "me", LATER).entries).toEqual([sluis(second), sluis(first)]);
    expect(change("title", none, { entries: [{ text: second }, { text: first }] }, "me", LATER).entries).toEqual([
      { text: second, by: "me", at: LATER.toISOString() },
      { text: first, by: "me", at: LATER.toISOString() },
    ]);
    // A change that doesn't name the list keeps sluis's.
    expect(change("title", null, { on: false }, "me", NOW).entries).toBeNull();
  });

  it("keeps a task of my own, and goes back to the one sluis comes with", () => {
    const own = change("title", null, { task: "Write a title in Dutch." }, "me", NOW);
    expect(fieldMemoryOf("title", own)).toMatchObject({ task: "Write a title in Dutch.", ownTask: true });
    const back = change("title", { ...own, on: false }, { task: null }, "me", LATER);
    expect(fieldMemoryOf("title", back)).toMatchObject({ task: FIELD_AGENTS.title.task, ownTask: false, on: false });
    expect(changeFieldMemory("priority", change("priority", null, { task: "Say how urgent." }, "me", NOW), { task: null }, "me", LATER)).toEqual({
      problem: "Priority has no task that sluis came with to go back to. Give it a task, or remove its memory.",
    });
  });

  it("keeps who wrote a sentence and when while its words stay, and says who changed one", () => {
    const first = change("title", null, { entries: [{ text: DUTCH }] }, "me", NOW);
    expect(first.entries).toEqual([{ text: DUTCH, by: "me", at: NOW.toISOString() }]);

    const second = change("title", first, { entries: [{ id: memoryEntryId(DUTCH), text: DUTCH }, { text: "No abbreviations." }] }, "agent", LATER);
    expect(second.entries).toEqual([
      { text: DUTCH, by: "me", at: NOW.toISOString() },
      { text: "No abbreviations.", by: "agent", at: LATER.toISOString() },
    ]);
    // Sent back without its id, the same words are the same sentence.
    expect(change("title", second, { entries: [{ text: "No abbreviations." }, { text: DUTCH }] }, "me", LATER).entries).toEqual([second.entries![1], second.entries![0]]);

    const third = change("title", second, { entries: [{ id: memoryEntryId(DUTCH), text: "Titles are in English." }] }, "agent", LATER);
    expect(third.entries).toEqual([{ text: "Titles are in English.", by: "agent", at: LATER.toISOString() }]);
  });

  it("keeps a sentence I typed into the file by hand, which has no time", () => {
    const byHand = { field: "title" as const, task: null, on: true, mayAsk: false, follows: null, entries: [{ text: DUTCH, by: "me" as const, at: null }] };
    expect(change("title", byHand, { entries: [{ id: memoryEntryId(DUTCH), text: DUTCH }, { text: "No ids." }] }, "agent", LATER).entries).toEqual([
      { text: DUTCH, by: "me", at: null },
      { text: "No ids.", by: "agent", at: LATER.toISOString() },
    ]);
  });

  it("keeps the memories it follows as sluis comes as that, an empty list as following none, and goes back to sluis's", () => {
    // As sluis comes: nothing to keep.
    expect(changeFieldMemory("newTitle", null, { follows: ["title"] }, "me", NOW)).toEqual({ stored: null });
    expect(changeFieldMemory("title", null, { follows: [] }, "me", NOW)).toEqual({ stored: null });
    const none = change("newDescription", null, { follows: [] }, "me", NOW);
    expect(none).toEqual({ field: "newDescription", task: null, on: true, mayAsk: false, follows: [], entries: null });
    expect(fieldMemoryOf("newDescription", none)).toMatchObject({ follows: [], asCame: false });
    const two = change("newDescription", none, { follows: ["title", "description"] }, "me", LATER);
    expect(two.follows).toEqual(["title", "description"]);
    // One more than sluis has it follow is a list of mine, in the order I gave.
    expect(change("newDescription", null, { follows: ["description", "title"] }, "me", NOW).follows).toEqual(["description", "title"]);
    // Null, or the list sluis comes with, is back to sluis's.
    expect(changeFieldMemory("newDescription", two, { follows: null }, "me", LATER)).toEqual({ stored: null });
    expect(changeFieldMemory("newDescription", two, { follows: ["description"] }, "me", LATER)).toEqual({ stored: null });
    const off = change("newDescription", two, { on: false }, "me", LATER);
    expect(off.follows).toEqual(["title", "description"]);
    expect(change("newDescription", off, { follows: null }, "me", LATER)).toEqual({ ...off, follows: null });
    // A field I define follows others too.
    expect(change("priority", null, { task: "Say how urgent.", follows: ["title"] }, "me", NOW).follows).toEqual(["title"]);
  });

  it("refuses a memory that follows itself, or one twice, and changes nothing", () => {
    expect(changeFieldMemory("newTitle", null, { follows: ["title", "newTitle"] }, "me", NOW)).toEqual({ problem: "New item title's agent can't follow itself: name another field's memory." });
    expect(changeFieldMemory("title", null, { follows: ["description", "newTitle", "description"] }, "me", NOW)).toEqual({ problem: "Title's agent follows description twice. Once is enough." });
    const kept = change("newDescription", null, { follows: [] }, "me", NOW);
    expect(changeFieldMemory("newDescription", kept, { follows: ["newDescription"], on: false }, "me", LATER)).toEqual({ problem: "New item description's agent can't follow itself: name another field's memory." });
  });

  it("leaves what a change doesn't name as it was", () => {
    const first = change("title", null, { entries: [{ text: DUTCH }], on: false, mayAsk: true }, "me", NOW);
    const second = change("title", first, { on: true }, "me", LATER);
    expect(second).toMatchObject({ on: true, mayAsk: true, entries: first.entries });
    const follows = change("title", first, { follows: ["newTitle"] }, "me", LATER);
    expect(change("title", follows, { entries: [] }, "me", LATER).follows).toEqual(["newTitle"]);
  });

  it("refuses what doesn't fit, whole, and drops nothing to make room", () => {
    const long = (letter: string) => `${letter.repeat(250)}.`;
    const full = change("title", null, { entries: [{ text: long("a") }, { text: long("b") }, { text: long("c") }] }, "me", NOW);
    const more = changeFieldMemory("title", full, { entries: [...full.entries!.map(({ text }) => ({ id: memoryEntryId(text), text })), { text: long("d") }] }, "me", LATER);
    expect(more).toEqual({ problem: "What Title's agent keeps in mind would be 1,004 characters, and 1,000 fit. Shorten or remove something first; nothing was changed." });
  });

  it("refuses the same thing twice, and a sentence that's gone meanwhile", () => {
    expect(changeFieldMemory("title", null, { entries: [{ text: "In Dutch." }, { text: "in dutch." }] }, "me", NOW)).toEqual({ problem: '"in dutch." is there twice. Once is enough: it\'s said every time.' });
    expect(changeFieldMemory("title", null, { entries: [{ id: "gone", text: "In Dutch." }] }, "me", NOW)).toEqual({
      problem: "Title's memory has nothing with the id gone any more. Read the memory again, then change it.",
    });
  });

  it("has the switch to ask first only for a field its agent writes", () => {
    expect(change("description", null, { mayAsk: true }, "me", NOW).mayAsk).toBe(true);
    expect(changeFieldMemory("priority", null, { task: "Say how urgent.", mayAsk: true }, "me", NOW)).toEqual({
      problem: "Priority's agent can always ask when it has nothing to go on. Only the fields it writes, the title and the description, have this switch.",
    });
  });

  it("holds no token: a task or a sentence that reads like one is refused, with where it belongs", () => {
    // Made up for this test: nothing here opens anything.
    const made = ["ghp_" + "a1B2".repeat(9), "Bearer " + "abc123".repeat(4), "x9".repeat(20)];
    for (const text of made) {
      expect([text, readsLikeToken(`Use ${text} for Jira.`)]).toEqual([text, true]);
      expect(changeFieldMemory("title", null, { entries: [{ text: `Use ${text} for Jira.` }] }, "me", NOW)).toEqual({ problem: expect.stringContaining("belong in Settings, under Secrets") });
      expect(changeFieldMemory("priority", null, { task: `Say how urgent. ${text}` }, "me", NOW)).toEqual({ problem: expect.stringContaining("reads like a token") });
    }
    for (const fine of [DUTCH, "A bug's title starts with its component, like Checkout or Payments.", "Never name internationalization2026 twice.", FIELD_AGENTS.description.task]) {
      expect([fine.slice(0, 30), readsLikeToken(fine)]).toEqual([fine.slice(0, 30), false]);
    }
  });
});

describe("PATCH /api/memories/:field's body", () => {
  it("trims, and says in words what's too long or empty", () => {
    expect(fieldMemoryChangeSchema.parse({ task: "  Say how urgent.  ", entries: [{ text: " In Dutch. " }] })).toEqual({ task: "Say how urgent.", entries: [{ text: "In Dutch." }] });
    const problem = (body: unknown) => fieldMemoryChangeSchema.safeParse(body).error?.issues[0]?.message;
    expect(problem({})).toBe("Send what should change: the task, on, mayAsk, follows or entries.");
    expect(problem({ task: " " })).toBe("A task can't be empty: say what its agent should do.");
    expect(problem({ task: "a".repeat(2_001) })).toBe("A task is at most 2,000 characters.");
    expect(problem({ entries: [{ text: "a".repeat(301) }] })).toBe("One thing to keep in mind is at most 300 characters.");
    expect(problem({ entries: [{ text: "" }] })).toBe("Something to keep in mind can't be empty.");
    expect(problem({ remove: true })).toBeDefined();
  });

  it("takes follows as a list of memories' names, or null for as sluis comes", () => {
    expect(fieldMemoryChangeSchema.parse({ follows: ["title", "newDescription"] })).toEqual({ follows: ["title", "newDescription"] });
    expect(fieldMemoryChangeSchema.parse({ follows: [] })).toEqual({ follows: [] });
    expect(fieldMemoryChangeSchema.parse({ follows: null })).toEqual({ follows: null });
    for (const follows of [["comment"], ["knowledge"], "title", [3]]) expect([follows, fieldMemoryChangeSchema.safeParse({ follows }).success]).toEqual([follows, false]);
  });
});

describe("the model calls a press gets", () => {
  it("are three, and five while a tool of an MCP server is on; a number I chose holds", () => {
    expect([fieldAgentCalls("auto", false), fieldAgentCalls("auto", true)]).toEqual([3, 5]);
    expect([fieldAgentCalls(3, true), fieldAgentCalls(8, false), fieldAgentCalls(2, true)]).toEqual([3, 8, 2]);
  });
});
