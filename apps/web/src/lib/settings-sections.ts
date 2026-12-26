/**
 * The Settings page's sections and where each is (PLAN.md milestone 28): their order in the
 * page's menu, which of them hold settings, the address of a section and of a setting's row,
 * and the places in the page the menu brings into view and follows while it scrolls. Here,
 * apart from the page, so a section's own file can use them without importing the page.
 *
 * Skills and MCP servers are under AI (since 2026-12-18; they were sections of their own): a
 * heading each in AI's list, as Memories is. The sections that hold settings and their parts
 * are core's (SETTING_SECTIONS, SETTING_PARTS), read from the settings' ids (M36), so the page,
 * the command bar and settings.jsonc's headings say one thing. Connections' and Mapping's parts
 * are the connections there are, each by its name and called what it's called (M40).
 */
import { isConnectionsSection, SETTING_PARTS, SETTING_SECTIONS, settingSection, type ConnectionRef, type SettingId, type SettingSection } from "@planner/core";

/**
 * The sections, in the menu's order: first the ones that hold settings, which are lines of
 * settings.jsonc and show as one list to scroll; then, under a line in the menu, what isn't a
 * setting, each on its own. The first shows when the address names none.
 */
export const SETTINGS_SECTIONS = [...SETTING_SECTIONS, "variables", "secrets", "about"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The sections that hold settings: each setting's id starts with one. */
export const LIST_SECTIONS: readonly SettingSection[] = SETTING_SECTIONS;
export const isListSection = (key: SettingsSection): key is SettingSection => (LIST_SECTIONS as readonly SettingsSection[]).includes(key);

/**
 * A section's parts, in the page's order, each by its key (the second part of the ids in it)
 * with its title. Connections' and Mapping's are the connections handed in. None for one that
 * holds no settings.
 */
export function partsOf(key: SettingsSection, connections: readonly ConnectionRef[]): { key: string; label: string }[] {
  if (!isListSection(key)) return [];
  if (isConnectionsSection(key)) return connections.map((connection) => ({ key: connection.name, label: connection.title }));
  return Object.entries(SETTING_PARTS[key]).map(([part, label]) => ({ key: part, label }));
}

/** The address of a section, and of a setting's row in it: no `?section=` for the first, which shows by itself. */
export const settingsSearch = (key: SettingsSection, setting?: SettingId): { section?: SettingsSection; setting?: SettingId } => ({
  ...(key === SETTINGS_SECTIONS[0] ? {} : { section: key }),
  ...(setting ? { setting } : {}),
});

/** The address of a part of a section, which is a heading in it: Skills under AI. A part that isn't there shows its section's top. */
export const partSearch = (key: SettingsSection, part: string): { section?: SettingsSection; part: string } => ({ ...settingsSearch(key), part });

/** The section a setting's row is in. */
export const sectionOf = (id: SettingId): SettingsSection => settingSection(id);

/** Where a section is in the page, and a part of one (a tool's settings, a model's). */
export const sectionAnchor = (section: string): string => `settings-${section}`;
export const partAnchor = (section: string, part: string): string => `settings-${section}-${part}`;
/** The attribute on every such place. */
export const ANCHOR = "data-settings-anchor";
