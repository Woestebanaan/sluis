import { describe, expect, it } from "vitest";
import { agentCommand } from "./agent-commands";

describe("agentCommand", () => {
  it("knows /clear, however it's typed", () => {
    expect(agentCommand("/clear")).toBe("clear");
    expect(agentCommand("  /Clear\n")).toBe("clear");
  });

  it("leaves a question that only mentions it, or another word, for the agent", () => {
    for (const text of ["", "/", "clear", "/clearance", "/clear the sprint of SHOP-14", "What does /clear do?"]) expect(agentCommand(text)).toBeNull();
  });
});
