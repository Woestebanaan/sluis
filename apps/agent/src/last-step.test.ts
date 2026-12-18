// What a question's last call is told, and how long its next result may be (PLAN.md M32). The calls themselves: app.test.ts and field.test.ts.
import { describe, expect, it } from "vitest";
import { outOfRoomNote, roomOf } from "./last-step";

describe("the room a question has left", () => {
  it("cuts a server's result at a tenth of the context, and shorter where less is left", async () => {
    expect(await roomOf(async () => 131_072).resultChars()).toBe(39_000);
    // A server that doesn't say its context: 64,000.
    expect(await roomOf().resultChars()).toBe(19_000);
    const room = roomOf(async () => 32_768);
    room.counted(28_000);
    expect(await room.resultChars()).toBe(8_000);
  });

  it("gives each of several results asked for at once what the one before may leave, until the next count", async () => {
    const room = roomOf(async () => 32_768);
    room.counted(25_000);
    expect([await room.resultChars(), await room.resultChars(), await room.resultChars()]).toEqual([9_000, 8_000, 2_000]);
    room.counted(25_500);
    expect(await room.resultChars()).toBe(9_000);
  });
});

describe("what the last call is told when the context is full", () => {
  it("says so in numbers, what the MCP servers' tools take, and what makes room", () => {
    const note = outOfRoomNote(28_412, 32_768, { count: 25, tokens: 5_650 });
    expect(note).toContain("the model's context is full, so tools are off now. This question fills about 28,412 of its 32,768 tokens.");
    expect(note).toContain("The 25 tools of MCP servers that are on take about 5,650 of those with every question.");
    expect(note).toContain("what makes room is switching off the tools they don't need in Settings, under AI, MCP servers, a new conversation, or a model with a larger context.");
    expect(note).toContain("Don't give another reason");
  });

  it("names no server's tools when none is on", () => {
    const note = outOfRoomNote(60_000, 64_000, { count: 0, tokens: 0 });
    expect(note).not.toContain("MCP");
    expect(note).toContain("what makes room is a new conversation, or a model with a larger context.");
  });
});
