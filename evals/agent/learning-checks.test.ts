import { conversationSaid } from "@planner/core";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { casesAfter, checkProposals, learningCasesSchema, messagesOf, skillAfter } from "./learning-checks";
import { evalCaseSchema } from "./score";

const cases = learningCasesSchema.parse(parse(readFileSync(new URL("./learning.yaml", import.meta.url), "utf8")));

describe("the cases of eval:learning", () => {
  it("parse, have ids of their own, and start with what I said", () => {
    expect(new Set(cases.map((one) => one.id)).size).toBe(cases.length);
    for (const one of cases) expect([one.id, Object.keys(one.messages[0]!)]).toEqual([one.id, ["person"]]);
  });

  it("give the model what I said and what the agent did, and never what a call answered", () => {
    for (const one of cases) {
      const said = conversationSaid(messagesOf(one), 100_000);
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

describe("the question asked afterwards", () => {
  const byId = (id: string) => cases.find((one) => one.id === id)!;

  it("is asked without what was kept, and with it for each run that kept something", () => {
    const sentence = { kind: "memory" as const, name: "knowledge", words: "add: Bugs are SHOP's.", kept: { sentence: "Bugs are SHOP's." } };
    const after = casesAfter(byId("correction-shop-bugs"), [[sentence], [], [{ kind: "memory", name: "knowledge", words: "remove: " }]]);
    expect(after.map((one) => [one.id, one.given])).toEqual([
      ["correction-shop-bugs-without", undefined],
      ["correction-shop-bugs-with-1", { memories: { knowledge: ["Bugs are SHOP's."] } }],
    ]);
    // Cases as pnpm eval:agent reads them.
    expect(() => z.array(evalCaseSchema).parse(after)).not.toThrow();
    expect(casesAfter(byId("ordinary-question"), [[sentence]])).toEqual([]);
  });

  it("has a skill as the change leaves it, and none the api wouldn't keep", () => {
    const report = byId("skill-missed-a-step");
    const changed = skillAfter(report, "bug-report", { action: "change", find: "3. Name each one with its id.", replace: "3. Name each one with its id and who has it." });
    if ("problem" in changed) throw new Error(changed.problem);
    const [without, withIt] = casesAfter(report, [[{ kind: "skill", name: "bug-report", words: "change", kept: { skill: changed.next } }]]) as { given: { skills: { instructions: string }[] } }[];
    expect(without!.given.skills[0]!.instructions).not.toContain("who has it");
    expect(withIt!.given.skills[0]!.instructions).toContain("3. Name each one with its id and who has it.");
    expect(skillAfter(report, "bug-report", { action: "change", find: "A step it doesn't have.", replace: "x" })).toMatchObject({ problem: expect.stringContaining("isn't in bug-report") });
    expect(skillAfter(report, "bug-report", { action: "new", description: "Bugs.", instructions: "Count." })).toMatchObject({ problem: expect.stringContaining("already") });
  });
});
