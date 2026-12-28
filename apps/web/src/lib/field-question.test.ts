import type { FieldQuestion } from "@planner/core";
import { describe, expect, it } from "vitest";
import { conversationTitle } from "./agent-conversations";
import { messageContent } from "./agent-queue";
import { fieldQuestionIn, handedIn, questionOpening, questionOpeningOf } from "./field-question";

const asked: FieldQuestion = { field: "priority", itemId: "jira:jira/SHOP-14", itemLabel: "SHOP-14", itemTitle: "Show the delivery date", question: "Is it urgent?", task: "Suggest how urgent it is.", entries: ["Outages are Critical."] };
const said = (id: string, content: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, content }] });
const call = (id: string, name: string, output?: unknown) => ({
  id: `a-${id}`,
  role: "assistant" as const,
  parts: [{ type: "tool-call" as const, id, name, arguments: "{}", state: "input-complete" as const, ...(output === undefined ? {} : { output }) }],
});

describe("a conversation a field's agent started with a question", () => {
  it("opens with a message of the page's own, which holds what was asked", () => {
    const opening = questionOpening(asked, "question-1");
    expect(opening).toEqual({ id: "question-1", role: "activity", parts: [{ type: "activity", activityType: "sluis.field-question", content: asked }] });
    expect(questionOpeningOf(opening)).toEqual(asked);
  });

  it("is told from any other conversation by that message", () => {
    const opening = questionOpening(asked, "question-1");
    expect(fieldQuestionIn([opening, said("u1", "High")])).toEqual(asked);
    expect(fieldQuestionIn([said("u1", "High")])).toBeNull();
    expect(fieldQuestionIn([])).toBeNull();
  });

  it("isn't made of a message in another shape: a memory's opening, or content this app didn't write", () => {
    expect(questionOpeningOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.memory", content: asked }] })).toBeNull();
    expect(questionOpeningOf({ role: "activity", parts: [{ type: "activity", activityType: "sluis.field-question", content: { ...asked, field: "comment" } }] })).toBeNull();
    expect(questionOpeningOf({ role: "assistant", parts: [{ type: "text", content: "Is it urgent?" }] })).toBeNull();
  });

  it("is called after the field, the item and my answer, in the list of earlier conversations", () => {
    expect(conversationTitle([questionOpening(asked, "question-1"), said("u1", "Yes, before the release")])).toBe("Priority of SHOP-14: Yes, before the release");
  });

  it("sends the question with each thing I say there", () => {
    expect(messageContent("High", null, null, asked)).toEqual({ content: "High", metadata: { fieldQuestion: asked } });
    expect(messageContent("High", { page: "board" }, null, asked)).toEqual({ content: "High", metadata: { screen: { page: "board" }, fieldQuestion: asked } });
    expect(messageContent("High", null, null, null)).toBe("High");
  });
});

describe("what the chat agent handed a field", () => {
  const value = { kind: "value", field: "priority", itemId: "jira:jira/SHOP-14", fields: { priority: 2 }, shown: "High", reason: "You said so.", note: "Shown." };
  const text = { kind: "text", field: "title", itemId: "jira:jira/SHOP-14", text: "Show the delivery date", note: "Open." };

  it("is read from suggest_field's answers, each with its call's id, in the order they were made", () => {
    const messages = [questionOpening(asked, "question-1"), said("u1", "High"), call("c1", "suggest_field", value), said("u2", "and a title"), call("c2", "suggest_field", text)];
    expect(handedIn(messages)).toEqual([
      { id: "c1", suggestion: value },
      { id: "c2", suggestion: text },
    ]);
  });

  it("leaves out a call that's still running, one that was refused, and every other tool's", () => {
    expect(handedIn([call("c1", "suggest_field")])).toEqual([]);
    expect(handedIn([call("c2", "suggest_field", { error: "That value can't be used." })])).toEqual([]);
    expect(handedIn([call("c3", "propose_changes", value)])).toEqual([]);
    expect(handedIn([call("c4", "suggest_field", { ...value, field: "comment" })])).toEqual([]);
  });
});
