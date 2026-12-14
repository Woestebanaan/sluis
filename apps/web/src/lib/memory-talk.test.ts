import { fieldAgentOf, knowledgeOf, type StoredFieldMemory, type StoredKnowledge } from "@planner/core";
import { describe, expect, it } from "vitest";
import { conversationTitle } from "./agent-conversations";
import { knowledgeOpening, openingMessage, openingOf, talkOf } from "./memory-talk";

const at = "2026-12-12T09:00:00.000Z";
const stored: StoredFieldMemory = { field: "title", task: "Write a title.", on: false, mayAsk: false, follows: null, entries: [{ text: "Titles are in Dutch.", by: "me", at }] };
/** The general knowledge: one sentence of the agent's, and one I wrote in the file, which says no day. */
const known: StoredKnowledge = {
  entries: [
    { text: "Sprints run two weeks.", by: "agent", at },
    { text: "The checkout team is called Kassa.", by: "me", at: null },
  ],
};

describe("a conversation about a memory", () => {
  it("opens with a message of the page's own, which holds the memory as it was", () => {
    const opening = openingMessage(fieldAgentOf("title", stored), "open-1");
    expect(opening).toEqual({
      id: "open-1",
      // The role the chat never sends to the model.
      role: "activity",
      parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "title", memory: { on: false, task: "Write a title.", entries: ["Titles are in Dutch."] } } }],
    });
    expect(openingOf(opening)).toEqual({ field: "title", memory: { on: false, task: "Write a title.", entries: ["Titles are in Dutch."] } });
    expect(openingOf(openingMessage(fieldAgentOf("priority", null), "open-2"))).toEqual({ field: "priority", memory: null });
  });

  it("about the general knowledge opens with the list as it was, and whether the setting has the agent read it", () => {
    const opening = knowledgeOpening(knowledgeOf(known), true, "open-3");
    expect(opening).toEqual({
      id: "open-3",
      role: "activity",
      parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "knowledge", memory: { on: true, entries: ["Sprints run two weeks.", "The checkout team is called Kassa."] } } }],
    });
    expect(openingOf(opening)).toEqual({ field: "knowledge", memory: { on: true, entries: ["Sprints run two weeks.", "The checkout team is called Kassa."] } });
    // Nothing known yet, or the setting General knowledge off: still a conversation about it.
    expect(openingOf(knowledgeOpening(knowledgeOf(null), true, "open-4"))).toEqual({ field: "knowledge", memory: { on: true, entries: [] } });
    expect(openingOf(knowledgeOpening(knowledgeOf(known), false, "open-5"))).toEqual({ field: "knowledge", memory: { on: false, entries: ["Sprints run two weeks.", "The checkout team is called Kassa."] } });
  });

  it("is told from any other conversation by that message, wherever it stands", () => {
    const opening = openingMessage(fieldAgentOf("title", stored), "open-1");
    const question = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, content: "drop the first one" }] };
    expect(talkOf([opening, question])?.field).toBe("title");
    expect(talkOf([question])).toBeNull();
    expect(talkOf([])).toBeNull();
    // One about what the agent knows is told the same way, as the list was when it opened.
    expect(talkOf([knowledgeOpening(knowledgeOf(known), true, "open-3"), question])).toEqual({ field: "knowledge", memory: { on: true, entries: ["Sprints run two weeks.", "The checkout team is called Kassa."] } });
  });

  it("isn't made of a message in another shape: an answer, another kind of activity, or content this app didn't write", () => {
    expect(openingOf({ role: "assistant", parts: [{ type: "text", content: "Title's agent" }] })).toBeNull();
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "deploy.progress", content: { field: "title", memory: null } }] })).toBeNull();
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "comment", memory: null } }] })).toBeNull();
    // What the agent knows has no task and is never "none yet": a field's shape under its name isn't one.
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "knowledge", memory: null } }] })).toBeNull();
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "knowledge", memory: { on: true, task: "Know things.", entries: [] } } }] })).toBeNull();
  });

  it("is called after whose agent it's about and my first words, in the list of earlier conversations", () => {
    const opening = openingMessage(fieldAgentOf("title", stored), "open-1");
    const question = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, content: "titles in Dutch" }] };
    expect(conversationTitle([opening, question])).toBe("Title's agent: titles in Dutch");
    expect(conversationTitle([question])).toBe("titles in Dutch");
    expect(conversationTitle([opening, { ...question, parts: [{ type: "text" as const, content: "x".repeat(200) }] }])).toHaveLength(80);
    expect(conversationTitle([knowledgeOpening(knowledgeOf(known), true, "open-3"), { ...question, parts: [{ type: "text" as const, content: "sprints run three weeks" }] }])).toBe("General knowledge: sprints run three weeks");
  });
});
