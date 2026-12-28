/**
 * A new settings.jsonc, filled in (PLAN.md milestone 28): every setting with what it does and
 * its default, so the file shows what there is to set, and that a token's setting is there at
 * all, whose default already names its secret. It's what the store starts a file with when
 * there's none yet, or none any more after a reset. A file that's there is never filled in
 * afterwards. docs/settings.new.jsonc is the same text, held to the list by this file's test.
 *
 * Every setting's line is a comment, also one that has a default. The file holds only what I
 * changed, and that stays so: a setting whose line is a comment isn't set, and is its default
 * or what sluis found in the tool, which a written line would stand in front of. Setting one,
 * here or in the app, takes the "//" off its line; Reset setting puts it back (the store's
 * file.ts, with `waitingLines` for what a line is while it waits).
 *
 * Under a heading for each place of the Settings page, its section or a part of one ("AI ›
 * MCP servers"), in the page's order, for each setting: its title, what it does, what each
 * value of a choice means or which values it takes, whether it names a secret, whether a change
 * made in the file waits for a yes, and then its line with its default, or with an example for
 * one that has no default. Every line ends with a comma, which the file takes after the last
 * one too, so a line fits wherever it's put.
 *
 * A connection's setting has no line of its own: it's written inside the one list of
 * connections (settings-file-shape.ts; M40, choice 3). The list is said once, above the first
 * of them, with how it's written and its own line, which waits empty; each of those settings
 * then says where it goes in the list and how it's written there (`shownLines`).
 */
import { CONNECTIONS_KEY, isInConnectionsList, settingFilePath } from "./settings-file-shape";
import type { Setting, SettingList } from "./settings-list";
import { settingsJsonSchema } from "./settings-schema";

/** How wide a line of the file is at most, where its words can be broken. */
const WIDTH = 96;
const INDENT = "  ";
const COMMENT = `${INDENT}// `;

/** The sentence a filled-in file is known by, also once every line in it is written. */
export const FILLED_IN_MARK = "Every setting is listed here, with what it does and its default.";

/** The file's first lines: what it is, what a comment means in it, and where a token goes instead. */
const HEAD = [
  "// sluis's settings, as JSON with comments.",
  "//",
  `// ${FILLED_IN_MARK} A line that starts with`,
  '// "//" is a comment: that setting isn\'t set here, and sluis uses its default, or what it',
  '// found in Jira, Azure DevOps or GitHub. To set one, take the "//" off its line and change its',
  "// value, or change it in sluis, under Settings, which does the same here. Reset setting there",
  '// puts the "//" back. sluis follows this file while it runs.',
  "//",
  '// No token or key belongs in this file. A setting names a secret, as "${secret:name}", and',
  "// the secret itself is saved in sluis, under Secrets.",
  "//",
  '// A text can name a variable, as "${variable:name}", and sluis fills it in: this machine\'s',
  "// address, say. sluis's own and yours are listed in sluis, under Variables.",
];

/** Words broken into lines of the file's width, each a comment. */
function comment(text: string, first = COMMENT, rest = COMMENT): string[] {
  const lines: string[] = [];
  let line = first;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const start = lines.length === 0 ? first : rest;
    if (line.length > start.length && line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = `${rest}${word}`;
    } else {
      line = line.length > start.length ? `${line} ${word}` : `${line}${word}`;
    }
  }
  lines.push(line);
  return lines.map((one) => one.trimEnd());
}

/** A value on one line, with room after its commas and colons, as one would write it. */
function onOneLine(value: unknown): string {
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${value.map(onOneLine).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    return entries.length === 0 ? "{}" : `{ ${entries.map(([key, one]) => `${JSON.stringify(key)}: ${onOneLine(one)}`).join(", ")} }`;
  }
  return JSON.stringify(value);
}

/** A setting's line as a comment, over several lines when one would be too wide. */
function waiting(id: string, value: unknown): string[] {
  const short = `${COMMENT}${JSON.stringify(id)}: ${onOneLine(value)},`;
  if (short.length <= WIDTH) return [short];
  const [first = "", ...rest] = JSON.stringify(value, null, INDENT.length).split("\n");
  const lines = [`${JSON.stringify(id)}: ${first}`, ...rest];
  return lines.map((one, index) => `${COMMENT}${one}${index === lines.length - 1 ? "," : ""}`);
}

/** A value for a setting that has neither a default nor an example: something of its kind, to write over. */
const somethingOf = (type: unknown): unknown => (type === "array" ? [] : type === "object" ? {} : type === "number" || type === "integer" ? 0 : type === "boolean" ? false : "…");

const shapesOf = (list: SettingList) => settingsJsonSchema(list).properties as Record<string, Record<string, unknown>>;

/** What a setting's line shows while it isn't set: its default, or an example, or something of its kind. */
function shown(setting: Setting, shape: Record<string, unknown>): { value: unknown; from: "default" | "example" | "kind" } {
  const value: unknown = setting.schema.parse(undefined);
  if (value !== undefined) return { value, from: "default" };
  const example = setting.examples?.[0];
  return example === undefined ? { value: somethingOf(shape.type), from: "kind" } : { value: example, from: "example" };
}

/**
 * A setting's line while it isn't set, as the filled-in file has it: a comment, with its
 * default or an example. Indented as the file's lines are. Nothing for an id that's no setting.
 */
export function waitingLines(list: SettingList, id: string): string[] | undefined {
  // The list of connections waits empty; a line inside it has no line of its own to wait as.
  if (id === CONNECTIONS_KEY) return waiting(id, {});
  const setting = isInConnectionsList(id) ? undefined : list[id];
  return setting ? waiting(id, shown(setting, shapesOf(list)[id] ?? {}).value) : undefined;
}

/**
 * A setting's line as a filled-in file shows it while it isn't set: the line that waits, or, for
 * a connection's, where it goes in the list and how it's written there. Nothing for an id
 * that's no setting.
 */
export function shownLines(list: SettingList, id: string): string[] | undefined {
  const setting = list[id];
  if (!setting) return undefined;
  const { value } = shown(setting, shapesOf(list)[id] ?? {});
  return isInConnectionsList(id) ? insideList(id, value) : waiting(id, value);
}

/** Where a connection's setting goes in the list, and how it's written there: no line that waits, since the list is one line of the file. */
function insideList(id: string, value: unknown): string[] {
  const [root, name, ...rest] = settingFilePath(id);
  const key = rest.at(-1) ?? "";
  const inner = rest.slice(0, -1).map((holder) => `, in ${JSON.stringify(holder)}`).join("");
  const short = `${COMMENT}  ${JSON.stringify(key)}: ${onOneLine(value)},`;
  const written = short.length <= WIDTH ? [short] : `${JSON.stringify(key)}: ${JSON.stringify(value, null, INDENT.length)},`.split("\n").map((line) => `${COMMENT}  ${line}`);
  return [...comment(`In ${JSON.stringify(root)}, under ${JSON.stringify(name)}${inner}:`), ...written];
}

/**
 * What's said of the list of connections, before the first of its settings: how it's written,
 * with the first connection's settings that have an example for one, and the list's own line,
 * which waits empty.
 */
function listEntry(list: SettingList): string[] {
  const inside = Object.entries(list).filter(([id]) => isInConnectionsList(id));
  const name = settingFilePath(inside[0]?.[0] ?? "")[1];
  const example: Record<string, unknown> = {};
  for (const [id, setting] of inside) {
    const [, of, ...rest] = settingFilePath(id);
    const one = setting.examples?.[0];
    if (of !== name || one === undefined) continue;
    const [key = "", inner] = rest;
    if (inner === undefined) example[key] = one;
    // One line of its mapping is enough to show where they go.
    else example[key] ??= { [inner]: one };
  }
  const shownAs = [
    `${JSON.stringify(CONNECTIONS_KEY)}: {`,
    `${INDENT}${JSON.stringify(name ?? "")}: {`,
    ...Object.entries(example).map(([key, value], index, all) => `${INDENT}${INDENT}${JSON.stringify(key)}: ${onOneLine(value)}${index === all.length - 1 ? "" : ","}`),
    `${INDENT}}`,
    "},",
  ];
  return [
    ...comment("Connections"),
    ...comment(
      'Every place sluis reads is one entry of this list, under its name. A connection\'s own settings are inside its entry, and under "mapping" there what sluis guessed wrong in that tool. One named after its tool is that tool\'s; under any other name, its "tool" line says which it\'s of, and it has the settings of that tool\'s. What each one does is said below, under Connections and Mapping, with where it goes. For example:',
    ),
    ...shownAs.map((line) => `${COMMENT}  ${line}`),
    ...comment('To add one, take the "//" off the line below and write it between the { and }, or add it in sluis, under Settings, which does the same here.'),
    ...waiting(CONNECTIONS_KEY, {}),
  ];
}

/** What's said of one setting, and its line as a comment. */
function entry(id: string, setting: Setting, shape: Record<string, unknown>): string[] {
  const { value, from } = shown(setting, shape);
  const allowed = Array.isArray(shape.enum) ? (shape.enum as unknown[]) : undefined;
  const lines = [...comment(setting.title), ...comment(setting.description)];
  if (setting.choices) {
    for (const [choice, meaning] of Object.entries(setting.choices)) lines.push(...comment(`${JSON.stringify(choice)}: ${meaning}`, `${COMMENT}  `, `${COMMENT}    `));
  } else if (allowed) {
    lines.push(...comment(`One of: ${allowed.map((one) => JSON.stringify(one)).join(", ")}.`));
  }
  if (setting.secret) lines.push(...comment('Its value is a secret\'s name, written "${secret:name}".'));
  if (setting.restricted) lines.push(...comment("Changed in this file, it isn't used until you've said yes to it in sluis, under Settings."));
  if (from !== "default") lines.push(...comment(from === "example" ? "No default: it isn't set until you set it. For example:" : "No default: it isn't set until you set it. Its line would be:"));
  return [...lines, ...(isInConnectionsList(id) ? insideList(id, value) : waiting(id, value))];
}

/** A place's name with a rule after it, as wide as the file. */
const title = (label: string): string => {
  const start = `${COMMENT}── ${label} `;
  return `${start}${"─".repeat(Math.max(3, WIDTH - start.length))}`;
};

/**
 * The file's text. `place` says where the Settings page shows a setting, as its headings do
 * ("AI › MCP servers"; the list's settingPlaceWords): the settings come in the list's own order,
 * which is the page's, with a heading wherever the place changes. `schemaFile` is the name of
 * the schema beside it, which is the one line that's written: an editor then knows every setting.
 */
export function newSettingsFile(list: SettingList, names: { place: (id: string) => string | undefined; schemaFile: string }): string {
  const shapes = shapesOf(list);
  let last: string | undefined;
  let listSaid = false;
  const body = Object.entries(list).flatMap(([id, setting]) => {
    const place = names.place(id) ?? id.split(".")[0] ?? id;
    const heading = place === last ? [] : ["", title(place)];
    last = place;
    // The list itself, once, above the first setting that's written inside it.
    const about = isInConnectionsList(id) && !listSaid ? ["", title("Connections"), "", ...listEntry(list)] : [];
    listSaid ||= about.length > 0;
    return [...about, ...heading, "", ...entry(id, setting, shapes[id] ?? {})];
  });
  return [...HEAD, "{", `${INDENT}"$schema": "./${names.schemaFile}",`, ...body, "}", ""].join("\n");
}
