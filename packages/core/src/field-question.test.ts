import { describe, expect, it } from "vitest";
import { splitQuestionNotes } from "./chat";
import { fieldMemoryPrompt, FIELD_AGENTS, WRITTEN_QUESTION } from "./field-agents";
import { FIELD_QUESTION_PROMPT, fieldQuestionNote, fieldQuestionSchema, fieldQuestionTitle, fieldSuggestionSchema, fieldValueFromText, suggestFieldInputSchema, withFieldQuestionNote, type FieldQuestion } from "./field-question";
import { fieldPressPrompt } from "./field-suggestions";
import { descriptionImprovementRequestSchema, descriptionImprovementResponseSchema, titleSuggestionRequestSchema, titleSuggestionResponseSchema, writtenQuestion } from "./writing";

const asked: FieldQuestion = {
  field: "priority",
  itemId: "jira:jira/SHOP-14",
  itemLabel: "SHOP-14",
  itemTitle: "Show the delivery date\non the cart page",
  question: 'Is "soon" before the release?',
  task: "Suggest how urgent it is.\nGo by what it costs to wait.",
  entries: ["Outages are Critical.", "A typo is Low."],
};

describe("a question from a field's agent, in the sidebar", () => {
  it("is called after the field and the item", () => {
    expect(fieldQuestionTitle(asked)).toBe("Priority of SHOP-14");
    expect(fieldQuestionTitle({ field: "assigneeId", itemLabel: "New" })).toBe("Assignee of New");
  });

  it("is told to the model in one line: the field, the item, what was asked, the task and what's kept in mind", () => {
    expect(fieldQuestionNote(asked)).toBe(
      `[About a question from Priority's agent (field priority) at item jira:jira/SHOP-14 "Show the delivery date on the cart page": it asked the person "Is \\"soon\\" before the release?" Its task: "Suggest how urgent it is. Go by what it costs to wait." It keeps in mind: 1. "Outages are Critical." 2. "A typo is Low."]`,
    );
    expect(fieldQuestionNote({ ...asked, entries: [] })).not.toContain("It keeps in mind");
    expect(fieldQuestionNote({ ...asked, task: "x".repeat(2_000) }).split("\n")).toHaveLength(1);
  });

  it("stands in front of what I said, and comes off it again as a note on what the conversation is about", () => {
    const said = withFieldQuestionNote("Before the release, yes.", asked);
    expect(said).toBe(`${fieldQuestionNote(asked)}\n\nBefore the release, yes.`);
    expect(splitQuestionNotes(said)).toEqual({ about: fieldQuestionNote(asked), question: "Before the release, yes." });
  });

  it("is only what this app writes: a field there is, and a question with words", () => {
    expect(fieldQuestionSchema.safeParse(asked).success).toBe(true);
    expect(fieldQuestionSchema.safeParse({ ...asked, field: "comment" }).success).toBe(false);
    expect(fieldQuestionSchema.safeParse({ ...asked, question: "  " }).success).toBe(false);
    expect(fieldQuestionSchema.safeParse({ ...asked, apply: true }).success).toBe(false);
  });

  it("has a part of the prompt of its own, which says to hand the value over and to draft nothing", () => {
    expect(FIELD_QUESTION_PROMPT).toMatch(/^A field's question:\n- /);
    expect(FIELD_QUESTION_PROMPT).toContain("suggest_field");
    expect(FIELD_QUESTION_PROMPT).toContain("no propose_changes");
  });
});

describe("what the chat agent hands a field", () => {
  it("is a field, an item and the value as text", () => {
    expect(suggestFieldInputSchema.safeParse({ field: "priority", itemId: "jira:jira/SHOP-14", value: "High", reason: "Customers can't pay." }).success).toBe(true);
    expect(suggestFieldInputSchema.safeParse({ field: "title", itemId: "new:dft_1", value: "Show the delivery date" }).success).toBe(true);
    expect(suggestFieldInputSchema.safeParse({ field: "priority", itemId: "jira:jira/SHOP-14", value: "" }).success).toBe(false);
    expect(suggestFieldInputSchema.safeParse({ field: "priority", itemId: "jira:jira/SHOP-14", value: "High", apply: true }).success).toBe(false);
  });

  it("is read from text as the field's check takes it: tags as a list, points as a number, the rest as said", () => {
    expect(fieldValueFromText("labels", ' checkout, "payments"\n#safari ,')).toEqual(["checkout", "payments", "safari"]);
    expect(fieldValueFromText("points", " 3 ")).toBe(3);
    expect(fieldValueFromText("points", "2,5")).toBe(2.5);
    // Not a number: left as said, for the check to say what the field takes.
    expect(fieldValueFromText("points", "a few")).toBe("a few");
    expect(fieldValueFromText("priority", " High ")).toBe("High");
    expect(fieldValueFromText("assigneeId", "nobody")).toBe("nobody");
    expect(fieldValueFromText("title", " Show the delivery date ")).toBe("Show the delivery date");
  });

  it("comes back as a value to use, a text to open, or that the field has it already", () => {
    const base = { field: "priority", itemId: "jira:jira/SHOP-14", note: "Shown." };
    expect(fieldSuggestionSchema.safeParse({ ...base, kind: "value", fields: { priority: 2 }, shown: "High", reason: "" }).success).toBe(true);
    expect(fieldSuggestionSchema.safeParse({ ...base, kind: "same", shown: "High", reason: "It fits." }).success).toBe(true);
    expect(fieldSuggestionSchema.safeParse({ ...base, field: "title", kind: "text", text: "Show the delivery date" }).success).toBe(true);
    expect(fieldSuggestionSchema.safeParse({ ...base, kind: "text", text: "" }).success).toBe(false);
    expect(fieldSuggestionSchema.safeParse({ error: "That value can't be used." }).success).toBe(false);
  });
});

describe("May ask first, for a field I write", () => {
  const memory = { task: FIELD_AGENTS.title.task, entries: [{ id: "m1", text: "Titles are in Dutch.", by: "me" as const, at: "2026-12-12T09:00:00.000Z" }] };

  it("is a sentence after the task and before what's kept in mind, and nothing without the switch", () => {
    expect(fieldMemoryPrompt({ ...memory, mayAsk: false })).toBe(fieldMemoryPrompt(memory));
    const prompt = fieldMemoryPrompt({ ...memory, mayAsk: true });
    expect(prompt.startsWith(`${FIELD_AGENTS.title.task}\n\nIf what you are given doesn't say enough to do this`)).toBe(true);
    expect(prompt).toContain(`starts with "${WRITTEN_QUESTION}"`);
    // What's kept in mind stays last, where it was measured to hold.
    expect(prompt.endsWith("every time, also where it differs from what is said above:\n- Titles are in Dutch.")).toBe(true);
    expect(fieldMemoryPrompt({ task: "Write a title.", entries: [], mayAsk: false })).toBe("Write a title.");
  });

  it("isn't said at a field I choose or set, which asks in the form its answer has", () => {
    expect(fieldPressPrompt("priority", { task: "Suggest one.", entries: [] })).not.toContain(WRITTEN_QUESTION);
  });

  it("reads an answer that starts with QUESTION: as the question, however a model wraps it", () => {
    expect(writtenQuestion("QUESTION: Where does it happen?")).toBe("Where does it happen?");
    expect(writtenQuestion("<think>It doesn't say.</think>\n**Question:** Which page\nis it about?")).toBe("Which page is it about?");
    expect(writtenQuestion('```\nquestion : "Who is it for?"\n```')).toBe("Who is it for?");
    expect(writtenQuestion("QUESTION:")).toBeNull();
    expect(writtenQuestion("Show the delivery date")).toBeNull();
    // Only at its start: a description may hold the word.
    expect(writtenQuestion("Open points.\nQuestion: who pays?")).toBeNull();
    expect(writtenQuestion(`QUESTION: ${"x".repeat(900)}`)).toHaveLength(600);
  });

  it("goes over the wire as a question in place of the text, with my earlier answers in the next request", () => {
    expect(titleSuggestionResponseSchema.parse({ title: "Show the delivery date" })).toEqual({ title: "Show the delivery date" });
    expect(titleSuggestionResponseSchema.parse({ question: "Where?" })).toEqual({ question: "Where?" });
    expect(descriptionImprovementResponseSchema.parse({ question: "Where?" })).toEqual({ question: "Where?" });
    expect(descriptionImprovementResponseSchema.safeParse({}).success).toBe(false);
    const asked = [{ question: "Where?", answer: " On the cart page. " }];
    expect(titleSuggestionRequestSchema.parse({ description: "It breaks.", asked })).toEqual({ description: "It breaks.", asked: [{ question: "Where?", answer: "On the cart page." }] });
    expect(descriptionImprovementRequestSchema.parse({ description: "It breaks." })).toEqual({ description: "It breaks." });
    expect(titleSuggestionRequestSchema.safeParse({ description: "It breaks.", asked: [...asked, ...asked, ...asked, ...asked] }).success).toBe(false);
  });
});
