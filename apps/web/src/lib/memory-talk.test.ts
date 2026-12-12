import { fieldAgentOf, type StoredFieldMemory } from "@planner/core";
import { describe, expect, it } from "vitest";
import { conversationTitle } from "./agent-conversations";
import { openingMessage, openingOf, talkOf } from "./memory-talk";

const at = "2026-12-12T09:00:00.000Z";
const stored: StoredFieldMemory = { field: "title", task: "Write a title.", on: false, mayAsk: false, entries: [{ id: "m1", text: "Titles are in Dutch.", by: "me", at }], changedBy: "me", changedAt: at };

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

  it("is told from any other conversation by that message, wherever it stands", () => {
    const opening = openingMessage(fieldAgentOf("title", stored), "open-1");
    const question = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, content: "drop the first one" }] };
    expect(talkOf([opening, question])?.field).toBe("title");
    expect(talkOf([question])).toBeNull();
    expect(talkOf([])).toBeNull();
  });

  it("isn't made of a message in another shape: an answer, another kind of activity, or content this app didn't write", () => {
    expect(openingOf({ role: "assistant", parts: [{ type: "text", content: "Title's agent" }] })).toBeNull();
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "deploy.progress", content: { field: "title", memory: null } }] })).toBeNull();
    expect(openingOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.memory", content: { field: "comment", memory: null } }] })).toBeNull();
  });

  it("is called after whose agent it's about and my first words, in the list of earlier conversations", () => {
    const opening = openingMessage(fieldAgentOf("title", stored), "open-1");
    const question = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, content: "titles in Dutch" }] };
    expect(conversationTitle([opening, question])).toBe("Title's agent: titles in Dutch");
    expect(conversationTitle([question])).toBe("titles in Dutch");
    expect(conversationTitle([opening, { ...question, parts: [{ type: "text" as const, content: "x".repeat(200) }] }])).toHaveLength(80);
  });
});
