import { describe, expect, it } from "vitest";
import { agentCommand, offersFor, skillNamedIn } from "./agent-commands";

describe("agentCommand", () => {
  it("knows /clear, however it's typed", () => {
    expect(agentCommand("/clear")).toBe("clear");
    expect(agentCommand("  /Clear\n")).toBe("clear");
    expect(agentCommand("/learn")).toBe("learn");
  });

  it("leaves a question that only mentions it, or another word, for the agent", () => {
    for (const text of ["", "/", "clear", "/clearance", "/clear the sprint of SHOP-14", "/learn this: sprints run two weeks", "What does /clear do?"]) expect(agentCommand(text)).toBeNull();
  });
});

describe("what a message can start with (PLAN.md M29)", () => {
  const SKILLS = [{ name: "bug-report", words: "How a report on bugs is made." }, { name: "clean-up", words: "Closing old items." }];
  const names = (text: string) => offersFor(text, SKILLS).map((offer) => offer.name);

  it("is offered while I type its first word, and not after", () => {
    expect(names("/")).toEqual(["clear", "learn", "bug-report", "clean-up"]);
    expect(names("/CL")).toEqual(["clear", "clean-up"]);
    expect(names("/b")).toEqual(["bug-report"]);
    for (const text of ["", "/bug-report", "/bug-report ", "/bug-report for SHOP", "a /b", "/x", "/clear\n"]) expect([text, names(text)]).toEqual([text, []]);
  });

  it("names a skill when the first word is one, whatever comes after it", () => {
    const known = SKILLS.map((skill) => skill.name);
    expect(skillNamedIn("/bug-report", known)).toBe("bug-report");
    expect(skillNamedIn("  /Bug-Report for SHOP\nplease", known)).toBe("bug-report");
    for (const text of ["bug-report", "use /bug-report", "/bug-reports", "/bug-report/x", "/clear", "/"]) expect([text, skillNamedIn(text, known)]).toEqual([text, null]);
  });
});
