/**
 * settings.jsonc as text (PLAN.md milestone 28): JSON with comments and commas after the last
 * line, one object with a line per setting, `"area.name": value`. This reads it, and changes a
 * line of it while every other line stays as I wrote it, comments and blank lines included, and
 * gives lines an id of today in place of an earlier one (M36).
 *
 * Some lines are written inside an object of the file instead (`Nesting`; M40, choice 3): a
 * connection's, inside the one list of connections. They're read under the same ids, written
 * and taken out where they are, and a line of that kind still written apart is read too, and
 * moved inside (`nestSettingLines`).
 *
 * Reading is strict: a file with a mistake in it is not read in part, since half a file is not
 * what anyone meant. It says where the mistake is, and the store decides what counts meanwhile.
 *
 * Changing: a value is replaced in place. A new line goes below the last line of its part
 * (`ai.mcp.` beside `ai.mcp.`), else of its section (`ai.`), else at the end. A line that's taken out goes whole, with the comment
 * that ends it; a comment on a line of its own stays. jsonc-parser's own `modify` does the
 * first of these; it's used for the other two only in a file that isn't a setting per line, since
 * it carries a line's trailing comment over to the new line, and takes one along when it removes.
 *
 * A line that waits: a file sluis made has every setting's line in it as a comment,
 * `// "area.name": default,` (core's settings-new-file.ts). Setting one takes the "//" off
 * where the line is, so it stays under what's said about it, and taking it out puts the line
 * back as it waited. A file without such lines is changed as before: nothing is filled in.
 */
import type { SettingsProblem } from "@planner/core";
import { applyEdits, findNodeAtLocation, getNodeValue, modify, parse, parseTree, printParseErrorCode, type Edit, type FormattingOptions, type Node, type ParseError } from "jsonc-parser";

export interface SettingsText {
  /** Whether it's one object without a mistake. An empty file is: it sets nothing. */
  readable: boolean;
  /** Its lines by id, as written. None when it isn't readable. */
  values: Record<string, unknown>;
  /** A mistake that keeps it from being read, or an id that's there twice. */
  problems: SettingsProblem[];
  /** The line an id is on, counted from 1. */
  lineOf: (id: string) => number | undefined;
  /** The ids written as a line of their own that belong inside an object of the file (`Nesting`): still read, and moved there by `nestSettingLines`. */
  apart: string[];
}

/**
 * Which lines of the file are written inside an object of it rather than as a line of their own
 * (core's settings-file-shape.ts: the list of connections). Left out, every line is its own, as
 * variables.jsonc's are.
 */
export interface Nesting {
  /** The file's keys that hold lines inside them. */
  roots: readonly string[];
  /** Where an id is written: one key for a line of its own, more for one inside. */
  pathOf: (id: string) => readonly string[];
  /** What's at a place inside: the id written there, "deeper" for a place that holds more, undefined for neither. */
  at: (path: readonly string[]) => string | "deeper" | undefined;
}

/** What a file of lines calls itself and them, in what's said of a mistake: settings.jsonc, or variables.jsonc (variables-store.ts). */
export interface FileWords {
  file: string;
  /** "setting": a line of it. */
  line: string;
  /** "id": what a line starts with. */
  key: string;
}
const SETTINGS_WORDS: FileWords = { file: "settings.jsonc", line: "setting", key: "id" };

/** What jsonc-parser found, in words. */
const mistakesOf = ({ line, key }: FileWords): Record<string, string> => ({
  InvalidSymbol: "there's a character that doesn't belong",
  InvalidNumberFormat: "a number isn't written as one",
  PropertyNameExpected: `a ${line}'s ${key} is expected, in double quotes`,
  ValueExpected: "a value is missing",
  ColonExpected: `the colon between ${/^[aeiou]/.test(key) ? "an" : "a"} ${key} and its value is missing`,
  CommaExpected: `a comma is missing between two ${line}s`,
  CloseBraceExpected: "the closing } is missing",
  CloseBracketExpected: "a closing ] is missing",
  EndOfFileExpected: "there's something after the closing }",
  InvalidCommentToken: "there's a comment where none can be",
  UnexpectedEndOfComment: "a comment that starts with /* isn't closed",
  UnexpectedEndOfString: "a text isn't closed with a double quote",
  UnexpectedEndOfNumber: "a number isn't finished",
  InvalidUnicode: "a \\u in a text isn't followed by four hex digits",
  InvalidEscapeCharacter: "a backslash in a text is followed by something that can't follow one",
  InvalidCharacter: "a text holds a character that can't be written as it is",
});

const PARSE = { allowTrailingComma: true, allowEmptyContent: true };

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split("\n").length;

const unreadable = (problem: SettingsProblem): SettingsText => ({ readable: false, values: {}, problems: [problem], lineOf: () => undefined, apart: [] });

/** The object's lines as the parser has them: each with its id, and its value's place in the text. */
function linesOf(root: Node | undefined): { id: string; property: Node; value: Node }[] {
  return (root?.children ?? []).flatMap((property) => {
    const [key, value] = property.children ?? [];
    return key && value && typeof key.value === "string" ? [{ id: key.value, property, value }] : [];
  });
}

/** A line wherever it's written: its id, where it is in the text, and its place in the file's objects. */
interface Entry {
  id: string;
  property: Node;
  value: Node;
  path: readonly string[];
}

const inWords = (path: readonly string[]): string => path.map((key) => JSON.stringify(key)).join(" › ");

/**
 * Every line of the file in the order it's written, those inside an object of it included, each
 * under its id. A place that should hold lines and is something else is said and passed over. A
 * key inside that's no line's place keeps its place as its id, joined with dots, so it's said as
 * a line no setting has, like any other.
 */
function entriesOf(text: string, root: Node | undefined, nesting: Nesting | undefined): { entries: Entry[]; problems: SettingsProblem[] } {
  const entries: Entry[] = [];
  const problems: SettingsProblem[] = [];
  const inside = (node: Node, path: readonly string[], property: Node): void => {
    if (node.type !== "object") {
      problems.push({ kind: "invalid", id: path.join("."), line: lineAt(text, property.offset), message: `${inWords(path)} has to hold its lines between { and }, each with its name. As it's written it's passed over.` });
      return;
    }
    for (const line of linesOf(node)) {
      const place = [...path, line.id];
      const what = nesting?.at(place);
      if (what === "deeper") inside(line.value, place, line.property);
      else entries.push({ id: what ?? place.join("."), property: line.property, value: line.value, path: place });
    }
  };
  for (const line of linesOf(root)) {
    if (nesting?.roots.includes(line.id)) inside(line.value, [line.id], line.property);
    else entries.push({ ...line, path: [line.id] });
  }
  return { entries, problems };
}

export function readSettingsText(text: string, words: FileWords = SETTINGS_WORDS, nesting?: Nesting): SettingsText {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, PARSE);
  const [first] = errors;
  if (first) {
    const what = mistakesOf(words)[printParseErrorCode(first.error)] ?? "something isn't JSON";
    return unreadable({ kind: "syntax", line: lineAt(text, first.offset), message: `${words.file} can't be read: near line ${lineAt(text, first.offset)}, ${what}.` });
  }
  if (root && root.type !== "object") {
    return unreadable({ kind: "syntax", line: lineAt(text, root.offset), message: `${words.file} can't be read: it has to be one object, its ${words.line}s between { and }.` });
  }

  // Without a prototype, so a line named "constructor" or "__proto__" is a line like any other.
  const values = Object.create(null) as Record<string, unknown>;
  const lines = new Map<string, number>();
  const { entries, problems } = entriesOf(text, root, nesting);
  const apart = new Set<string>();
  for (const { id, property, value, path } of entries) {
    const earlier = lines.get(id);
    if (earlier !== undefined) problems.push({ kind: "twice", id, line: earlier, message: `${id} is in the file twice. The last one counts; take the other out.` });
    values[id] = getNodeValue(value);
    lines.set(id, lineAt(text, property.offset));
    if (path.length === 1 && nesting !== undefined && nesting.pathOf(id).length > 1) apart.add(id);
  }
  return { readable: true, values, problems, lineOf: (id) => lines.get(id), apart: [...apart] };
}

// ---------------------------------------------------------------------------
// Changing a line
// ---------------------------------------------------------------------------

/** How the file is written: its line ends, and what a level is indented with. */
function styleOf(text: string, lines: readonly { property: Node }[]): { eol: string; unit: string; formatting: FormattingOptions } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const indents = lines.map(({ property }) => text.slice(lineStart(text, property.offset), property.offset)).filter((indent) => indent !== "" && /^[ \t]+$/.test(indent));
  const unit = indents[0] ?? "  ";
  return { eol, unit, formatting: { insertSpaces: !unit.startsWith("\t"), tabSize: unit.startsWith("\t") ? 1 : unit.length, eol } };
}

const lineStart = (text: string, offset: number): number => text.lastIndexOf("\n", offset - 1) + 1;

/**
 * What follows a value on its line: the comma when there is one, and where the line ends. Not
 * `tidy` when something else is on the line too: another setting, or the closing brace.
 */
function restOfLine(text: string, from: number): { comma?: number; end: number; tidy: boolean } {
  let comma: number | undefined;
  const reached = (end: number, tidy: boolean) => ({ ...(comma === undefined ? {} : { comma }), end, tidy });
  let at = from;
  for (;;) {
    const character = text[at];
    if (character === undefined || character === "\n" || character === "\r") return reached(at, true);
    if (character === " " || character === "\t") at += 1;
    else if (character === "," && comma === undefined) comma = at++;
    else if (text.startsWith("//", at)) {
      const next = text.indexOf("\n", at);
      const end = next === -1 ? text.length : next;
      return reached(text[end - 1] === "\r" ? end - 1 : end, true);
    } else if (text.startsWith("/*", at)) {
      const close = text.indexOf("*/", at + 2);
      if (close === -1 || text.slice(at, close).includes("\n")) return reached(at, false);
      at = close + 2;
    } else return reached(at, false);
  }
}

/** A value as it's written in the file: a list or an object over lines of its own, indented under its id. */
const written = (value: unknown, indent: string, unit: string, eol: string): string => JSON.stringify(value, null, unit).split("\n").join(`${eol}${indent}`);

/** Below which line a new id goes: the last of its part, else of its section (an id's first part), else the last of all. */
function placeFor(id: string, ids: readonly string[]): number {
  const [section, part, name] = id.split(".");
  const within = [...(name === undefined ? [] : [`${section}.${part}.`]), `${section}.`];
  for (const start of within) {
    const last = ids.findLastIndex((other) => other.startsWith(start));
    if (last !== -1) return last + 1;
  }
  return ids.length;
}

/**
 * How a filled-in file is known and kept: `waiting` gives what an id's line is while it waits
 * (the comment's lines; nothing for an id that has none), and `mark` is a sentence such a file
 * starts with, by which one is known when every line in it happens to be written.
 */
export interface FilledIn {
  waiting: (id: string) => readonly string[] | undefined;
  mark: string;
}

/** How many lines of comment a waiting line is looked for over: more than any setting's value takes. */
const MOST_WAITING_LINES = 200;
const inPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Any setting's line as a comment: what tells a filled-in file from one that holds only what was changed, beside its mark. */
const A_WAITING_LINE = /^[ \t]*\/\/[ \t]?"[A-Za-z][\w-]*(\.[\w-]+)+"[ \t]*:/m;

/**
 * Where an id's line waits as a comment: from the start of `// "id": value,` to the end of its
 * last line, which is the same line unless the value is written over several. It's that line
 * only when, with the "//" off, it reads as the one setting and nothing else.
 */
function waitingAt(text: string, id: string): { start: number; end: number; indent: string } | undefined {
  const first = new RegExp(`^([ \\t]*)//[ \\t]?${inPattern(JSON.stringify(id))}[ \\t]*:`, "gm");
  for (let found = first.exec(text); found; found = first.exec(text)) {
    let written = "";
    let at = found.index;
    for (let count = 0; count < MOST_WAITING_LINES && at < text.length; count += 1) {
      const next = text.indexOf("\n", at);
      const whole = next === -1 ? text.length : next;
      const end = text[whole - 1] === "\r" ? whole - 1 : whole;
      const comment = /^[ \t]*\/\/ ?(.*)$/.exec(text.slice(at, end));
      if (!comment) break;
      written += `${comment[1] ?? ""}\n`;
      const mistakes: ParseError[] = [];
      const read: unknown = parse(`{${written}}`, mistakes, PARSE);
      if (mistakes.length === 0 && read !== null && typeof read === "object" && Object.keys(read).length === 1 && Object.hasOwn(read, id)) return { start: found.index, end, indent: found[1] ?? "" };
      at = whole + 1;
    }
  }
  return undefined;
}

function withLine(text: string, id: string, value: unknown): string {
  const lines = linesOf(parseTree(text, [], PARSE));
  const { eol, unit, formatting } = styleOf(text, lines);
  const ids = lines.map((line) => line.id);
  // In place: only the value's own text changes.
  if (ids.includes(id)) return applyEdits(text, modify(text, [id], value, { formattingOptions: formatting }));

  // Its line waits as a comment: it's written there, where what's said about it is.
  const waits = waitingAt(text, id);
  if (waits) {
    const before = lines.findLast(({ property }) => property.offset < waits.start)?.property;
    const rest = before ? restOfLine(text, before.offset + before.length) : undefined;
    if (!rest || rest.tidy) {
      const edits: Edit[] = [{ offset: waits.start, length: waits.end - waits.start, content: `${waits.indent}${JSON.stringify(id)}: ${written(value, waits.indent, unit, eol)},` }];
      // The line above it gets the comma it needs now.
      if (before && rest?.comma === undefined) edits.unshift({ offset: before.offset + before.length, length: 0, content: "," });
      return applyEdits(text, edits);
    }
  }

  const place = placeFor(id, ids);
  return addedBelow(text, lines[place - 1]?.property, id, value, { eol, unit }) ?? applyEdits(text, modify(text, [id], value, { formattingOptions: formatting, getInsertionIndex: () => place }));
}

/**
 * A new line below another of the same object, on a line of its own and indented as that one
 * is. Nothing when the line above isn't alone on its line: then jsonc-parser places it.
 */
function addedBelow(text: string, above: Node | undefined, key: string, value: unknown, { eol, unit }: { eol: string; unit: string }): string | undefined {
  if (!above) return undefined;
  const indent = text.slice(lineStart(text, above.offset), above.offset);
  const end = above.offset + above.length;
  const rest = restOfLine(text, end);
  if (!rest.tidy || !/^[ \t]*$/.test(indent)) return undefined;
  const line = `${eol}${indent}${JSON.stringify(key)}: ${written(value, indent, unit, eol)}`;
  // The line above keeps its comma and its comment; without a comma it gets one, and the new line is the last.
  const edits: Edit[] = rest.comma === undefined ? [{ offset: end, length: 0, content: "," }, { offset: rest.end, length: 0, content: line }] : [{ offset: rest.end, length: 0, content: `${line},` }];
  return applyEdits(text, edits);
}

function withoutLine(text: string, id: string, filledIn?: FilledIn): string {
  const lines = linesOf(parseTree(text, [], PARSE));
  // The last one of that id is the one that counts; an earlier one goes with the next call.
  const index = lines.findLastIndex((line) => line.id === id);
  if (index === -1) return text;
  // In a filled-in file the line goes back to waiting, where it was: a comment, with its default.
  const isFilledIn = filledIn !== undefined && (text.includes(filledIn.mark) || A_WAITING_LINE.test(text));
  const back = isFilledIn && waitingAt(text, id) === undefined ? filledIn.waiting(id) : undefined;
  return takenOut(text, lines, index, back) ?? applyEdits(text, modify(text, [id], undefined, { formattingOptions: styleOf(text, lines).formatting }));
}

/**
 * The text without one of an object's lines, when that line is alone on its line: it goes whole,
 * with the comment that ends it, and the line above keeps its own. `back` is what's written in
 * its place. Nothing when it shares its line with something else: then jsonc-parser takes it out.
 */
function takenOut(text: string, lines: readonly { property: Node }[], index: number, back?: readonly string[]): string | undefined {
  const gone = lines[index]?.property;
  if (!gone) return undefined;
  const start = lineStart(text, gone.offset);
  const rest = restOfLine(text, gone.offset + gone.length);
  const before = lines[index - 1]?.property;
  const commaBefore = before ? restOfLine(text, before.offset + before.length) : undefined;
  // Last of its object, and without a comma of its own: the line above gives up its comma.
  const lastWithoutComma = rest.comma === undefined && index === lines.length - 1 && before !== undefined;
  const indent = text.slice(start, gone.offset);
  if (!rest.tidy || !/^[ \t]*$/.test(indent) || (lastWithoutComma && commaBefore?.comma === undefined)) return undefined;
  let end = rest.end;
  if (!back) {
    if (text[end] === "\r") end += 1;
    if (text[end] === "\n") end += 1;
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const edits: Edit[] = [{ offset: start, length: end - start, content: back ? back.map((line) => `${indent}${line.trimStart()}`).join(eol) : "" }];
  if (lastWithoutComma && commaBefore?.comma !== undefined) edits.unshift({ offset: commaBefore.comma, length: 1, content: "" });
  return applyEdits(text, edits);
}

// ---------------------------------------------------------------------------
// A line inside an object of the file
// ---------------------------------------------------------------------------

/** A value under these keys, the first outermost: what's written where none of them is there yet. */
const under = (keys: readonly string[], value: unknown): unknown => keys.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);

const nodeAt = (text: string, path: readonly string[]): Node | undefined => {
  const tree = parseTree(text, [], PARSE);
  return tree ? findNodeAtLocation(tree, [...path]) : undefined;
};

/**
 * A line written inside an object of the file, at its place there. The object it's in is made
 * where it isn't there yet: its outermost as a line of the file, where that one waits as a
 * comment or where its section ends, and the ones inside it as the last line of what holds them.
 */
function withNested(text: string, path: readonly string[], value: unknown): string {
  const [root = "", ...inside] = path;
  const lines = linesOf(parseTree(text, [], PARSE));
  const top = lines.findLast((line) => line.id === root);
  if (!top || top.value.type !== "object") return withLine(text, root, under(inside, value));
  const style = styleOf(text, lines);
  const written = (place: readonly string[], what: unknown): string => applyEdits(text, modify(text, [...place], what, { formattingOptions: style.formatting }));
  // In place: only the value's own text changes.
  if (nodeAt(text, path)) return written(path, value);
  // New: in the innermost object of its place that's there, with what's missing of the place around it.
  let depth = 1;
  while (depth < path.length - 1 && nodeAt(text, path.slice(0, depth + 1))?.type === "object") depth += 1;
  const [key = "", inner] = [path[depth], under(path.slice(depth + 1), value)];
  // Something that holds no lines is where one of its objects should be: the object takes its place.
  if (nodeAt(text, path.slice(0, depth + 1))) return written(path.slice(0, depth + 1), inner);
  const holder = nodeAt(text, path.slice(0, depth));
  return addedBelow(text, holder ? linesOf(holder).at(-1)?.property : undefined, key, inner, style) ?? written(path.slice(0, depth + 1), inner);
}

/**
 * The text without a line inside an object of the file. An object left with nothing in it goes
 * too, up to the outermost, which leaves as a line of the file does: back to waiting, in a
 * filled-in file.
 */
function withoutNested(text: string, path: readonly string[], filledIn?: FilledIn): string {
  /** The text without what's at a place inside: its line, as a line of the file goes. */
  const without = (now: string, place: readonly string[]): string => {
    const holder = nodeAt(now, place.slice(0, -1));
    const lines = holder ? linesOf(holder) : [];
    const index = lines.findLastIndex((line) => line.id === place.at(-1));
    return takenOut(now, lines, index) ?? applyEdits(now, modify(now, [...place], undefined, { formattingOptions: styleOf(now, linesOf(parseTree(now, [], PARSE))).formatting }));
  };
  if (!nodeAt(text, path)) return text;
  let next = without(text, path);
  for (let depth = path.length - 1; depth >= 1; depth -= 1) {
    const holder = nodeAt(next, path.slice(0, depth));
    if (!holder || holder.type !== "object" || (holder.children?.length ?? 0) > 0) break;
    next = depth === 1 ? withoutLine(next, path[0] ?? "", filledIn) : without(next, path.slice(0, depth));
  }
  return next;
}

/**
 * The text with every line that belongs inside an object of the file written there (`Nesting`):
 * the lines of a connection as they were written before the list of connections, each a line of
 * its own. Its value stays; of a line that's written both ways, the last in the file counted and
 * is the one kept. The list goes where those lines were. Nothing else is touched.
 */
export function nestSettingLines(text: string, nesting: Nesting): string {
  const { entries } = entriesOf(text, parseTree(text, [], PARSE), nesting);
  const belongsInside = (id: string): boolean => nesting.pathOf(id).length > 1;
  const apart = [...new Set(entries.filter((entry) => entry.path.length === 1 && belongsInside(entry.id)).map((entry) => entry.id))];
  if (apart.length === 0) return text;
  const counts = new Map<string, unknown>();
  for (const entry of entries) if (belongsInside(entry.id)) counts.set(entry.id, getNodeValue(entry.value));
  let next = text;
  // Inside first, while the lines still say where the list goes; then the lines themselves.
  for (const id of apart) next = withNested(next, nesting.pathOf(id), counts.get(id));
  for (const id of apart) for (let before = ""; before !== next; ) [before, next] = [next, withoutLine(next, id)];
  return next;
}

/**
 * The text with these lines set and those taken out, and nothing else touched. For a text that
 * is readable: the store reads it first, and changes nothing in one that isn't. `filledIn` says
 * what a line that's taken out goes back to, in a file that has its settings waiting as comments.
 * `nesting` says which lines are written inside an object of the file: the first of them that's
 * set takes the ones still written apart inside with it, so the file is never half one way.
 */
export function changeSettingsText(text: string, changes: { set?: Readonly<Record<string, unknown>>; remove?: readonly string[] }, filledIn?: FilledIn, nesting?: Nesting): string {
  const pathOf = (id: string): readonly string[] => nesting?.pathOf(id) ?? [id];
  let next = nesting && Object.keys(changes.set ?? {}).some((id) => pathOf(id).length > 1) ? nestSettingLines(text, nesting) : text;
  /** Every line of an id, wherever it's written: one that's there twice is there no more. */
  const takeOut = (id: string): void => {
    for (let before = ""; before !== next; ) [before, next] = [next, withoutLine(next, id, filledIn)];
    const path = pathOf(id);
    if (path.length > 1) next = withoutNested(next, path, filledIn);
  };
  for (const id of changes.remove ?? []) takeOut(id);
  for (const [id, value] of Object.entries(changes.set ?? {})) {
    const path = pathOf(id);
    if (path.length > 1) {
      next = withNested(next, path, value);
      continue;
    }
    // An id that's there twice is written once, where its part or its section ends.
    if (linesOf(parseTree(next, [], PARSE)).filter((line) => line.id === id).length > 1) takeOut(id);
    next = withLine(next, id, value);
  }
  return next;
}

/**
 * The text with each line of an earlier id under its id of today (`renames`, earlier to today),
 * in place: its value, its comment and its place stay, and so does every other line. A line
 * whose id of today is in the file too is taken out, since that one is the one that counts. A
 * line that waits as a comment gets its id of today as well, unless that id has one waiting.
 */
export function renameSettingLines(text: string, renames: Readonly<Record<string, string>>): string {
  const lines = linesOf(parseTree(text, [], PARSE));
  const there = new Set(lines.map((line) => line.id));
  const edits: Edit[] = [];
  const takeOut: string[] = [];
  for (const { id, property } of lines) {
    const now = Object.hasOwn(renames, id) ? renames[id] : undefined;
    const key = property.children?.[0];
    if (now === undefined || !key) continue;
    // With two earlier ids of one setting in the file, the first in `renames` is the line that counts.
    const counts = there.has(now) ? now : Object.keys(renames).find((earlier) => renames[earlier] === now && there.has(earlier));
    if (counts !== id) takeOut.push(id);
    else edits.push({ offset: key.offset, length: key.length, content: JSON.stringify(now) });
  }
  for (const [earlier, now] of Object.entries(renames)) {
    const waits = there.has(earlier) || there.has(now) || waitingAt(text, now) ? undefined : waitingAt(text, earlier);
    if (!waits) continue;
    const name = text.indexOf(JSON.stringify(earlier), waits.start);
    edits.push({ offset: name, length: JSON.stringify(earlier).length, content: JSON.stringify(now) });
  }
  return changeSettingsText(applyEdits(text, edits), { remove: takeOut });
}
