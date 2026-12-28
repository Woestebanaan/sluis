/** Where a setting is written in settings.jsonc (PLAN.md M40, choice 3). */
import { describe, expect, it } from "vitest";
import { isInConnectionsList, settingAtFilePath, settingFilePath, settingFilePlaceWords, settingsFileOf } from "./settings-file-shape";
import { SETTINGS_TO_START as SETTINGS } from "./connection-settings";

describe("where a setting is written", () => {
  it("is inside the list of connections for a connection's own, and under mapping there for its mapping's", () => {
    expect(settingFilePath("connections.jira.address")).toEqual(["connections", "jira", "address"]);
    expect(settingFilePath("mapping.jira.storyPointsField")).toEqual(["connections", "jira", "mapping", "storyPointsField"]);
    expect(settingFilePath("connections.client-acme.readToken")).toEqual(["connections", "client-acme", "readToken"]);
    expect(settingFilePlaceWords("mapping.azureDevOps.boards")).toBe('"connections" › "azureDevOps" › "mapping" › "boards"');
  });

  it("is a line of its own for every other setting, and for what isn't a whole id", () => {
    for (const id of ["ai.chat.model", "planning.dayCount", "terminals.pods", "connections.jira", "connections", "connections.jira.mapping", "mapping.jira.a.b", "jira.address"]) {
      expect(settingFilePath(id), id).toEqual([id]);
      expect(isInConnectionsList(id), id).toBe(false);
    }
  });

  it("reads back to the same id, for every setting of a connection there is", () => {
    const inside = Object.keys(SETTINGS).filter(isInConnectionsList);
    expect(inside.length).toBeGreaterThan(30);
    expect(Object.keys(SETTINGS).filter((id) => /^(connections|mapping)\./.test(id))).toEqual(inside);
    for (const id of inside) expect(settingAtFilePath(settingFilePath(id)), id).toBe(id);
  });

  it("says which places hold more, and which are nothing", () => {
    expect(settingAtFilePath(["connections"])).toBe("deeper");
    expect(settingAtFilePath(["connections", "jira"])).toBe("deeper");
    expect(settingAtFilePath(["connections", "jira", "mapping"])).toBe("deeper");
    expect(settingAtFilePath(["ai.chat.model"])).toBeUndefined();
    expect(settingAtFilePath(["connections", "a.b"])).toBeUndefined();
    expect(settingAtFilePath(["connections", "jira", "address", "deeper"])).toBeUndefined();
    expect(settingAtFilePath(["connections", "jira", "mapping", "kinds", "Story"])).toBeUndefined();
  });

  it("lays lines by id out as the file has them", () => {
    expect(settingsFileOf({ "planning.days": "working", "connections.jira.address": "https://a.example", "mapping.jira.boards": [12], "connections.github.projects": ["acme/1"] })).toEqual({
      "planning.days": "working",
      connections: { jira: { address: "https://a.example", mapping: { boards: [12] } }, github: { projects: ["acme/1"] } },
    });
  });
});
