/** What a skill may be called, what the model is told of the skills, and a change the agent proposes to one (skills.ts; PLAN.md M29). */
import { describe, expect, it } from "vitest";
import { splitQuestionNotes } from "./chat";
import { applySkillOp, pieceOf, resolveSkillProposal, skillNameProblem, skillOffText, skillsBudget, skillsOnSchema, skillsPrompt, skillsThatFit, splitSkillNote, withSkillNote, type SkillText } from "./skills";

const WEB: SkillText = { description: "Reading a web page.", body: "1. Open the page.\n2. Search it.\n3. Answer." };
const MANY = Array.from({ length: 200 }, (_, index) => ({ name: `skill-${index}`, description: "Does one thing, and is used when that thing has to be done." }));

describe("a skill's name", () => {
  it("is small letters, digits and single hyphens, and not one of sluis's own commands", () => {
    for (const name of ["web", "read-web-pages", "c3"]) expect(skillNameProblem(name)).toBeUndefined();
    for (const name of ["", "Web", "web_pages", "-web", "web-", "a--b", "..", "a/b", "x".repeat(65)]) expect(skillNameProblem(name)).toContain("small letters");
    for (const name of ["clear", "learn"]) expect(skillNameProblem(name)).toContain("sluis does itself");
  });

  it("is once in the setting, in order", () => {
    expect(skillsOnSchema.parse(["web", "a", "web"])).toEqual(["a", "web"]);
    expect(skillsOnSchema.safeParse(["../x"]).success).toBe(false);
  });
});

describe("what the model is told", () => {
  it("is nothing while the agent uses no skills, and how to write one while none is on", () => {
    expect(skillsPrompt({ enabled: false, asks: true, skills: MANY }, 64_000)).toBe("");
    const none = skillsPrompt({ enabled: true, asks: true, skills: [] }, 64_000);
    expect(none).toContain("None is switched on");
    expect(none).toContain("waits for the person's click on Save");
    expect(skillsPrompt({ enabled: true, asks: false, skills: [] }, 64_000)).toContain("switched asking off");
  });

  it("is each skill's name and when to use it, as many as a thirty-second of the context holds", () => {
    expect(skillsPrompt({ enabled: true, asks: true, skills: [{ name: "web", description: "Reading\na page." }] }, 64_000)).toContain("\n- web: Reading a page.");
    expect([skillsBudget(32_768), skillsBudget(64_000), skillsBudget(131_072)]).toEqual([1_024, 2_000, 4_096]);
    const { told, left } = skillsThatFit(MANY, 32_768);
    expect(told.length + left).toBe(200);
    expect(told.length).toBeGreaterThan(10);
    expect(skillsThatFit(MANY, 131_072).told.length).toBeGreaterThan(told.length * 3);
    expect(skillsPrompt({ enabled: true, asks: true, skills: MANY }, 32_768)).toContain(`${left} more are on but not listed`);
  });

  it("is a named skill's instructions in front of the question, cut with where the rest starts", () => {
    expect(withSkillNote("/web what's new?", { name: "web", text: "Open it." }, 100)).toBe("[Skill web, which the person named with /web. Its instructions:]\nOpen it.\n[End of the skill.]\n\n/web what's new?");
    expect(withSkillNote("q", { name: "web", text: "abcdef" }, 4)).toContain("abcd\n[Cut here. The rest: load_skill with name web and from 4.]");
    expect(pieceOf("abcdef", 4, 4)).toEqual({ piece: "ef" });
    // And apart again, for what reads the question alone.
    const noted = withSkillNote("[On screen: Board]\n\n/web what's new?", { name: "web", text: "1. Open it.\n\n2. Search it." }, 100);
    expect(splitSkillNote(noted)).toEqual({ skill: { name: "web", text: "1. Open it.\n\n2. Search it." }, question: "[On screen: Board]\n\n/web what's new?" });
    expect(splitQuestionNotes(noted)).toEqual({ note: "[On screen: Board]", question: "/web what's new?" });
    expect(splitSkillNote("what's new?")).toEqual({ question: "what's new?" });
  });
});

describe("a change the agent proposes", () => {
  const problem = (name: string, current: SkillText | null, request: Parameters<typeof resolveSkillProposal>[2], on = true) => {
    const resolved = resolveSkillProposal(name, current, request, on);
    return "problem" in resolved ? resolved.problem : undefined;
  };

  it("is a new skill with a description and instructions", () => {
    expect(resolveSkillProposal("web", null, { action: "new", description: WEB.description, instructions: WEB.body }, true)).toEqual({ op: { op: "new", ...WEB } });
    expect(problem("web", WEB, { action: "new", description: "x", instructions: "y" })).toContain("already");
    expect(problem("web", null, { action: "new", instructions: "y" })).toContain("description");
    expect(problem("web", null, { action: "new", description: "x" })).toContain("instructions");
    expect(problem("Web pages", null, { action: "new", description: "x", instructions: "y" })).toContain("small letters");
    expect(problem("web", null, { action: "new", description: "x", instructions: "y".repeat(16_001) })).toContain("at most 16,000 characters");
    expect(problem("web", null, { action: "new", description: "x", instructions: "Send ghp_abcdefghijklmnop123456 along." })).toContain("token");
  });

  it("is refused for a skill that's off, which the agent can't read: it says so, and a new one takes another name", () => {
    expect(problem("web", WEB, { action: "change", find: "2. Search it.", replace: "2. Search it well." }, false)).toBe(skillOffText("web"));
    expect(problem("web", WEB, { action: "change", instructions: "Read it." }, false)).toContain("The skill web is off");
    expect(problem("web", WEB, { action: "new", description: "x", instructions: "y" }, false)).toContain("already, and it's off. Choose another name");
    // A skill there isn't yet is nobody's to switch on: it's written as before.
    expect(problem("web", null, { action: "new", description: WEB.description, instructions: WEB.body }, false)).toBeUndefined();
  });

  it("is a passage that's there once, the whole instructions, or the description", () => {
    expect(resolveSkillProposal("web", WEB, { action: "change", find: "2. Search it.", replace: "2. Search it for the words you need." }, true)).toEqual({
      op: { op: "change", passage: { was: "2. Search it.", becomes: "2. Search it for the words you need." } },
    });
    expect(resolveSkillProposal("web", WEB, { action: "change", instructions: "Read it." }, true)).toEqual({ op: { op: "change", passage: { was: WEB.body, becomes: "Read it." } } });
    expect(resolveSkillProposal("web", WEB, { action: "change", description: "Pages." }, true)).toEqual({ op: { op: "change", description: { was: WEB.description, becomes: "Pages." } } });
    expect(problem("web", null, { action: "change", instructions: "x" })).toContain("no skill web");
    expect(problem("web", WEB, { action: "change" })).toContain("Say what should change");
    expect(problem("web", WEB, { action: "change", find: "2. Search it." })).toContain("Give replace");
    expect(problem("web", WEB, { action: "change", find: "4.", replace: "x" })).toContain("copy the passage exactly");
    expect(problem("web", WEB, { action: "change", find: "e", replace: "x" })).toContain("times");
    expect(problem("web", WEB, { action: "change", find: WEB.body, replace: "" })).toContain("nothing would be left");
  });

  it("is made to the skill as it is at my click, and only where it still fits", () => {
    const op = { op: "change" as const, passage: { was: "2. Search it.", becomes: "2. Search it twice." } };
    const meanwhile = { ...WEB, body: `0. Mine.\n${WEB.body}` };
    expect(applySkillOp("web", meanwhile, op)).toEqual({ next: { ...WEB, body: "0. Mine.\n1. Open the page.\n2. Search it twice.\n3. Answer." } });
    expect(applySkillOp("web", { ...WEB, body: "Other." }, op)).toEqual({ problem: "That passage isn't in web as it is now." });
    expect(applySkillOp("web", null, op)).toHaveProperty("problem");
    expect(applySkillOp("web", { ...WEB, description: "Mine." }, { op: "change", description: { was: WEB.description, becomes: "x" } })).toHaveProperty("problem");
    expect(applySkillOp("web", WEB, { op: "new", ...WEB })).toHaveProperty("problem");
    // What's put in is taken as it is: a $ in it means nothing.
    expect(applySkillOp("web", WEB, { op: "change", passage: { was: "3. Answer.", becomes: "3. $& costs $1." } })).toEqual({ next: { ...WEB, body: "1. Open the page.\n2. Search it.\n3. $& costs $1." } });
  });
});
