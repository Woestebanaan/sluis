import { SETTINGS } from "@planner/core";
import { describe, expect, it } from "vitest";
import { isListSection, LIST_SECTIONS, partAnchor, partSearch, placeOf, sectionAnchor, sectionOf, SETTINGS_SECTIONS, settingsSearch } from "./settings-sections";
import { SETTING_IDS } from "./setting-rows";

describe("the Settings page's sections", () => {
  it("has the settings' sections first, in the menu's order, and then what isn't a setting", () => {
    expect(SETTINGS_SECTIONS.slice(0, LIST_SECTIONS.length)).toEqual([...LIST_SECTIONS]);
    expect(SETTINGS_SECTIONS.filter((key) => !isListSection(key))).toEqual(["secrets", "about", "reset"]);
  });

  it("has every setting in a section of the list, so its row is on the page that scrolls", () => {
    for (const id of SETTING_IDS) expect(isListSection(sectionOf(id)), id).toBe(true);
    // And each section of the list has a setting: none is an empty heading.
    const used = new Set<string>(Object.values(SETTINGS).map((setting) => setting.section));
    expect(LIST_SECTIONS.filter((key) => !used.has(key))).toEqual([]);
  });

  it("has the skills' and the MCP servers' settings in AI, whose parts they are, and says of each where it is", () => {
    // Core keeps them as groups of their own, for a new settings.jsonc and for Reset.
    expect(SETTINGS["skills.on"].section).toBe("skills");
    expect(SETTINGS["mcp.servers"].section).toBe("mcp");
    for (const id of SETTING_IDS.filter((one) => one.startsWith("skills.") || one.startsWith("mcp."))) expect(sectionOf(id), id).toBe("ai");
    expect(settingsSearch(sectionOf("skills.askBeforeSaving"), "skills.askBeforeSaving")).toEqual({ section: "ai", setting: "skills.askBeforeSaving" });
    expect(placeOf("skills.on")).toBe("AI, Skills");
    expect(placeOf("mcp.servers")).toBe("AI, MCP servers");
    expect(placeOf("ai.chat.model")).toBe("AI");
    expect(placeOf("jira.projects")).toBe("Connections");
    // Every setting's place is its section's name, or starts with it.
    for (const id of SETTING_IDS) expect(placeOf(id), id).toMatch(/^[A-Z]/);
  });

  it("names a part of a section in the address, after its section", () => {
    expect(partSearch("ai", "skills")).toEqual({ section: "ai", part: "skills" });
    expect(partSearch("connections", "jira")).toEqual({ part: "jira" });
  });

  it("names a section and a setting's row in the address, and nothing for the first section", () => {
    expect(settingsSearch("connections")).toEqual({});
    expect(settingsSearch("ai")).toEqual({ section: "ai" });
    expect(settingsSearch("connections", "jira.projects")).toEqual({ setting: "jira.projects" });
    expect(settingsSearch(sectionOf("ai.chat.model"), "ai.chat.model")).toEqual({ section: "ai", setting: "ai.chat.model" });
  });

  it("gives a part's place a name that starts with its section's, which is how the menu knows the section a part is in", () => {
    expect(sectionAnchor("connections")).toBe("settings-connections");
    expect(partAnchor("connections", "azure-devops")).toBe("settings-connections-azure-devops");
    expect(partAnchor("ai", "chat").startsWith(`${sectionAnchor("ai")}-`)).toBe(true);
    // No section's name starts another's, or a place of one would be taken for the other's.
    for (const one of LIST_SECTIONS) for (const other of LIST_SECTIONS) if (one !== other) expect(sectionAnchor(other).startsWith(`${sectionAnchor(one)}-`), `${one} in ${other}`).toBe(false);
  });
});
