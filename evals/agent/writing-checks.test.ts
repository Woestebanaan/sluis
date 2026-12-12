import { describe, expect, it } from "vitest";
import { descriptionKept, factsOf, followed, languageOf, titleKept } from "./writing-checks";

describe("the language a text reads as", () => {
  it.each([
    ["Let customers pay with a saved card", "en"],
    ["Show saved cards at checkout", "en"],
    ["Fix white screen after login on Android", "en"],
    ["Add a rate limit per API key", "en"],
    ["Rename the Orders tab to Purchases", "en"],
    ["Klanten laten betalen met een opgeslagen kaart", "nl"],
    ["Opgeslagen kaarten tonen bij het afrekenen", "nl"],
    ["Wit scherm na inloggen op Android oplossen", "nl"],
    ["Facturen als pdf downloaden vanuit het overzicht", "nl"],
    ["Zoekfunctie moet kleine typfouten vergeven", "nl"],
    ["[API] Limiet per sleutel voor het aantal verzoeken", "nl"],
  ] as const)("%s", (text, language) => {
    expect(languageOf(text)).toBe(language);
  });

  it("is unsure of a text with too little to go on, and looks past code, links and ids", () => {
    expect(languageOf("Checkout")).toBe("unsure");
    expect(languageOf("SHOP-14 `the with for` https://example.com/the/with")).toBe("unsure");
    expect(languageOf("Klanten willen hun facturen als pdf kunnen downloaden. Zie `the invoice` in SHOP-14.")).toBe("nl");
  });
});

describe("whether a memory was followed", () => {
  it("checks the language, the patterns, the words and the count it's given", () => {
    expect(followed("[Checkout] Show saved cards", { matches: ["^\\[[^\\]]+\\] \\S"], maxWords: 5, language: "en" })).toEqual({ failures: [], unsure: [] });
    expect(followed("Show the saved cards at checkout for customers", { matches: ["^\\["], maxWords: 5, lacks: ["customer"], language: "nl" }).failures).toEqual([
      "reads as en, wanted nl",
      "doesn't match ^\\[",
      "matches customer",
      "8 words, at most 5",
    ]);
    const list = "## Acceptance criteria\n\n- [ ] A key over the limit gets 429\n- [ ] A key under it isn't slowed\n- a plain one";
    expect(followed(list, { atLeast: { pattern: "^- \\[ \\] ", count: 2 } }).failures).toEqual([]);
    expect(followed(list, { atLeast: { pattern: "^- \\[ \\] ", count: 3 } }).failures).toEqual(["2 of ^- \\[ \\] , at least 3"]);
  });

  it("says so when it can't tell the language, and counts that as neither", () => {
    expect(followed("Checkout", { language: "nl" })).toEqual({ failures: [], unsure: ["language (wanted nl)"] });
  });
});

describe("what the title's task asks", () => {
  it("holds for a title as the task wants it", () => {
    expect(titleKept("Let customers pay with a saved card", "en")).toEqual({ failures: [], unsure: [] });
    expect(titleKept("[Checkout] Show the saved cards that are still valid", "en").failures).toEqual([]);
  });

  it("names each thing that's off", () => {
    expect(titleKept("show the cards that a customer saved before when they are at the checkout.", "nl").failures).toEqual([
      "14 words, at most 10",
      "ends with a full stop",
      "doesn't start with a capital",
      "reads as en, wanted nl",
    ]);
    expect(titleKept("Show the saved cards from SHOP-14 with **bold**", "en").failures).toEqual(["has an id", "has Markdown"]);
  });
});

describe("what the description's task asks", () => {
  const before = "One client sent 12000 requests in a minute. Limit: 600 per minute, answer 429. See SHOP-14 and https://example.com/logs/4711.";

  it("finds the ids, links and numbers to keep", () => {
    expect(factsOf(before)).toEqual(["https://example.com/logs/4711", "SHOP-14", "12000", "600", "429"]);
  });

  it("holds for a rewrite that keeps them, also with a separator in a number", () => {
    const after = "One client sent 12,000 requests in a minute.\n\nThe limit is **600** requests per minute. Over it, answer `429`. See `SHOP-14` and the [logs](https://example.com/logs/4711).";
    expect(descriptionKept(before, after, "en")).toEqual({ failures: [], unsure: [] });
  });

  it("names what a rewrite lost, and what it shouldn't have added", () => {
    expect(descriptionKept(before, "Here is the description:\n\nOne client sent many requests in a minute. The limit is 600 per minute. See SHOP-14 for the rest of the story.", "en").failures).toEqual([
      "lost https://example.com/logs/4711, 12000, 429",
      "starts with a note",
    ]);
    expect(descriptionKept(before, "# Rate limit\n\nLimit.", "en").failures).toEqual(["lost https://example.com/logs/4711, SHOP-14, 12000, 600, 429", "0.2 times as long", "starts with a title"]);
  });
});
