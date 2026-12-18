import { describe, expect, it } from "vitest";
import { cleanDescription, cleanTitle, descriptionImprovementRequestSchema, IMPROVE_DESCRIPTION_LIMIT, newDescriptionRequestSchema, newDescriptionText, TITLE_LIMIT, titleSuggestionRequestSchema } from "./writing";

describe("cleanTitle", () => {
  it("keeps a plain answer as it is", () => {
    expect(cleanTitle("Show saved cards at checkout")).toBe("Show saved cards at checkout");
  });

  it("takes off what a model wraps a title in", () => {
    expect(cleanTitle('Title: "Show saved cards at checkout."')).toBe("Show saved cards at checkout");
    expect(cleanTitle("**Show saved cards at checkout**")).toBe("Show saved cards at checkout");
    expect(cleanTitle("# Show saved cards at checkout")).toBe("Show saved cards at checkout");
    expect(cleanTitle("“Toon opgeslagen kaarten bij het afrekenen”")).toBe("Toon opgeslagen kaarten bij het afrekenen");
    expect(cleanTitle("<think>The description is about cards.</think>\n\nShow saved cards")).toBe("Show saved cards");
  });

  it("takes the first line with words, and one spacing", () => {
    expect(cleanTitle("\n\n  Show saved   cards\nat checkout\n")).toBe("Show saved cards");
    expect(cleanTitle("---\nShow saved cards")).toBe("Show saved cards");
  });

  it("keeps an ellipsis and a version number's dot", () => {
    expect(cleanTitle("Upgrade the payment SDK to 5.")).toBe("Upgrade the payment SDK to 5.");
    expect(cleanTitle("Wait for it...")).toBe("Wait for it...");
  });

  it("is empty when nothing's left", () => {
    expect(cleanTitle("")).toBe("");
    expect(cleanTitle('""')).toBe("");
  });

  it("cuts a long one at a word, within what the tools take", () => {
    const title = cleanTitle(`${"word ".repeat(80)}end`);
    expect(title.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(title.endsWith("word…")).toBe(true);
  });
});

describe("titleSuggestionRequestSchema", () => {
  it("needs a description with words in it", () => {
    expect(titleSuggestionRequestSchema.safeParse({ description: "   " }).success).toBe(false);
    expect(titleSuggestionRequestSchema.parse({ description: " Pay with a saved card. " })).toEqual({ description: "Pay with a saved card." });
  });
});

describe("cleanDescription", () => {
  const text = "Customers pick a saved card at checkout.\n\n- Show the last four digits\n- Remember the last one used";

  it("keeps Markdown as it is", () => {
    expect(cleanDescription(text)).toBe(text);
    expect(cleanDescription(`\n${text}\n\n`)).toBe(text);
  });

  it("takes off a fence around all of it, a line announcing it and thinking out loud", () => {
    expect(cleanDescription(`\`\`\`markdown\n${text}\n\`\`\``)).toBe(text);
    expect(cleanDescription(`\`\`\`\n${text}\n\`\`\``)).toBe(text);
    expect(cleanDescription(`Here is the improved description:\n\n${text}`)).toBe(text);
    expect(cleanDescription(`<think>Fix the grammar.</think>\n${text}`)).toBe(text);
  });

  it("keeps a code block that's only part of it", () => {
    const withCode = "Run this:\n\n```sh\npnpm sync:verify\n```";
    expect(cleanDescription(withCode)).toBe(withCode);
  });

  it("is empty when nothing's left", () => {
    expect(cleanDescription("```\n\n```")).toBe("");
    expect(cleanDescription("  ")).toBe("");
  });
});

describe("descriptionImprovementRequestSchema", () => {
  it("needs a description, and not too long a one", () => {
    expect(descriptionImprovementRequestSchema.safeParse({ description: " " }).success).toBe(false);
    expect(descriptionImprovementRequestSchema.safeParse({ description: "x".repeat(IMPROVE_DESCRIPTION_LIMIT + 1) }).success).toBe(false);
    expect(descriptionImprovementRequestSchema.parse({ description: "teh card " })).toEqual({ description: "teh card" });
  });
});

describe("newDescriptionRequestSchema", () => {
  const NOTHING = "Write the title first, or a few notes in the description: the agent writes the description from them.";
  const problem = (body: unknown) => newDescriptionRequestSchema.safeParse(body).error?.issues[0]?.message;

  it("takes the title, the notes or both, trimmed", () => {
    expect(newDescriptionRequestSchema.parse({ title: "  Saved cards at checkout ", notes: "\n teh cards \n" })).toEqual({ title: "Saved cards at checkout", notes: "teh cards" });
    expect(newDescriptionRequestSchema.parse({ title: "Saved cards", notes: "" })).toEqual({ title: "Saved cards", notes: "" });
    expect(newDescriptionRequestSchema.parse({ title: " ", notes: "teh cards" })).toEqual({ title: "", notes: "teh cards" });
    const asked = [{ question: "Which page?", answer: "Checkout." }];
    expect(newDescriptionRequestSchema.parse({ title: "Saved cards", notes: "", asked })).toEqual({ title: "Saved cards", notes: "", asked });
  });

  it("says in words that it needs one of them, and what's too long", () => {
    expect(problem({ title: "", notes: "" })).toBe(NOTHING);
    expect(problem({ title: "  ", notes: "\n\t" })).toBe(NOTHING);
    expect(problem({ title: "x".repeat(TITLE_LIMIT + 1), notes: "" })).toBe(`A title is at most ${TITLE_LIMIT} characters.`);
    expect(problem({ title: "Saved cards", notes: "x".repeat(IMPROVE_DESCRIPTION_LIMIT + 1) })).toBe(
      "What's in the description is too long to write it from in one go (over 6,000 characters). Shorten it, or write the description yourself.",
    );
    // Both are needed in the body, even empty, and nothing else.
    expect(newDescriptionRequestSchema.safeParse({ title: "Saved cards" }).success).toBe(false);
    expect(newDescriptionRequestSchema.safeParse({ notes: "teh cards" }).success).toBe(false);
    expect(newDescriptionRequestSchema.safeParse({ title: "Saved cards", notes: "", description: "x" }).success).toBe(false);
  });
});

describe("newDescriptionText", () => {
  it("is the title after Title:, and the notes under Notes:, with an empty line between", () => {
    expect(newDescriptionText({ title: "Saved cards at checkout", notes: "teh cards\n- Visa" })).toBe("Title: Saved cards at checkout\n\nNotes:\nteh cards\n- Visa");
  });

  it("leaves out the part that's empty", () => {
    expect(newDescriptionText({ title: "Saved cards at checkout", notes: "" })).toBe("Title: Saved cards at checkout");
    expect(newDescriptionText({ title: "", notes: "teh cards" })).toBe("Notes:\nteh cards");
  });
});
