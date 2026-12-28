import { describe, expect, it } from "vitest";
import { chatTitle, saveChatRequestSchema, screenContextSchema, screenNote, splitQuestionNotes, withScreenNote } from "./chat";

describe("screenNote", () => {
  it("names the page, its filters and the selected item on one line", () => {
    expect(screenNote({ page: "board", query: { projects: ["SHOP"] }, focus: { id: "jira:jira/SHOP-14", title: "Show the delivery\ndate" } })).toBe(
      '[On screen: the board, filters {"projects":["SHOP"]}; selected in the details: jira:jira/SHOP-14 "Show the delivery date"]',
    );
    expect(screenNote({ page: "graph", query: {} })).toBe("[On screen: the graph]");
    expect(screenNote({ page: "activity", focus: { id: "ado:azureDevOps/1207" } })).toBe("[On screen: the activity page; selected in the details: ado:azureDevOps/1207]");
  });

  it("comes off the question again, whatever the title holds", () => {
    const text = withScreenNote("What blocks this?\n\nAnd why?", { page: "list", focus: { id: "jira:jira/SHOP-1", title: "Checkout [v2]\n\nredesign" } });
    expect(splitQuestionNotes(text)).toEqual({ note: '[On screen: the list; selected in the details: jira:jira/SHOP-1 "Checkout [v2] redesign"]', question: "What blocks this?\n\nAnd why?" });
    expect(splitQuestionNotes("[On screen: is what I typed")).toEqual({ question: "[On screen: is what I typed" });
  });

  it("refuses a page or field it doesn't know", () => {
    expect(screenContextSchema.safeParse({ page: "settings" }).success).toBe(false);
    expect(screenContextSchema.safeParse({ page: "list", extra: 1 }).success).toBe(false);
  });
});

describe("stored conversations", () => {
  it("are named after the first question, without its note", () => {
    expect(chatTitle(withScreenNote("  Which items   are blocked?", { page: "board" }))).toBe("Which items are blocked?");
    expect(chatTitle("x".repeat(100))).toHaveLength(80);
    expect(chatTitle("   ")).toBe("Conversation");
  });

  it("keep whatever TanStack AI puts in a message", () => {
    const message = { id: "m1", role: "assistant", parts: [{ type: "tool-call", id: "c1", output: { rows: [] } }], createdAt: "2026-11-09T10:00:00.000Z" };
    expect(saveChatRequestSchema.parse({ title: "Hi", messages: [message] }).messages[0]).toEqual(message);
    expect(saveChatRequestSchema.safeParse({ title: "Hi", messages: [] }).success).toBe(false);
  });
});
