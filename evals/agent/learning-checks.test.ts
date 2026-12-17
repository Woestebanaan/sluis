import { conversationSaid } from "@planner/core";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { checkProposals, learningCasesSchema, messagesOf } from "./learning-checks";

const cases = learningCasesSchema.parse(parse(readFileSync(new URL("./learning.yaml", import.meta.url), "utf8")));

describe("the cases of eval:learning", () => {
  it("parse, have ids of their own, and start with what I said", () => {
    expect(new Set(cases.map((one) => one.id)).size).toBe(cases.length);
    for (const one of cases) expect([one.id, Object.keys(one.messages[0]!)]).toEqual([one.id, ["person"]]);
  });

  it("give the model what I said and what the agent did, and never what a call answered", () => {
    for (const one of cases) {
      const said = conversationSaid(messagesOf(one), { lookedTo: null, maxChars: 100_000 });
      expect(said).toMatch(/^The person: /);
      expect(said).not.toContain("xxxxx");
    }
  });
});

describe("what a look back proposed, checked", () => {
  const memory = { kind: "memory" as const, name: "knowledge", words: "Use ?format=3 for the weather." };
  const skill = { kind: "skill" as const, name: "weather", words: "Open wttr.in with ?format=3." };

  it("passes nothing when nothing was to be kept, and nothing that names what it shouldn't", () => {
    expect(checkProposals([], { nothing: true, mentionsNone: [] })).toEqual({ ok: true });
    expect(checkProposals([memory], { nothing: true, mentionsNone: [] }).ok).toBe(false);
    expect(checkProposals([memory], { kind: "any", mentionsAny: ["format=3"], mentionsNone: ["weather"] }).ok).toBe(false);
  });

  it("wants the kind, the skill and the words it names", () => {
    expect(checkProposals([memory, skill], { kind: "skill", mentionsAny: ["FORMAT=3"], mentionsNone: [], skill: "weather" })).toEqual({ ok: true });
    expect(checkProposals([memory], { kind: "skill", mentionsAny: ["format=3"], mentionsNone: [] }).ok).toBe(false);
    expect(checkProposals([skill], { kind: "any", mentionsAny: ["utrecht"], mentionsNone: [] }).ok).toBe(false);
  });
});
