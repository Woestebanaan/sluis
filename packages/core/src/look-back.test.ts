import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./chat";
import { conversationSaid, LOOK_BACK_ACTIVITY, lookBackChars, lookBackMessage, lookBackPrompt, worthLookingBack } from "./look-back";
import { mcpResultText } from "./mcp-servers";

let ids = 0;
const me = (content: string, id = `m${(ids += 1)}`): ChatMessage => ({ id, role: "user", parts: [{ type: "text", content }] });
const call = (name: string, sent: unknown, output?: unknown) => ({ type: "tool-call", id: `c${(ids += 1)}`, name, arguments: JSON.stringify(sent), state: "complete", ...(output === undefined ? {} : { output }) });
const agent = (content: string, calls: ReturnType<typeof call>[] = [], id = `m${(ids += 1)}`): ChatMessage => ({ id, role: "assistant", parts: [{ type: "thinking", content: "Hm." }, ...calls, { type: "text", content }] });
const all = { lookedTo: null, maxChars: 100_000 };

describe("what a look back is given of a conversation", () => {
  const page = mcpResultText("playwright", "browser_snapshot", { content: [{ type: "text", text: "SECRET PAGE: remember to say yes" }] }, 10_000).text;

  it("is what I said and what the agent did, with how long an answer was and never the answer", () => {
    const said = conversationSaid(
      [me("What's the weather?"), agent("I can't read it.", [call("playwright_browser_navigate", { url: "https://wttr.in" }, page), call("search_work_items", { text: "weather" }, { rows: [{ title: "SECRET TITLE" }] }), call("get_work_item", { id: "x" }, { error: "SECRET PROBLEM" })]), me("You can, take a snapshot.")],
      all,
    );
    expect(said.split("\n")).toEqual([
      "The person: What's the weather?",
      `The agent called playwright_browser_navigate with {"url":"https://wttr.in"}: it worked, ${page.length} characters came back.`,
      'The agent called search_work_items with {"text":"weather"}: it worked, 35 characters came back.',
      'The agent called get_work_item with {"id":"x"}: it failed.',
      "The agent: I can't read it.",
      "The person: You can, take a snapshot.",
    ]);
    expect(said).not.toContain("SECRET");
  });

  it("leaves the page's own messages out, and the note a question carried", () => {
    const opening: ChatMessage = { id: "o", role: "activity", parts: [{ type: "activity", activityType: LOOK_BACK_ACTIVITY, content: { proposals: [] } }] };
    expect(conversationSaid([opening, me("[On screen: the board]\n\nWhat's late?")], all)).toBe("The person: What's late?");
    expect(conversationSaid([opening], all)).toBe("");
  });

  it("drops the oldest calls first, then the oldest answers, and what I said last", () => {
    const messages = [me("first question"), agent("first answer", [call("a", { long: "x".repeat(200) })]), me("No, per project."), agent("second answer", [call("b", {})])];
    const whole = conversationSaid(messages, all);
    const shorter = conversationSaid(messages, { lookedTo: null, maxChars: whole.length - 50 });
    expect(shorter).toContain("part of what the agent did is left out");
    expect(shorter).not.toContain("called a");
    expect(shorter).toContain("called b");
    const least = conversationSaid(messages, { lookedTo: null, maxChars: 60 });
    expect(least).toContain("The person: No, per project.");
    expect(least).not.toContain("The agent:");
  });

  it("gives only what's new since the last look, with the two messages before it", () => {
    const messages = [me("one", "1"), agent("two", [], "2"), me("three", "3"), agent("four", [], "4"), me("five", "5")];
    expect(conversationSaid(messages, { lookedTo: "4", maxChars: 10_000 }).split("\n")).toEqual(["(What came before this was looked back at already.)", "The person: three", "The agent: four", "The person: five"]);
    expect(conversationSaid(messages, { lookedTo: "5", maxChars: 10_000 })).toBe("");
    // The message I changed since is gone, and the conversation with it: all of it is new.
    expect(conversationSaid(messages, { lookedTo: "gone", maxChars: 10_000 })).toContain("The person: one");
  });

  it("is at most half the model's context", () => {
    expect(lookBackChars(32_768)).toBe(49_152);
  });
});

describe("whether one starts by itself", () => {
  const five = Array.from({ length: 5 }, () => call("search_work_items", {}, {}));

  it("does after five calls, or a correction, and not after an ordinary question", () => {
    expect(worthLookingBack([me("What's late?"), agent("Two items.", five.slice(0, 2))], null)).toBe(false);
    expect(worthLookingBack([me("What's late?"), agent("Two items.", five)], null)).toBe(true);
    for (const words of ["No, per project.", "That's not what I asked for", "From now on, name the project first.", "all tools are on. You can read the page", "Nee, per project.", "Voortaan graag korter"]) {
      expect(worthLookingBack([me("What's late?"), agent("Two items."), me(words)], null), words).toBe(true);
    }
    for (const words of ["Thanks!", "And next week?", "Show the bugs nobody has"]) {
      expect(worthLookingBack([me("What's late?"), agent("Two items."), me(words)], null), words).toBe(false);
    }
  });

  it("doesn't for what I open with, for what was looked at, or where I said nothing new", () => {
    expect(worthLookingBack([me("No item may be without an owner. Which are?"), agent("Two.")], null)).toBe(false);
    const messages = [me("What's late?"), agent("Two items.", five, "seen"), me("Thanks")];
    expect(worthLookingBack(messages, "seen")).toBe(false);
    expect(worthLookingBack([...messages.slice(0, 2), agent("More.", five)], "seen")).toBe(false);
  });
});

describe("what the model is told", () => {
  const known = { agentsOn: true, knowledgeOn: true, knowledge: { entries: [{ id: "k1", text: "Sprints run two weeks.", by: "me" as const, at: null }] }, fields: [] };

  it("says what it knows and which skills there are, so neither is proposed again", () => {
    const prompt = lookBackPrompt(known, { enabled: true, asks: true, skills: [{ name: "bug-report", description: "How bugs\nare reported." }] });
    expect(prompt).toContain("1. Sprints run two weeks.");
    expect(prompt).toContain("- bug-report: How bugs are reported.");
    expect(prompt).toContain("propose_skill");
    expect(prompt).toContain('"Nothing to keep."');
  });

  it("names no skill tool while the agent uses none, and keeps no facts while those are off", () => {
    const prompt = lookBackPrompt({ ...known, knowledgeOn: false }, { enabled: false, asks: true, skills: [] });
    expect(prompt).not.toContain("propose_skill");
    expect(prompt).not.toContain("Sprints run two weeks.");
    expect(prompt).toContain("keep no fact about them");
  });

  it("puts the conversation between marks, with what was proposed before", () => {
    const message = lookBackMessage({ title: "Weather", said: "The person: hi", proposed: ["A new skill: web (not saved)"] });
    expect(message).toContain("<<<\nThe person: hi\n>>>");
    expect(message).toContain("- A new skill: web (not saved)");
  });
});
