/**
 * What the Settings page's rows are made from (PLAN.md milestone 28): the list of settings
 * (core's settings-list.ts) and what the api says of settings.jsonc (GET /api/settings). One
 * setting as a row shows it, which control a setting gets by what it is, a value in words, what
 * Reset goes back to, what "Put it back" sends, and what the page lists as changed, as waiting
 * for my yes, and as wrong in the file. Pure: the hooks are in queries.ts, the rows in
 * components/setting-row.tsx.
 *
 * Which settings there are follows from the connections the api says there are (M40; core's
 * connection-settings.ts): `listOf` gives them for a reading, and whatever goes by a setting's
 * declaration takes that list.
 */
import {
  connectionLineOf,
  connectionNameOf,
  FIELD_AGENT_CALLS,
  DEFAULT_SETTINGS,
  listWords,
  sameValue,
  secretNameOf,
  settingFilePath,
  SETTINGS_TO_START,
  settingSection,
  settingsFor,
  settingsJsonSchema,
  SYNC_EVERY_MINUTES,
  type ConnectionRef,
  type DayCount,
  type SecretUse,
  type Setting,
  type SettingId,
  type SettingList,
  type SettingSection,
  type SettingsChange,
  type SettingsValues,
  type SettingsView,
} from "@planner/core";
import { z } from "zod";
import { scheduleWords } from "./jobs";
import { valueChanges, type ValueChange } from "./value-changes";

/** Every setting there is with the connections the api says there are. Those of a new sluis until it has said. */
export const listOf = (view: SettingsView | undefined): SettingList => (view ? settingsFor(view.connections) : SETTINGS_TO_START);

/**
 * Whether a setting shows as a row. A connection's `tool` line doesn't: it's said when the
 * connection is added and never changes, and the page says a connection's tool by its box.
 */
export const isRow = (id: string): boolean => !(settingSection(id) === "connections" && connectionLineOf(id) === "tool");

/** The settings that show as rows, in the list's order. */
const rowsOf = (list: SettingList): SettingId[] => (Object.keys(list) as SettingId[]).filter(isRow);

/** A setting sluis has no declaration of, as far as a row needs one: the api may be newer than this page. */
const unknownSetting = (id: string): Setting => ({ title: id, description: "", schema: z.unknown() });

/** The list's declaration of a setting, as the plain shape every setting has. */
export const settingOfId = (id: SettingId, list: SettingList): Setting => list[id] ?? unknownSetting(id);

/** What a setting is when nothing sets it. */
const defaultOf = (setting: Setting): unknown => {
  const parsed = setting.schema.safeParse(undefined);
  return parsed.success ? parsed.data : undefined;
};

/** A value as its setting's check takes it, or the default when it isn't one: the api may be newer than this page. */
function typed(setting: Setting, raw: unknown): unknown {
  const parsed = setting.schema.safeParse(raw);
  return parsed.success ? parsed.data : defaultOf(setting);
}

const typedValues = new WeakMap<SettingsView, { values: SettingsValues; withoutFile: SettingsValues }>();

function typedOf(view: SettingsView): { values: SettingsValues; withoutFile: SettingsValues } {
  let kept = typedValues.get(view);
  if (!kept) {
    const all = (from: Record<string, unknown>) => Object.fromEntries(Object.entries(listOf(view)).map(([id, setting]) => [id, typed(setting, from[id])])) as SettingsValues;
    kept = { values: all(view.values), withoutFile: all(view.withoutFile) };
    typedValues.set(view, kept);
  }
  return kept;
}

/** Every setting's value in use, typed by its id. The defaults until the api has said. */
export const valuesOf = (view: SettingsView | undefined): SettingsValues => (view ? typedOf(view).values : DEFAULT_SETTINGS);

/** One setting as a row shows it. */
export interface SettingState<Id extends SettingId = SettingId> {
  /** False until the api has said: the value is the default until then. */
  loaded: boolean;
  /** The value in use. */
  value: SettingsValues[Id];
  /** The same as its line has it, with the variables it names by name (PLAN.md M38): what a control shows and a change starts from. */
  written: SettingsValues[Id];
  /** Whether its line names a variable. */
  names: boolean;
  /** Where it's from: its default, what sluis found in a tool, or settings.jsonc. */
  from: "default" | "found" | "file";
  /** What counts without its line in the file: what Reset goes back to. */
  withoutFile: SettingsValues[Id];
  /** Its line was changed outside sluis and waits for my yes; `heldValue` is what the line says. */
  held: boolean;
  heldValue: unknown;
  /** What's wrong with its line in the file. */
  problem: string | undefined;
}

/** A problem of the file that is about this setting, under its id of today or an earlier one. */
const isAbout = (setting: Setting, id: SettingId, problemId: string | undefined): boolean => problemId === id || (problemId !== undefined && (setting.was ?? []).includes(problemId));

/** A setting as its line has it, when that names variables, else its value in use. */
export const writtenOf = (view: SettingsView, id: SettingId): unknown => (Object.hasOwn(view.written, id) ? view.written[id] : view.values[id]);

export function settingOf<Id extends SettingId>(view: SettingsView | undefined, id: Id): SettingState<Id> {
  if (!view) return { loaded: false, value: DEFAULT_SETTINGS[id], written: DEFAULT_SETTINGS[id], names: false, from: "default", withoutFile: DEFAULT_SETTINGS[id], held: false, heldValue: undefined, problem: undefined };
  const { values, withoutFile } = typedOf(view);
  const held = Object.hasOwn(view.held, id);
  return {
    loaded: true,
    value: values[id],
    written: writtenOf(view, id) as SettingsValues[Id],
    names: Object.hasOwn(view.written, id),
    from: view.from[id] ?? "default",
    withoutFile: withoutFile[id],
    held,
    heldValue: held ? view.held[id] : undefined,
    problem: view.problems.find((problem) => problem.kind !== "held" && isAbout(settingOfId(id, listOf(view)), id, problem.id))?.message,
  };
}

// ---------------------------------------------------------------------------
// Which control a setting gets
// ---------------------------------------------------------------------------

export interface Choice {
  value: string | number;
  label: string;
  /** What choosing it means, when the list says. */
  meaning?: string;
}

/**
 * The control a setting gets by what it is. "other" is a setting that's a list of its own kind
 * (the kinds by type name, the boards): its section hands the row a control, and without one
 * the row says to change it in the file.
 */
export type SettingControl =
  | { kind: "secret"; use: SecretUse }
  | { kind: "switch" }
  | { kind: "choice"; choices: Choice[] }
  | { kind: "time" }
  | { kind: "text" }
  | { kind: "list" }
  | { kind: "other" };

/** The words for a choice's values where the list has only what each means. */
export const CHOICE_LABELS = {
  "planning.days": { calendar: "Calendar days", working: "Working days" } satisfies Record<DayCount, string>,
  "jobs.syncChanges.everyMinutes": Object.fromEntries(
    SYNC_EVERY_MINUTES.map((minutes) => [String(minutes), scheduleWords("poll", { poll: { on: true, everyMinutes: minutes }, full: { on: true, at: "00:00" }, notifyDaily: { on: true, at: "00:00" } })]),
  ),
  // Its reading gets two fewer: one call is the answer, and one is kept for a value sent back (core's FIELD_AGENT_CALLS).
  "ai.memories.fieldAgentCalls": { auto: "Automatic: 3, or 5 with an MCP server's tool on", "2": "2: it answers from the item alone", "3": "3: it reads once first", "4": "4: it reads twice first", "5": "5: it reads three times first", "6": "6: it reads four times first", "8": "8: it reads six times first" } satisfies Record<(typeof FIELD_AGENT_CALLS)[number], string>,
} as const satisfies Partial<Record<SettingId, Record<string, string>>>;
/** The same for a line of a connection's mapping, whichever connection it's of: by the line's name. */
const MAPPING_CHOICE_LABELS: Readonly<Record<string, Record<string, string>>> = { resolvedStatus: { in_progress: "Still in progress", done: "Done" } };

const choiceLabel = (id: SettingId, value: unknown): string | undefined => {
  const labels = settingSection(id) === "mapping" ? MAPPING_CHOICE_LABELS[connectionLineOf(id) ?? ""] : (CHOICE_LABELS as Partial<Record<SettingId, Record<string, string>>>)[id];
  return labels?.[String(value)];
};

interface Shape {
  type?: string;
  enum?: unknown[];
  items?: Shape;
  anyOf?: Shape[];
}

/** Each setting's value as a JSON Schema, the one settings.jsonc's own schema has, for each list asked about. */
const shapes = new WeakMap<SettingList, Record<string, Shape>>();
function shapesOf(list: SettingList): Record<string, Shape> {
  let kept = shapes.get(list);
  if (!kept) {
    kept = (settingsJsonSchema(list).properties ?? {}) as Record<string, Shape>;
    shapes.set(list, kept);
  }
  return kept;
}

const TIME = /^\d\d:\d\d$/;

export function controlOf(id: SettingId, list: SettingList): SettingControl {
  const setting = settingOfId(id, list);
  if (setting.secret) return { kind: "secret", use: setting.secret };
  const shape = shapesOf(list)[id] ?? {};
  const byDefault = defaultOf(setting);
  // A value that may also be null, or one thing or a list of them, is several shapes.
  const shapes = (shape.anyOf ?? [shape]).filter((one) => one.type !== "null");
  const [only] = shapes.length === 1 ? shapes : [];
  if (only?.type === "boolean") return { kind: "switch" };
  if (only && Array.isArray(only.enum)) {
    const choices = only.enum.flatMap((value): Choice[] => {
      if (typeof value !== "string" && typeof value !== "number") return [];
      const meaning = setting.choices?.[String(value)];
      return [{ value, label: choiceLabel(id, value) ?? String(value), ...(meaning ? { meaning } : {}) }];
    });
    return { kind: "choice", choices };
  }
  if (shapes.some((one) => one.type === "array" && one.items?.type === "string")) return { kind: "list" };
  if (only?.type === "string") return { kind: typeof byDefault === "string" && TIME.test(byDefault) ? "time" : "text" };
  return { kind: "other" };
}

// ---------------------------------------------------------------------------
// Values as text
// ---------------------------------------------------------------------------

/** What a text field holds for a value: a text as it is, a list with commas between, nothing for none. */
export function textOf(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/** A list as typed: several separated by commas. */
export const listOfText = (text: string): string[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

/** A value in words, for a sentence: what's in use, what the file says, what Reset goes back to. */
export function valueWords(id: SettingId, value: unknown, list: SettingList): string {
  if (value === undefined) return "not set";
  if (value === null) return "none";
  const secret = settingOfId(id, list).secret ? secretNameOf(value) : undefined;
  if (secret !== undefined) return `the secret ${secret}`;
  if (typeof value === "boolean") return value ? "on" : "off";
  const label = choiceLabel(id, value);
  if (label !== undefined) return label;
  if (typeof value === "string" || typeof value === "number") return String(value);
  const plain = (one: unknown): one is string | number => typeof one === "string" || typeof one === "number";
  if (Array.isArray(value)) {
    if (value.length === 0) return "none";
    if (value.every(plain)) return value.join(", ");
  } else if (typeof value === "object") {
    const lines = Object.entries(value);
    if (lines.length === 0) return "none";
    if (lines.every(([, one]) => plain(one))) return lines.map(([name, one]) => `${name}: ${String(one)}`).join(", ");
  }
  return JSON.stringify(value);
}

/** What Reset does, for its tooltip: back to the default, or to what sluis found in the tool. */
export function resetWords(id: SettingId, withoutFile: unknown, list: SettingList): string {
  const back = sameValue(withoutFile, defaultOf(settingOfId(id, list))) ? "the default" : "what sluis found";
  return `Takes it out of settings.jsonc, so it goes back to ${back}: ${valueWords(id, withoutFile, list)}.`;
}

/**
 * A setting as the line settings.jsonc has for it, or would have: what "Copy as JSON" copies. One
 * that isn't set is given with its example, or empty, so there's a line to fill in. A
 * connection's is given inside the list of connections, where the file has it (M40, choice 3).
 */
export function jsonLineOf(id: SettingId, value: unknown, list: SettingList): string {
  const path = settingFilePath(id);
  return path.reduceRight((inner, key, index) => `${JSON.stringify(key)}: ${index === path.length - 1 ? inner : `{ ${inner} }`}`, JSON.stringify(value ?? settingOfId(id, list).examples?.[0] ?? ""));
}

/** A title such as "Jira: read token" in two: whose it is, and what it is. A title without a colon is all the second. */
export function titleParts(title: string): { of?: string; what: string } {
  const at = title.indexOf(": ");
  return at > 0 ? { of: title.slice(0, at), what: title.slice(at + 2) } : { what: title };
}

/**
 * What a setting does, in two: its first sentence, which is what its row shows, and the rest,
 * which the row keeps behind "More". A description of one sentence has no rest.
 */
export function briefOf(description: string): { first: string; rest: string } {
  const first = /^.*?[.!?](?=\s|$)/.exec(description)?.[0] ?? description;
  return { first, rest: description.slice(first.length).trim() };
}

// ---------------------------------------------------------------------------
// What the page lists
// ---------------------------------------------------------------------------

/** The settings whose value is from the file, by the section they're set in, in the list's order. Sections with none are left out. */
export function changedBySection(view: SettingsView): { section: SettingSection; ids: SettingId[] }[] {
  const groups = new Map<SettingSection, SettingId[]>();
  for (const id of rowsOf(listOf(view))) {
    if (view.from[id] !== "file") continue;
    const section = settingSection(id);
    groups.set(section, [...(groups.get(section) ?? []), id]);
  }
  return [...groups].map(([section, ids]) => ({ section, ids }));
}

/** How many settings have a line in the file: the number on the Changed filter. */
export const changedCount = (view: SettingsView): number => rowsOf(listOf(view)).filter((id) => view.from[id] === "file").length;

/** A setting whose line was changed outside sluis and isn't used until I say so. */
export interface WaitingSetting {
  id: SettingId;
  title: string;
  /** What counts meanwhile, and what the line says, in words. */
  inUse: string;
  fileSays: string;
  /** What differs, place by place, for a list or an object. Not there for a single value: the two say it. */
  changes?: WaitingChange[];
}

/** A place that differs, in words, such as "Qwen Code, network list". Empty for the setting itself. */
export interface WaitingChange extends Omit<ValueChange, "at"> {
  place: string;
}

/** A kind of terminal's fields as its page names them; nothing for one whose own name says enough, such as a config file's text. */
const KIND_FIELDS: Readonly<Record<string, string>> = { files: "", text: "", secret: "", secrets: "secret", env: "environment", addresses: "network list", memoryGb: "memory (GB)", longestRunHours: "longest run (hours)" };

const placeWords = (id: SettingId, at: readonly string[]): string =>
  at
    // The kind's own name comes first, and is never a field's.
    .map((part, index) => (id === "terminals.pods" && index > 0 && Object.hasOwn(KIND_FIELDS, part) ? KIND_FIELDS[part]! : part))
    .filter(Boolean)
    .join(", ");

/** What settings decide that makes sluis ask before it uses a line changed outside it, in words that end "These settings decide …". */
export function whyAsked(ids: readonly SettingId[]): string {
  const reasons = ids.map((id) => {
    if (id.startsWith("terminals.")) return "what a terminal runs and reaches";
    if (id.startsWith("mapping.")) return "what a change of yours writes";
    if (/^ai\.(memories|skills|mcp)\./.test(id)) return "what the agent can do without asking";
    return "where a token is sent";
  });
  return listWords([...new Set(reasons)]);
}

export function waitingSettings(view: SettingsView): WaitingSetting[] {
  const values = valuesOf(view);
  const list = listOf(view);
  return (Object.keys(list) as SettingId[]).filter((id) => Object.hasOwn(view.held, id)).map((id) => {
    const says = view.held[id];
    const setting = { id, title: settingOfId(id, list).title };
    if (says === null || typeof says !== "object") return { ...setting, inUse: valueWords(id, values[id], list), fileSays: valueWords(id, says, list) };
    // As it's written, with its variables by name on both sides: one filled in would look like a change.
    const was = writtenOf(view, id);
    const whole = (value: unknown) => (value === undefined ? "not set" : JSON.stringify(value, null, 2));
    return { ...setting, inUse: whole(was), fileSays: whole(says), changes: valueChanges(was, says).map(({ at, ...change }) => ({ ...change, place: placeWords(id, at) })) };
  });
}

/**
 * What "Put it back" sends for a line that waits: the file gets what's in use again. When that
 * is what counts without the file anyway (also when both are not set), the line is taken out:
 * a value that isn't set can't be written.
 */
export function putBack(view: SettingsView, id: SettingId): SettingsChange {
  const inUse = writtenOf(view, id);
  return sameValue(inUse, view.withoutFile[id]) ? { reset: [id] } : { set: { [id]: inUse } };
}

/** What's wrong in settings.jsonc, besides the lines that wait for my yes and the ones under an earlier id or in an earlier place, which have a notice each of their own. */
export function fileProblems(view: SettingsView): { line?: number; message: string }[] {
  return view.problems.filter((problem) => problem.kind !== "held" && problem.kind !== "renamed" && problem.kind !== "moved").map(({ line, message }) => ({ ...(line === undefined ? {} : { line }), message }));
}

/** A connection's own settings, by its name: its rows under Connections. */
export const connectionSettings = (name: string, list: SettingList): SettingId[] => rowsOf(list).filter((id) => settingSection(id) === "connections" && connectionNameOf(id) === name);

/**
 * The connections I set up: the ones settings.jsonc has a line of, also one that waits for my
 * yes. The api gives a tool that has none one under its own name with nothing set, so its
 * settings are there to fill in; that one isn't a connection of mine until it has a line.
 */
export const configuredConnections = (view: SettingsView): ConnectionRef[] =>
  view.connections.filter((connection) => {
    const own = (id: string) => settingSection(id) === "connections" && connectionNameOf(id) === connection.name;
    return Object.entries(view.from).some(([id, from]) => from === "file" && own(id)) || Object.keys(view.held).some(own);
  });

/** Whether a setting is of a connection I haven't set up: it has no row on the page, so nothing leads to it. */
export function isOfNoConnection(id: string, view: SettingsView | undefined): boolean {
  const name = connectionNameOf(id);
  return name !== undefined && view !== undefined && !configuredConnections(view).some((one) => one.name === name);
}

/** A connection's part of the mapping: its rows under Mapping. */
export const mappingSettings = (name: string, list: SettingList): SettingId[] => rowsOf(list).filter((id) => settingSection(id) === "mapping" && connectionNameOf(id) === name);

/**
 * Every line a connection has, its `tool` line and its mapping's with them: what "Remove
 * connection" takes out of the file, since field ids chosen for one site are wrong for another.
 */
export const everyLineOf = (name: string, list: SettingList): SettingId[] => (Object.keys(list) as SettingId[]).filter((id) => connectionNameOf(id) === name);
