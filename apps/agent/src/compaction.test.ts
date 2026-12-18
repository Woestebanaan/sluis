import type { ModelMessage } from "@tanstack/ai";
import { describe, expect, it } from "vitest";
import { CLEARED_RESULT, clearOldestResults } from "./compaction";

/** A question and `count` tool calls, each with a result of `chars` characters. */
function conversation(count: number, chars = 3_000): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: "user", content: "Read the pages" }];
  for (let step = 0; step < count; step++) {
    messages.push({ role: "assistant", content: null, toolCalls: [{ id: `call_${step}`, type: "function", function: { name: "read", arguments: "{}" } }] });
    messages.push({ role: "tool", content: `page ${step} ${"x".repeat(chars)}`, toolCallId: `call_${step}` });
  }
  return messages;
}

const estimate = (message: ModelMessage) => Math.ceil(JSON.stringify(message).length / 3);
const run = (messages: ModelMessage[], maxTokens: number, known: { fixed?: number; refused?: boolean }) =>
  clearOldestResults(() => known)(messages, { maxTokens, estimate, addUsage: () => {}, threadId: "t" }) as ModelMessage[] | null;
const cleared = (messages: ModelMessage[] | null) => (messages ?? []).filter((message) => message.role === "tool").map((message) => message.content === CLEARED_RESULT);

describe("clearing older results from what the model is sent", () => {
  it("clears the oldest until the conversation is within half the room the instructions and tools leave", () => {
    // Six results of about 1,000 tokens with their calls, 6,380 in all; the room is 8,000 - 800, half of it 3,600: three go, and the newest three stay.
    expect(cleared(run(conversation(6), 8_000, { fixed: 800 }))).toEqual([true, true, true, false, false, false]);
    // More room, fewer go; at least one always does, since the count that called for it is the server's.
    expect(cleared(run(conversation(6), 14_000, { fixed: 2_000 }))).toEqual([true, false, false, false, false, false]);
  });

  it("never clears the newest result, and on a small context keeps only that one", () => {
    expect(cleared(run(conversation(3), 4_000, { fixed: 3_900 }))).toEqual([true, true, false]);
    expect(run(conversation(1), 1_000, { fixed: 900 })).toBeNull();
  });

  it("clears all but the newest after the server refused the call as too long, and the newest three before anything is counted", () => {
    expect(cleared(run(conversation(5), 1_000_000, { fixed: 2_000, refused: true }))).toEqual([true, true, true, true, false]);
    expect(cleared(run(conversation(5), 1_000, {}))).toEqual([true, true, false, false, false]);
    expect(run(conversation(3), 1_000, {})).toBeNull();
  });

  it("never clears a skill's instructions, and counts them with what every call takes (PLAN.md M29)", () => {
    const messages = conversation(6);
    const call = messages[1]!.toolCalls![0]!;
    messages[1] = { ...messages[1]!, toolCalls: [{ ...call, function: { ...call.function, name: "load_skill" } }] };
    // Without the skill, three of six go (above). With the first one a skill's, it stays, and the room is smaller by it.
    expect(cleared(run(messages, 8_000, { fixed: 800 }))).toEqual([false, true, true, true, false, false]);
    expect(cleared(run(messages, 1_000_000, { fixed: 2_000, refused: true }))).toEqual([false, true, true, true, true, false]);
  });

  it("clears another file of a skill like any result: it was looked up, and can be again", () => {
    const messages = conversation(6);
    const call = messages[1]!.toolCalls![0]!;
    messages[1] = { ...messages[1]!, toolCalls: [{ ...call, function: { name: "load_skill", arguments: '{"name":"web","file":"references/sites.md"}' } }] };
    expect(cleared(run(messages, 8_000, { fixed: 800 }))).toEqual([true, true, true, false, false, false]);
  });

  it("leaves a cleared result as it is, with its place and its call", () => {
    const once = run(conversation(4), 6_000, { fixed: 1_000 })!;
    expect(cleared(once)).toEqual([true, true, false, false]);
    // A result later, the next one goes, and the two before it are as they were.
    const twice = run([...once, ...conversation(5).slice(-2)], 6_000, { fixed: 1_000 })!;
    expect(cleared(twice)).toEqual([true, true, true, false, false]);
    expect(twice.slice(0, 5)).toEqual(once.slice(0, 5));
    expect(twice.filter((message) => message.role === "tool")).toHaveLength(5);
    expect(twice.filter((message) => message.role === "assistant")).toHaveLength(5);
  });
});
