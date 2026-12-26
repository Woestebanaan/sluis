import { OWN_CONNECTIONS, settingSection, SETTINGS_TO_START, type SettingId } from "@planner/core";
import { describe, expect, it } from "vitest";
import { isListSection, LIST_SECTIONS, partAnchor, partSearch, partsOf, sectionAnchor, sectionOf, SETTINGS_SECTIONS, settingsSearch } from "./settings-sections";

/** Every setting of a new sluis: each tool's connection under its own name. */
const SETTING_IDS = Object.keys(SETTINGS_TO_START) as SettingId[];

describe("the Settings page's sections", () => {
  it("has the settings' sections first, in the menu's order, and then what isn't a setting", () => {
    expect(SETTINGS_SECTIONS.slice(0, LIST_SECTIONS.length)).toEqual([...LIST_SECTIONS]);
    expect(SETTINGS_SECTIONS.filter((key) => !isListSection(key))).toEqual(["variables", "secrets", "about"]);
  });

  it("has every setting in a section of the list, so its row is on the page that scrolls", () => {
    for (const id of SETTING_IDS) expect(isListSection(sectionOf(id)), id).toBe(true);
    // And each section of the list has a setting: none is an empty heading.
    const used = new Set<string>(SETTING_IDS.map((id) => settingSection(id)));
    expect(LIST_SECTIONS.filter((key) => !used.has(key))).toEqual([]);
  });

  it("has the skills' and the MCP servers' settings in AI, which they're under on the page", () => {
    expect(sectionOf("ai.mcp.servers")).toBe("ai");
    expect(settingsSearch(sectionOf("ai.skills.askBeforeSaving"), "ai.skills.askBeforeSaving")).toEqual({ section: "ai", setting: "ai.skills.askBeforeSaving" });
  });

  it("has a section's parts as the ids name them, in the page's order, and none for what holds no settings (M36)", () => {
    expect(partsOf("ai", OWN_CONNECTIONS).map(({ label }) => label)).toEqual(["Chat model", "Memories", "Skills", "MCP servers", "Duplicate detection"]);
    expect([partsOf("planning", OWN_CONNECTIONS), partsOf("secrets", OWN_CONNECTIONS)]).toEqual([[], []]);
  });

  it("has the connections there are as Connections' parts and Mapping's, each by its name and called what it's called (M40)", () => {
    expect(partsOf("connections", OWN_CONNECTIONS)).toEqual([
      { key: "azureDevOps", label: "Azure DevOps" },
      { key: "github", label: "GitHub" },
      { key: "jira", label: "Jira" },
    ]);
    const work = { name: "work", tool: "jira", title: "Work's Jira" } as const;
    expect(partsOf("mapping", [work])).toEqual([{ key: "work", label: "Work's Jira" }]);
    expect(partsOf("connections", [])).toEqual([]);
  });

  it("names a part of a section in the address, after its section", () => {
    expect(partSearch("ai", "skills")).toEqual({ section: "ai", part: "skills" });
    expect(partSearch("connections", "jira")).toEqual({ part: "jira" });
  });

  it("names a section and a setting's row in the address, and nothing for the first section", () => {
    expect(settingsSearch("connections")).toEqual({});
    expect(settingsSearch("ai")).toEqual({ section: "ai" });
    expect(settingsSearch("connections", "connections.jira.projects")).toEqual({ setting: "connections.jira.projects" });
    expect(settingsSearch(sectionOf("ai.chat.model"), "ai.chat.model")).toEqual({ section: "ai", setting: "ai.chat.model" });
  });

  it("gives a part's place a name that starts with its section's, which is how the menu knows the section a part is in", () => {
    expect(sectionAnchor("connections")).toBe("settings-connections");
    expect(partAnchor("connections", "azureDevOps")).toBe("settings-connections-azureDevOps");
    expect(partAnchor("ai", "chat").startsWith(`${sectionAnchor("ai")}-`)).toBe(true);
    // No section's name starts another's, or a place of one would be taken for the other's.
    for (const one of LIST_SECTIONS) for (const other of LIST_SECTIONS) if (one !== other) expect(sectionAnchor(other).startsWith(`${sectionAnchor(one)}-`), `${one} in ${other}`).toBe(false);
  });
});
