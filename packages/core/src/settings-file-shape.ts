/**
 * Where a setting is written in settings.jsonc (PLAN.md M40, choice 3: "One list"). Most are a
 * line of their own, `"area.name": value`. A connection's are inside the one list of
 * connections, under the connection's name, and its mapping's under `mapping` there:
 *
 *   "connections": { "jira": { "address": "…", "mapping": { "storyPointsField": "…" } } }
 *
 * is `connections.jira.address` and `mapping.jira.storyPointsField`. Only the file is written
 * so: a setting keeps its id, which is its place in the list with dots, and everything that goes
 * by an id (the page's rows, what waits for a yes, which secret is for what) goes on as it did.
 * The lines as they were written before are still read (the store says so, and moves them).
 * Pure: the store's file.ts does the reading and the writing by this.
 */

/** The file's one key that holds settings inside it. */
export const CONNECTIONS_KEY = "connections";
/** Inside a connection, the key its mapping's settings are under. No setting of a connection is called this. */
const MAPPING_KEY = "mapping";

/** A connection's name or a setting's own, as part of an id: no dot in it, so an id reads one way. */
const isPart = (text: string | undefined): text is string => text !== undefined && text !== "" && !text.includes(".");

/**
 * Where a setting is written: one key for a line of its own, more for one inside the list of
 * connections. An id that isn't of a connection or a mapping, or doesn't have its three parts,
 * is a line of its own.
 */
export function settingFilePath(id: string): readonly string[] {
  const [section, name, field, more] = id.split(".");
  if (more !== undefined || !isPart(name) || !isPart(field)) return [id];
  if (section === "connections" && field !== MAPPING_KEY) return [CONNECTIONS_KEY, name, field];
  if (section === "mapping") return [CONNECTIONS_KEY, name, MAPPING_KEY, field];
  return [id];
}

/** Whether a setting is written inside the list of connections. */
export const isInConnectionsList = (id: string): boolean => settingFilePath(id).length > 1;

/**
 * What's at a place inside the list: the id of the setting written there, or "deeper" for a
 * place that holds more of them (the list, a connection, a connection's mapping). Undefined for
 * a place that's neither: outside the list, or a key with a dot in it.
 */
export function settingAtFilePath(path: readonly string[]): string | "deeper" | undefined {
  const [root, name, field, inner, more] = path;
  if (root !== CONNECTIONS_KEY) return undefined;
  if (name === undefined) return "deeper";
  if (!isPart(name)) return undefined;
  if (field === undefined) return "deeper";
  if (!isPart(field)) return undefined;
  if (field !== MAPPING_KEY) return inner === undefined ? `connections.${name}.${field}` : undefined;
  if (inner === undefined) return "deeper";
  return isPart(inner) && more === undefined ? `mapping.${name}.${inner}` : undefined;
}

/** How the file's reader and writer are told this (packages/settings/src/file.ts, `Nesting`). */
export const SETTINGS_FILE_SHAPE = { roots: [CONNECTIONS_KEY], pathOf: settingFilePath, at: settingAtFilePath } as const;

/** A setting's place in the file in words, for one inside the list: `"connections" › "jira" › "address"`. */
export const settingFilePlaceWords = (id: string): string => settingFilePath(id).map((key) => JSON.stringify(key)).join(" › ");

/**
 * Lines by id as the file has them: each at its place, a connection's inside the list of
 * connections. What a test writes for a file, as an editor would have written it.
 */
export function settingsFileOf(lines: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const file: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(lines)) {
    const path = settingFilePath(id);
    const holder = path.slice(0, -1).reduce((inside, key) => (inside[key] ??= {}) as Record<string, unknown>, file);
    holder[path.at(-1) ?? id] = value;
  }
  return file;
}
