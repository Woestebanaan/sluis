/**
 * A conversation about a memory (memory-talk.ts): what it carries of a field's agent or of
 * the general knowledge, with whether the setting has the agent read it, what it's called, and
 * the note in front of a question.
 */
import { describe, expect, it } from "vitest";
import { chatTitle, splitQuestionNotes, withScreenNote } from "./chat";
import { FIELD_AGENTS, fieldAgentOf, type StoredFieldMemory } from "./field-agents";
import { knowledgeOf, type StoredKnowledge } from "./knowledge";
import { knowledgeTalkOf, memoryTalkNote, memoryTalkOf, memoryTalkSchema, memoryTalkTitle, withMemoryTalkNote } from "./memory-talk";

const at = "2026-12-12T09:00:00.000Z";
const stored = (over: Partial<StoredFieldMemory> = {}): StoredFieldMemory => ({
  field: "title",
  task: null,
  on: true,
  mayAsk: false,
  follows: null,
  entries: [
    { text: "Titles are in Dutch.", by: "me", at },
    // One I typed into the file by hand has no time.
    { text: 'No ids, no "quotes"\nand no [brackets].', by: "agent", at: null },
  ],
  ...over,
});
const known = (over: Partial<StoredKnowledge> = {}): StoredKnowledge => ({
  entries: [
    { text: "The Payments team works in the project PAY.", by: "me", at: null },
    { text: 'A sprint is "two weeks"\nand starts on a Monday.', by: "agent", at },
  ],
  ...over,
});

describe("what a conversation about a memory carries", () => {
  it("is the field, whether its agent is on, its task and what it keeps in mind, in order", () => {
    expect(memoryTalkOf(fieldAgentOf("title", stored()))).toEqual({
      field: "title",
      memory: { on: true, task: FIELD_AGENTS.title.task, entries: ["Titles are in Dutch.", 'No ids, no "quotes"\nand no [brackets].'] },
    });
    // The title comes with a memory, so it has one without anything stored; priority has none until I define it.
    expect(memoryTalkOf(fieldAgentOf("title", null)).memory).toMatchObject({ on: true, entries: [...FIELD_AGENTS.title.rules] });
    expect(memoryTalkOf(fieldAgentOf("title", stored({ entries: [] }))).memory).toMatchObject({ on: true, entries: [] });
    expect(memoryTalkOf(fieldAgentOf("priority", null))).toEqual({ field: "priority", memory: null });
  });

  it("is for the general knowledge the list in order and whether the setting has the agent read it, and no task", () => {
    expect(knowledgeTalkOf(knowledgeOf(known()), true)).toEqual({
      field: "knowledge",
      memory: { on: true, entries: ["The Payments team works in the project PAY.", 'A sprint is "two weeks"\nand starts on a Monday.'] },
    });
    expect(knowledgeTalkOf(knowledgeOf(null), true)).toEqual({ field: "knowledge", memory: { on: true, entries: [] } });
    // The setting General knowledge off: the list is carried all the same, and said to be off.
    expect(knowledgeTalkOf(knowledgeOf(known()), false)).toEqual({ field: "knowledge", memory: { on: false, entries: ["The Payments team works in the project PAY.", 'A sprint is "two weeks"\nand starts on a Monday.'] } });
    expect(knowledgeTalkOf(knowledgeOf(known({ entries: [] })), false)).toEqual({ field: "knowledge", memory: { on: false, entries: [] } });
  });

  it("is checked: a field there isn't, a task that's too long or anything extra is refused", () => {
    expect(memoryTalkSchema.safeParse(memoryTalkOf(fieldAgentOf("description", null))).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "priority", memory: null }).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "comment", memory: null }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "title", memory: { on: true, task: "x".repeat(2_001), entries: [] } }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "title", memory: null, note: "[On screen: the board]" }).success).toBe(false);
  });

  it("is checked for the general knowledge too: it has a list and whether it's read, always, and nothing else", () => {
    expect(memoryTalkSchema.safeParse(knowledgeTalkOf(knowledgeOf(known()), true)).success).toBe(true);
    expect(memoryTalkSchema.safeParse(knowledgeTalkOf(knowledgeOf(null), false)).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: null }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: { on: true, task: "Know things.", entries: [] } }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: { on: true, entries: ["x".repeat(301)] } }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: { on: true, entries: [""] } }).success).toBe(false);
    // It holds more than a field's memory does: 60 sentences, where a field's holds 40.
    const many = (count: number) => Array.from({ length: count }, (_, index) => `Sentence ${index + 1}.`);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: { on: true, entries: many(60) } }).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "knowledge", memory: { on: true, entries: many(61) } }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "title", memory: { on: true, task: "Write a title.", entries: many(41) } }).success).toBe(false);
    // A field's memory without its task isn't taken for the general knowledge.
    expect(memoryTalkSchema.safeParse({ field: "title", memory: { on: true, entries: [] } }).success).toBe(false);
  });

  it("is called after the field's agent, or General knowledge", () => {
    expect(memoryTalkTitle("state")).toBe("Status's agent");
    expect(memoryTalkTitle("knowledge")).toBe("General knowledge");
  });
});

describe("the note in front of a question", () => {
  it("says how the task starts and numbers what's kept in mind, on one line", () => {
    const note = memoryTalkNote(memoryTalkOf(fieldAgentOf("title", stored())));
    expect(note).toBe(
      `[About Title's agent (field title): it is switched on. Its task starts: ${JSON.stringify(`${FIELD_AGENTS.title.task.replace(/\s+/g, " ").slice(0, 199)}…`)} It keeps in mind: 1. "Titles are in Dutch." 2. "No ids, no \\"quotes\\" and no [brackets]."]`,
    );
    expect(note).not.toContain("\n");
  });

  it("says when its agent is off, and when nothing is kept in mind", () => {
    const note = memoryTalkNote(memoryTalkOf(fieldAgentOf("priority", stored({ field: "priority", task: "Say how urgent it is.", on: false, entries: [] }))));
    expect(note).toBe(`[About Priority's agent (field priority): it is switched off. Its task starts: "Say how urgent it is." It keeps nothing in mind yet.]`);
  });

  it("says for a field without an agent the task proposed for it, whole", () => {
    expect(memoryTalkNote({ field: "priority", memory: null })).toBe(
      `[About giving Priority an agent (field priority): it has none yet. The task proposed for it: "Say how urgent the item is, from what the description says is at stake."]`,
    );
  });

  it("numbers what the agent knows, on one line, and says whether the setting has it read it", () => {
    const note = memoryTalkNote(knowledgeTalkOf(knowledgeOf(known()), true));
    expect(note).toBe(`[About what you know (field knowledge): it is switched on. You know: 1. "The Payments team works in the project PAY." 2. "A sprint is \\"two weeks\\" and starts on a Monday."]`);
    expect(note).not.toContain("\n");
    expect(memoryTalkNote(knowledgeTalkOf(knowledgeOf(known({ entries: [] })), false))).toBe("[About what you know (field knowledge): it is switched off. You know nothing yet.]");
    expect(memoryTalkNote(knowledgeTalkOf(knowledgeOf(null), true))).toBe("[About what you know (field knowledge): it is switched on. You know nothing yet.]");
  });

  it("comes off a question about what the agent knows again too", () => {
    const talk = knowledgeTalkOf(knowledgeOf(known()), true);
    const about = memoryTalkNote(talk);
    expect(splitQuestionNotes(withMemoryTalkNote("forget the second one", talk))).toEqual({ about, question: "forget the second one" });
    const both = withMemoryTalkNote(withScreenNote("what do you know about sprints?", { page: "board" }), talk);
    expect(splitQuestionNotes(both)).toEqual({ about, note: "[On screen: the board]", question: "what do you know about sprints?" });
    expect(chatTitle(both)).toBe("what do you know about sprints?");
  });

  it("comes off the question again, alone and in front of the note on what's on screen", () => {
    const talk = memoryTalkOf(fieldAgentOf("title", stored()));
    const about = memoryTalkNote(talk);
    expect(splitQuestionNotes(withMemoryTalkNote("drop the second one", talk))).toEqual({ about, question: "drop the second one" });
    const both = withMemoryTalkNote(withScreenNote("titles in Dutch", { page: "board" }), talk);
    expect(splitQuestionNotes(both)).toEqual({ about, note: "[On screen: the board]", question: "titles in Dutch" });
    expect(chatTitle(both)).toBe("titles in Dutch");
    // What I typed myself stays the question: after the app's own note, a second one of its kind isn't the app's.
    expect(splitQuestionNotes(withMemoryTalkNote("[About time]\n\nreally", talk)).question).toBe("[About time]\n\nreally");
    expect(splitQuestionNotes("[About time: it's late").question).toBe("[About time: it's late");
  });
});
