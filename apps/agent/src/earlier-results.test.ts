import { earlierResultChars, mcpResultShortened, mcpResultText } from "@planner/core";
import { describe, expect, it } from "vitest";
import { withEarlierResultsShortened } from "./earlier-results";

/** What goes back on the cluster's 131,072-token context. */
const KEEP = earlierResultChars(131_072);
const page = mcpResultText("playwright", "browser_snapshot", { content: [{ type: "text", text: "x".repeat(KEEP * 5) }] }).text;

describe("a server's results from earlier questions (PLAN.md M32)", () => {
  it("go to the model shortened once a newer question is asked; this question's stay whole, and nothing else changes", () => {
    const messages = [
      { role: "user", content: "What does the release page say?" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", type: "function", function: { name: "playwright_browser_snapshot", arguments: "{}" } }] },
      { role: "tool", content: page, toolCallId: "c1" },
      { role: "tool", content: '{"rows":[]}', toolCallId: "c0" },
      { role: "assistant", content: "It says Friday." },
      { role: "user", content: "And the page after it?" },
      { role: "assistant", content: "", toolCalls: [{ id: "c2", type: "function", function: { name: "playwright_browser_snapshot", arguments: "{}" } }] },
      { role: "tool", content: page, toolCallId: "c2" },
    ];
    const sent = withEarlierResultsShortened(messages, KEEP);
    expect(sent[2]).toEqual({ role: "tool", content: mcpResultShortened(page, KEEP), toolCallId: "c1" });
    expect(KEEP).toBe(4_000);
    expect((sent[2] as { content: string }).content.length).toBeLessThan(KEEP + 400);
    expect(sent[7]).toBe(messages[7]);
    for (const index of [0, 1, 3, 4, 5, 6]) expect(sent[index]).toBe(messages[index]);
  });
});
