/**
 * The Settings page's sections and where each is (PLAN.md milestone 28): their order in the
 * page's menu, which of them hold settings, the address of a section and of a setting's row,
 * and the places in the page the menu brings into view and follows while it scrolls. Here,
 * apart from the page, so a section's own file can use them without importing the page.
 *
 * Skills and MCP servers are parts of AI (since 2026-12-18; they were sections of their own).
 * Core's list still keeps their settings as groups of their own, which a new settings.jsonc and
 * Reset go by, so here a setting of either is in AI, and its place is said with both names.
 */
import { SETTING_SECTION_LABELS, SETTINGS, type SettingId } from "@planner/core";

/**
 * The sections, in the menu's order: first the ones that hold settings, which are lines of
 * settings.jsonc and show as one list to scroll; then, under a line in the menu, what isn't a
 * setting, each on its own. The first shows when the address names none.
 */
export const SETTINGS_SECTIONS = ["connections", "mapping", "ai", "terminals", "planning", "notifications", "jobs", "secrets", "about", "reset"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The sections that hold settings. */
export const LIST_SECTIONS = ["connections", "mapping", "ai", "terminals", "planning", "notifications", "jobs"] as const satisfies readonly SettingsSection[];
export const isListSection = (key: SettingsSection): boolean => (LIST_SECTIONS as readonly SettingsSection[]).includes(key);

/** The address of a section, and of a setting's row in it: no `?section=` for the first, which shows by itself. */
export const settingsSearch = (key: SettingsSection, setting?: SettingId): { section?: SettingsSection; setting?: SettingId } => ({
  ...(key === SETTINGS_SECTIONS[0] ? {} : { section: key }),
  ...(setting ? { setting } : {}),
});

/** The address of a part of a section: Skills under AI. A part that isn't there shows its section's top. */
export const partSearch = (key: SettingsSection, part: string): { section?: SettingsSection; part: string } => ({ ...settingsSearch(key), part });

/** Whether a group of settings is a part of AI on the page. */
const inAi = (group: string): group is "skills" | "mcp" => group === "skills" || group === "mcp";

/** The section a setting's row is in. */
export const sectionOf = (id: SettingId): SettingsSection => {
  const group = SETTINGS[id].section;
  return inAi(group) ? "ai" : group;
};

/** Where a setting is, in words: its section, and with it the part of AI it's in. "AI, MCP servers". */
export const placeOf = (id: SettingId): string => {
  const group = SETTINGS[id].section;
  return inAi(group) ? `${SETTING_SECTION_LABELS.ai}, ${SETTING_SECTION_LABELS[group]}` : SETTING_SECTION_LABELS[group];
};

/** Where a section is in the page, and a part of one (a tool's settings, a model's). */
export const sectionAnchor = (section: string): string => `settings-${section}`;
export const partAnchor = (section: string, part: string): string => `settings-${section}-${part}`;
/** The attribute on every such place. */
export const ANCHOR = "data-settings-anchor";
