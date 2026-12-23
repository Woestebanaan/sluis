/**
 * The tools as the Settings page has them (PLAN.md milestones 24 and 28): the order its
 * Connections and Mapping list them in, which the start page's "Connect …" rows follow, and
 * whether none is connected yet. Made from every tool there is, so one that's added is in both.
 */
import { connectedTools, OFFERED_SOURCES, SETTING_PARTS, SOURCE_SLOT, type SettingsValues, type Source } from "@planner/core";

const PARTS: readonly string[] = Object.keys(SETTING_PARTS.connections);

/** Every tool, in the order of the Connections' parts (core's SETTING_PARTS). */
export const TOOLS_IN_SETTINGS: readonly Source[] = [...OFFERED_SOURCES].sort((a, b) => PARTS.indexOf(SOURCE_SLOT[a]) - PARTS.indexOf(SOURCE_SLOT[b]));

/** A new installation: no tool is connected, so there's nothing to read. */
export const nothingConnected = (values: SettingsValues): boolean => Object.values(connectedTools(values)).every((connection) => connection === null);
