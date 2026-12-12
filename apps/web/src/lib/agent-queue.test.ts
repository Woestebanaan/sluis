import { describe, expect, it } from "vitest";
import { messageContent, nextToSend, withText, without, type QueuedMessage } from "./agent-queue";

const queue: QueuedMessage[] = [
  { id: "a", text: "Which items are blocked?" },
  { id: "b", text: "Draft this one to Done", screen: { page: "board" } },
];
const free = { answering: false, held: false, editing: null };

describe("messageContent", () => {
  it("is the words alone, or the words with what was on screen", () => {
    expect(messageContent("Which items are blocked?")).toBe("Which items are blocked?");
    expect(messageContent("Which items are blocked?", null)).toBe("Which items are blocked?");
    expect(messageContent("Draft this one to Done", { page: "board" })).toEqual({ content: "Draft this one to Done", metadata: { screen: { page: "board" } } });
  });

  it("carries the memory its conversation is about, alone or beside what was on screen", () => {
    const memory = { field: "title" as const, memory: { on: true, task: "Write a title.", entries: ["Titles are in Dutch."] } };
    expect(messageContent("drop the first one", null, memory)).toEqual({ content: "drop the first one", metadata: { memory } });
    expect(messageContent("drop the first one", { page: "list" }, memory)).toEqual({ content: "drop the first one", metadata: { screen: { page: "list" }, memory } });
    expect(messageContent("drop the first one", undefined, null)).toBe("drop the first one");
  });
});

describe("withText", () => {
  it("changes one message's words where it stands, and keeps what was on screen", () => {
    expect(withText(queue, "b", "  Draft this one to In Progress\n")).toEqual([queue[0], { id: "b", text: "Draft this one to In Progress", screen: { page: "board" } }]);
  });

  it("discards a message left without words, and leaves the queue alone for one that isn't in it", () => {
    expect(withText(queue, "a", "  \n")).toEqual([queue[1]]);
    expect(withText(queue, "c", "Something else")).toEqual(queue);
  });
});

describe("without", () => {
  it("discards the one message", () => {
    expect(without(queue, "a")).toEqual([queue[1]]);
    expect(without(queue, "c")).toEqual(queue);
  });
});

describe("nextToSend", () => {
  it("is the first message once the agent is free", () => {
    expect(nextToSend(queue, free)).toBe(queue[0]);
    expect(nextToSend([], free)).toBeNull();
  });

  it("is nothing while the agent answers, or while the queue waits for me", () => {
    expect(nextToSend(queue, { ...free, answering: true })).toBeNull();
    expect(nextToSend(queue, { ...free, held: true })).toBeNull();
  });

  it("waits at the message I'm changing, and not at one further down", () => {
    expect(nextToSend(queue, { ...free, editing: "a" })).toBeNull();
    expect(nextToSend(queue, { ...free, editing: "b" })).toBe(queue[0]);
  });
});
