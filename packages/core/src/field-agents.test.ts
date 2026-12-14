/**
 * A field's agent and its memory (field-agents.ts): the fields, what a memory is while nothing
 * is kept for it, what's said to the model, the rules for a change, and a sentence's id from
 * its words.
 */
import { describe, expect, it } from "vitest";
import { FIELD_NAMES } from "./drafts/field-edit";
import {
  asSluisCameWithIt,
  changeFieldMemory,
  FIELD_AGENTS,
  FIELD_MEMORY_LIMITS,
  fieldAgentsOf,
  fieldMemoryChangeSchema,
  fieldMemoryOf,
  fieldMemoryPrompt,
  memoryEntryId,
  readsLikeToken,
  shownEntries,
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

describe("the fields", () => {
  it("gives every field of a work item an agent's kind and a task to start with, within the size a task may have", () => {
    expect(Object.keys(FIELD_AGENTS)).toEqual([...FIELD_NAMES]);
    for (const field of FIELD_NAMES) {
      expect([field, FIELD_AGENTS[field].task.length > 0 && FIELD_AGENTS[field].task.length <= FIELD_MEMORY_LIMITS.task]).toEqual([field, true]);
      expect([field, fieldMemoryChangeSchema.safeParse({ task: FIELD_AGENTS[field].task }).success]).toEqual([field, true]);
    }
  });

  it("comes with a memory for the two fields that had a button before, and for no other", () => {
    expect(FIELD_NAMES.filter((field) => FIELD_AGENTS[field].fromStart)).toEqual(["title", "description"]);
    expect(FIELD_NAMES.filter((field) => FIELD_AGENTS[field].kind === "write")).toEqual(["title", "description"]);
    expect(FIELD_AGENTS.title.task).toHaveLength(398);
    expect(FIELD_AGENTS.description.task).toHaveLength(1_312);
  });
});

describe("a field's memory", () => {
  it("is as sluis came with it while nothing is stored: on, its task, nothing kept in mind", () => {
    expect(fieldMemoryOf("title", null)).toEqual({ task: FIELD_AGENTS.title.task, ownTask: false, on: true, mayAsk: false, entries: [], asCame: true });
    expect(fieldMemoryOf("priority", null)).toBeNull();
  });

  it("lists every field, with a memory only where there is one", () => {
    const stored = change("priority", null, { task: "Say how urgent." }, "me", NOW);
    const fields = fieldAgentsOf([stored]);
    expect(fields.map((one) => one.field)).toEqual([...FIELD_NAMES]);
    expect(fields.filter((one) => one.memory).map((one) => one.field)).toEqual(["title", "description", "priority"]);
    expect(fields.find((one) => one.field === "priority")).toMatchObject({ label: "Priority", kind: "choose", fromStart: false, memory: { task: "Say how urgent.", ownTask: true, on: true } });
  });
});

describe("what's said to the model", () => {
  it("is the task alone, to the byte, while nothing is kept in mind", () => {
    expect(fieldMemoryPrompt(fieldMemoryOf("title", null)!)).toBe(FIELD_AGENTS.title.task);
    expect(fieldMemoryPrompt(fieldMemoryOf("description", null)!)).toBe(FIELD_AGENTS.description.task);
  });

  it("says what it keeps in mind after the task, each on a line", () => {
    const stored = change("title", null, { entries: [{ text: DUTCH }, { text: "A bug's title starts with its component." }] }, "me", NOW);
    const prompt = fieldMemoryPrompt(fieldMemoryOf("title", stored)!);
    expect(prompt.startsWith(`${FIELD_AGENTS.title.task}\n\n`)).toBe(true);
    expect(prompt.slice(FIELD_AGENTS.title.task.length)).toBe("\n\nThe person who uses this added the rules below. Follow every one of them, every time, also where it differs from what is said above:\n- Titles are in Dutch.\n- A bug's title starts with its component.");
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
    expect(change("priority", null, { task: "Say how urgent." }, "me", NOW)).toEqual({ field: "priority", task: "Say how urgent.", on: true, mayAsk: false, entries: [] });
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
    expect(changeFieldMemory("description", change("description", null, { entries: [{ text: "In Dutch." }] }, "me", NOW), { entries: [] }, "me", LATER)).toEqual({ stored: null });
    // A field I defined keeps its memory, however little it says.
    expect(asSluisCameWithIt(change("priority", null, { task: "Say how urgent." }, "me", NOW))).toBe(false);
    expect(asSluisCameWithIt({ field: "title", task: null, on: true, mayAsk: true, entries: [] })).toBe(false);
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
    expect(change("title", second, { entries: [{ text: "No abbreviations." }, { text: DUTCH }] }, "me", LATER).entries).toEqual([second.entries[1], second.entries[0]]);

    const third = change("title", second, { entries: [{ id: memoryEntryId(DUTCH), text: "Titles are in English." }] }, "agent", LATER);
    expect(third.entries).toEqual([{ text: "Titles are in English.", by: "agent", at: LATER.toISOString() }]);
  });

  it("keeps a sentence I typed into the file by hand, which has no time", () => {
    const byHand = { field: "title" as const, task: null, on: true, mayAsk: false, entries: [{ text: DUTCH, by: "me" as const, at: null }] };
    expect(change("title", byHand, { entries: [{ id: memoryEntryId(DUTCH), text: DUTCH }, { text: "No ids." }] }, "agent", LATER).entries).toEqual([
      { text: DUTCH, by: "me", at: null },
      { text: "No ids.", by: "agent", at: LATER.toISOString() },
    ]);
  });

  it("leaves what a change doesn't name as it was", () => {
    const first = change("title", null, { entries: [{ text: DUTCH }], on: false, mayAsk: true }, "me", NOW);
    const second = change("title", first, { on: true }, "me", LATER);
    expect(second).toMatchObject({ on: true, mayAsk: true, entries: first.entries });
  });

  it("refuses what doesn't fit, whole, and drops nothing to make room", () => {
    const long = (letter: string) => `${letter.repeat(250)}.`;
    const full = change("title", null, { entries: [{ text: long("a") }, { text: long("b") }, { text: long("c") }] }, "me", NOW);
    const more = changeFieldMemory("title", full, { entries: [...full.entries.map(({ text }) => ({ id: memoryEntryId(text), text })), { text: long("d") }] }, "me", LATER);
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
    expect(problem({})).toBe("Send what should change: the task, on, mayAsk or entries.");
    expect(problem({ task: " " })).toBe("A task can't be empty: say what its agent should do.");
    expect(problem({ task: "a".repeat(2_001) })).toBe("A task is at most 2,000 characters.");
    expect(problem({ entries: [{ text: "a".repeat(301) }] })).toBe("One thing to keep in mind is at most 300 characters.");
    expect(problem({ entries: [{ text: "" }] })).toBe("Something to keep in mind can't be empty.");
    expect(problem({ remove: true })).toBeDefined();
  });
});
