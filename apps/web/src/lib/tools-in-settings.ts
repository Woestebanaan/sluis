/**
 * The tools as the Settings page has them (PLAN.md milestones 24 and 28): the order its
 * Connections and Mapping list them in, which the start page's "Connect …" rows follow, and
 * whether none is connected yet. Made from every tool there is, so one that's added is in both.
 */
import { connectedTools, OFFERED_SOURCES, OWN_CONNECTIONS, type SettingsValues, type Source } from "@planner/core";

/** Every tool, in the order the settings list a new sluis's connections in (core's OWN_CONNECTIONS). */
export const TOOLS_IN_SETTINGS: readonly Source[] = OWN_CONNECTIONS.map((connection) => connection.tool).filter((tool) => OFFERED_SOURCES.includes(tool));

/** A new installation: no tool is connected, so there's nothing to read. */
export const nothingConnected = (values: SettingsValues): boolean => Object.values(connectedTools(values)).every((connection) => connection === null);
