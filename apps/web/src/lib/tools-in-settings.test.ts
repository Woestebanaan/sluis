import { resolveSettings, SETTINGS } from "@planner/core";
import { describe, expect, it } from "vitest";
import { nothingConnected, TOOLS_IN_SETTINGS } from "./tools-in-settings";

describe("the tools as Settings has them", () => {
  it("lists every tool in the order of the Connections' parts", () => {
    expect(TOOLS_IN_SETTINGS).toEqual(["azure-devops", "github", "jira"]);
  });

  it("says nothing is connected until one tool is", () => {
    const { values } = resolveSettings(SETTINGS, {});
    expect(nothingConnected(values)).toBe(true);
    expect(nothingConnected({ ...values, "connections.github.projects": ["acme/1"] })).toBe(false);
  });
});
