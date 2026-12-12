import { describe, expect, it } from "vitest";
import { chatTitle, splitQuestionNotes, withScreenNote } from "./chat";
import { FIELD_AGENTS, fieldAgentOf, type StoredFieldMemory } from "./field-agents";
import { memoryTalkNote, memoryTalkOf, memoryTalkSchema, memoryTalkTitle, withMemoryTalkNote } from "./memory-talk";

const at = "2026-12-12T09:00:00.000Z";
const stored = (over: Partial<StoredFieldMemory> = {}): StoredFieldMemory => ({
  field: "title",
  task: null,
  on: true,
  mayAsk: false,
  entries: [
    { id: "m1", text: "Titles are in Dutch.", by: "me", at },
    { id: "m2", text: 'No ids, no "quotes"\nand no [brackets].', by: "agent", at },
  ],
  changedBy: "me",
  changedAt: at,
  ...over,
});

describe("what a conversation about a memory carries", () => {
  it("is the field, whether its agent is on, its task and what it keeps in mind, in order", () => {
    expect(memoryTalkOf(fieldAgentOf("title", stored()))).toEqual({
      field: "title",
      memory: { on: true, task: FIELD_AGENTS.title.task, entries: ["Titles are in Dutch.", 'No ids, no "quotes"\nand no [brackets].'] },
    });
    // The title comes with a memory, so it has one without anything stored; priority has none until I define it.
    expect(memoryTalkOf(fieldAgentOf("title", null)).memory).toMatchObject({ on: true, entries: [] });
    expect(memoryTalkOf(fieldAgentOf("priority", null))).toEqual({ field: "priority", memory: null });
  });

  it("is checked: a field there isn't, a task that's too long or anything extra is refused", () => {
    expect(memoryTalkSchema.safeParse(memoryTalkOf(fieldAgentOf("description", null))).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "priority", memory: null }).success).toBe(true);
    expect(memoryTalkSchema.safeParse({ field: "comment", memory: null }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "title", memory: { on: true, task: "x".repeat(2_001), entries: [] } }).success).toBe(false);
    expect(memoryTalkSchema.safeParse({ field: "title", memory: null, note: "[On screen: the board]" }).success).toBe(false);
  });

  it("is called after the field's agent", () => {
    expect(memoryTalkTitle("state")).toBe("Status's agent");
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
