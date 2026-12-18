/**
 * memories.jsonc as text (PLAN.md M30, "Where they're kept"): JSON with comments and commas
 * after the last line, one object with what the agent knows and each field's memory (core's
 * memories-file.ts has the shape). This reads it, and changes a memory in it while every other
 * line stays as I wrote it, comments and blank lines included.
 *
 * Reading is strict about the text and lenient about a memory: a text that isn't JSON, isn't
 * one object or has a name twice is not read at all, since half a file is not what anyone
 * meant. A memory with a mistake of its own isn't read, and the others are. Either says the
 * line it's on, and the store decides what counts meanwhile.
 *
 * Changing goes memory by memory, and inside one by what differs: a switch or a task is
 * written over in place or gets a line among the others, and a list changes by sentence, so a
 * comment between two sentences stays between them. A sentence or a name on a line of its own
 * is added and taken out as that line: one that's taken out goes whole, with the comment that
 * ends it, and a comment on a line of its own stays. In a text that isn't written a line each,
 * one that's taken out goes with its comma and nothing else, and jsonc-parser's own `modify`
 * puts a new one in: no comment is lost there either, though one may end up beside another
 * line. Defaults are left out, as core writes them (`fieldFileValue`, `entryFileValue`).
 */
import {
  asSluisCameWithIt,
  entryFileValue,
  AGENT_NAMES,
  fieldFileValue,
  KNOWLEDGE,
  MemoriesFileError,
  readMemoriesValue,
  type MemoriesPath,
  type MemoriesProblem,
  type MemoriesReading,
  type MemoryName,
  type StoredFieldMemory,
  type StoredMemories,
  type StoredMemoryEntry,
} from "@planner/core";
import { applyEdits, findNodeAtLocation, getNodeValue, modify, parseTree, printParseErrorCode, type Edit, type FormattingOptions, type Node, type ParseError } from "jsonc-parser";

export type MemoriesText =
  /** Not one object without a mistake: nothing in it is read. One problem, with its line. */
  | { readable: false; problems: MemoriesProblem[] }
  /** What it says, and what's wrong in it memory by memory, each with the line it's on. An empty file says nothing. */
  | { readable: true; reading: MemoriesReading; problems: MemoriesProblem[] };

/** What jsonc-parser found, in words. */
const MISTAKES: Record<string, string> = {
  InvalidSymbol: "there's a character that doesn't belong",
  InvalidNumberFormat: "a number isn't written as one",
  PropertyNameExpected: "a name is expected, in double quotes",
  ValueExpected: "a value is missing",
  ColonExpected: "the colon between a name and its value is missing",
  CommaExpected: "a comma is missing",
  CloseBraceExpected: "a closing } is missing",
  CloseBracketExpected: "a closing ] is missing",
  EndOfFileExpected: "there's something after the closing }",
  InvalidCommentToken: "there's a comment where none can be",
  UnexpectedEndOfComment: "a comment that starts with /* isn't closed",
  UnexpectedEndOfString: "a text isn't closed with a double quote",
  UnexpectedEndOfNumber: "a number isn't finished",
  InvalidUnicode: "a \\u in a text isn't followed by four hex digits",
  InvalidEscapeCharacter: "a backslash in a text is followed by something that can't follow one",
  InvalidCharacter: "a text holds a character that can't be written as it is",
};

const PARSE = { allowTrailingComma: true, allowEmptyContent: true };

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split("\n").length;

const cantBeRead = (text: string, offset: number, what: string): MemoriesText => {
  const line = lineAt(text, offset);
  return { readable: false, problems: [{ line, message: `memories.jsonc can't be read: near line ${line}, ${what}` }] };
};

/** A name that's twice in one object, anywhere in the text: the second one. Which of the two counts is nobody's guess to make. */
function nameTwice(node: Node): { name: string; offset: number } | undefined {
  if (node.type === "object") {
    const seen = new Set<string>();
    for (const property of node.children ?? []) {
      const name: unknown = property.children?.[0]?.value;
      if (typeof name !== "string") continue;
      if (seen.has(name)) return { name, offset: property.offset };
      seen.add(name);
    }
  }
  for (const child of node.children ?? []) {
    const found = nameTwice(child);
    if (found) return found;
  }
  return undefined;
}

/** Where a place in the value is in the text: its name's start, or the nearest thing around it that's there. */
function offsetOf(root: Node, path: MemoriesPath): number {
  for (let length = path.length; length > 0; length -= 1) {
    const node = findNodeAtLocation(root, path.slice(0, length));
    if (node) return node.parent?.type === "property" ? node.parent.offset : node.offset;
  }
  return root.offset;
}

export function readMemoriesText(text: string): MemoriesText {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, PARSE);
  const [first] = errors;
  if (first) return cantBeRead(text, first.offset, `${MISTAKES[printParseErrorCode(first.error)] ?? "something isn't JSON"}.`);
  // Nothing but comments, or nothing at all: a file that says nothing.
  if (!root) return { readable: true, reading: readMemoriesValue({}), problems: [] };
  if (root.type !== "object") return cantBeRead(text, root.offset, "there's something other than one object. It has to be one, its memories between { and }.");
  const twice = nameTwice(root);
  if (twice) return cantBeRead(text, twice.offset, `"${twice.name}" is there twice. Take one of the two out.`);

  const reading = readMemoriesValue(getNodeValue(root));
  const problems = reading.problems.map(({ message, memory, path }): MemoriesProblem => ({ message, line: lineAt(text, offsetOf(root, path)), ...(memory ? { memory } : {}) }));
  return { readable: true, reading, problems };
}

// ---------------------------------------------------------------------------
// Changing a memory
// ---------------------------------------------------------------------------

/** How the file is written: its line ends, and what a level is indented with. */
interface Style {
  eol: string;
  unit: string;
  formatting: FormattingOptions;
}

const lineStart = (text: string, offset: number): number => (offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1);
const isBlank = (text: string): boolean => /^[ \t]*$/.test(text);
/** What the line this place is on starts with: its indentation. */
const indentAt = (text: string, offset: number): string => /^[ \t]*/.exec(text.slice(lineStart(text, offset), offset))?.[0] ?? "";

function styleOf(text: string, root: Node | undefined): Style {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const indents = (root?.children ?? []).map((property) => text.slice(lineStart(text, property.offset), property.offset)).filter((indent) => indent !== "" && isBlank(indent));
  const unit = indents[0] ?? "  ";
  return { eol, unit, formatting: { insertSpaces: !unit.startsWith("\t"), tabSize: unit.startsWith("\t") ? 1 : unit.length, eol } };
}

/**
 * What follows a value on its line: the comma when there is one, and where the line ends. Not
 * `tidy` when something else is on the line too: another value, or a closing bracket.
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

/**
 * The text with a new line in a list or an object, as its `index`th: a sentence, or a name
 * with its value. `write` gives the line's words for the indentation it gets. Nothing when the
 * lines around its place aren't a line each, which is `modify`'s to do.
 */
function withLineIn(text: string, container: Node, index: number, write: (indent: string) => string, { eol, unit }: Style): string | undefined {
  const children = container.children ?? [];
  const open = container.offset;
  const close = container.offset + container.length - 1;

  if (children.length === 0) {
    const inner = text.slice(open + 1, close);
    // Nothing between the brackets: they open up, around the one line.
    if (/^\s*$/.test(inner)) {
      const indent = indentAt(text, open);
      return applyEdits(text, [{ offset: open + 1, length: inner.length, content: `${eol}${indent}${unit}${write(indent + unit)}${eol}${indent}` }]);
    }
    // A comment between them: the line goes below it, above the closing bracket.
    const last = lineStart(text, close);
    if (last <= open || !isBlank(text.slice(last, close))) return undefined;
    const indent = text.slice(last, close);
    return applyEdits(text, [{ offset: last, length: 0, content: `${indent}${unit}${write(indent + unit)}${eol}` }]);
  }

  if (index === 0) {
    // Above the first one: right below the opening bracket, so a comment above the first stays above it.
    const first = children[0];
    const rest = restOfLine(text, open + 1);
    const indent = first ? text.slice(lineStart(text, first.offset), first.offset) : "";
    if (!first || !rest.tidy || rest.comma !== undefined || !isBlank(indent) || lineStart(text, first.offset) <= open) return undefined;
    return applyEdits(text, [{ offset: rest.end, length: 0, content: `${eol}${indent}${write(indent)},` }]);
  }

  const above = children[Math.min(index, children.length) - 1];
  if (!above) return undefined;
  const indent = text.slice(lineStart(text, above.offset), above.offset);
  const end = above.offset + above.length;
  const rest = restOfLine(text, end);
  if (!rest.tidy || !isBlank(indent)) return undefined;
  const line = `${eol}${indent}${write(indent)}`;
  // The line above keeps its comma and its comment.
  if (rest.comma !== undefined) return applyEdits(text, [{ offset: rest.end, length: 0, content: `${line},` }]);
  // Without a comma it's the last: it gets one, and the new line is the last now.
  if (index < children.length) return undefined;
  return applyEdits(text, [{ offset: end, length: 0, content: "," }, { offset: rest.end, length: 0, content: line }]);
}

/** The comma that follows a value, past blanks, line ends and comments, when there is one. */
function commaAfter(text: string, from: number): number | undefined {
  let at = from;
  for (;;) {
    const character = text[at];
    if (character === ",") return at;
    if (character === " " || character === "\t" || character === "\n" || character === "\r") at += 1;
    else if (text.startsWith("//", at)) {
      const next = text.indexOf("\n", at);
      if (next === -1) return undefined;
      at = next + 1;
    } else if (text.startsWith("/*", at)) {
      const close = text.indexOf("*/", at + 2);
      if (close === -1) return undefined;
      at = close + 2;
    } else return undefined;
  }
}

/**
 * The text without the `index`th value of a list or an object that isn't written a line each:
 * the value goes, and one comma with it, its own or else the one before it. Every comment
 * around it stays.
 */
function withoutValueIn(text: string, container: Node, index: number): string {
  const children = container.children ?? [];
  const gone = children[index];
  if (!gone) return text;
  const before = children[index - 1];
  const comma = commaAfter(text, gone.offset + gone.length) ?? (before ? commaAfter(text, before.offset + before.length) : undefined);
  const edits: Edit[] = [{ offset: gone.offset, length: gone.length, content: "" }];
  if (comma !== undefined) {
    // With the blanks behind the comma, which were there for what followed it.
    let end = comma + 1;
    while (text[end] === " " || text[end] === "\t") end += 1;
    edits.push({ offset: comma, length: end - comma, content: "" });
  }
  return applyEdits(text, edits);
}

/**
 * The text without the `index`th line of a list or an object: the whole line, with the comment
 * that ends it. Nothing when it isn't on a line of its own: then only the value goes.
 */
function withoutLineIn(text: string, container: Node, index: number): string | undefined {
  const children = container.children ?? [];
  const gone = children[index];
  if (!gone) return text;
  const start = lineStart(text, gone.offset);
  const rest = restOfLine(text, gone.offset + gone.length);
  if (!rest.tidy || start <= container.offset || !isBlank(text.slice(start, gone.offset))) return undefined;
  const edits: Edit[] = [];
  const before = children[index - 1];
  // The last one, without a comma of its own: the line above gives up its comma.
  if (index === children.length - 1 && rest.comma === undefined && before) {
    const comma = restOfLine(text, before.offset + before.length).comma;
    if (comma === undefined) return undefined;
    edits.push({ offset: comma, length: 1, content: "" });
  }
  let end = rest.end;
  if (text[end] === "\r") end += 1;
  if (text[end] === "\n") end += 1;
  edits.push({ offset: start, length: end - start, content: "" });
  return applyEdits(text, edits);
}

/** The order a new name is put in among the ones that are there: the file's parts, a memory's own lines, and the fields. */
const ORDER: readonly string[] = ["$schema", KNOWLEDGE, "fields", "task", "on", "mayAsk", "follows", "keepsInMind", "knows", ...AGENT_NAMES];

/** Below which of an object's lines a new name goes: the last one that comes before it in the order. */
function placeAmong(names: readonly string[], name: string): number {
  const rank = ORDER.indexOf(name);
  let place = 0;
  for (const [index, other] of names.entries()) {
    const its = ORDER.indexOf(other);
    if (its !== -1 && its < rank) place = index + 1;
  }
  return place;
}

/** A sentence as its line says it: on one line, also when it carries who wrote it and when. */
function sentenceText(entry: StoredMemoryEntry): string {
  const value = entryFileValue(entry);
  if (typeof value === "string") return JSON.stringify(value);
  return `{ ${Object.entries(value)
    .map(([name, one]) => `${JSON.stringify(name)}: ${JSON.stringify(one)}`)
    .join(", ")} }`;
}

/** A list of sentences, a line each, under a name at this indentation. */
function listText(entries: readonly StoredMemoryEntry[], indent: string, { eol, unit }: Style): string {
  if (entries.length === 0) return "[]";
  return `[${eol}${entries.map((entry) => `${indent}${unit}${sentenceText(entry)}`).join(`,${eol}`)}${eol}${indent}]`;
}

/** A field's whole memory: only what differs from how one starts, a line each. */
function fieldText(stored: StoredFieldMemory, indent: string, style: Style): string {
  const lines = Object.entries(fieldFileValue(stored)).map(([name, value]) => `${JSON.stringify(name)}: ${name === "keepsInMind" ? listText(stored.entries ?? [], indent + style.unit, style) : JSON.stringify(value)}`);
  if (lines.length === 0) return "{}";
  return `{${style.eol}${lines.map((line) => `${indent}${style.unit}${line}`).join(`,${style.eol}`)}${style.eol}${indent}}`;
}

const sameEntry = (a: StoredMemoryEntry | undefined, b: StoredMemoryEntry | undefined): boolean => a !== undefined && b !== undefined && a.text === b.text && a.by === b.by && a.at === b.at;

/**
 * The sentences both lists have, in the order both have them, as many as there can be: each as
 * its place in the one list and in the other. What's between two of them is what changed.
 */
function sentencesThatStay(was: readonly StoredMemoryEntry[], will: readonly StoredMemoryEntry[]): (readonly [number, number])[] {
  // most[i][j]: how many of them the lists have from their ith and jth sentence on.
  const most = Array.from({ length: was.length + 1 }, () => new Array<number>(will.length + 1).fill(0));
  const from = (i: number, j: number): number => most[i]?.[j] ?? 0;
  for (let i = was.length - 1; i >= 0; i -= 1) {
    const row = most[i];
    if (!row) continue;
    for (let j = will.length - 1; j >= 0; j -= 1) row[j] = sameEntry(was[i], will[j]) ? from(i + 1, j + 1) + 1 : Math.max(from(i + 1, j), from(i, j + 1));
  }
  const stay: (readonly [number, number])[] = [];
  for (let i = 0, j = 0; i < was.length && j < will.length; ) {
    if (sameEntry(was[i], will[j])) stay.push([i++, j++]);
    else if (from(i + 1, j) >= from(i, j + 1)) i += 1;
    else j += 1;
  }
  return stay;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** The general knowledge as the file can say it: nothing known is no memory at all. */
const knowledgeAsKept = (memories: StoredMemories) => (memories.knowledge && memories.knowledge.entries.length > 0 ? memories.knowledge : null);
/** A field's memory as the file can say it: one that says nothing sluis doesn't come with is no memory at all. */
const fieldAsKept = (stored: StoredFieldMemory | undefined) => (stored && !asSluisCameWithIt(stored) ? stored : undefined);

/**
 * The text with the memories changed from `before`, which is what this text reads as, to
 * `after`, and nothing else touched. For a text that is readable: the store reads it first,
 * and changes nothing in one that isn't. `skip` names the memories to leave as they're written
 * whatever `after` says of them: the ones with a mistake, which `before` doesn't have.
 */
export function changeMemoriesText(text: string, before: StoredMemories, after: StoredMemories, skip: readonly MemoryName[] = []): string {
  let next = text;
  const style = styleOf(text, parseTree(text, [], PARSE));
  // A file that says nothing yet, or holds only comments: an object below them, for what's written now.
  if (!parseTree(next, [], PARSE)) next = `${next}${next === "" || next.endsWith("\n") ? "" : style.eol}{}${style.eol}`;
  const { formatting: formattingOptions } = style;

  const at = (path: readonly (string | number)[]): Node | undefined => {
    const root = parseTree(next, [], PARSE);
    return root ? findNodeAtLocation(root, [...path]) : undefined;
  };

  /** The object at a path, made where there's none yet: each an empty one, in its place. */
  const objectAt = (path: readonly string[]): Node => {
    const found = at(path);
    if (found && found.type !== "object") {
      const where = path.length === 0 ? "memories.jsonc isn't one object" : `"${path.join(".")}" in memories.jsonc isn't an object`;
      throw new MemoriesFileError(`${where}, so there's nowhere to write this. Nothing was saved: make it one in the file first, between { and }.`);
    }
    if (found) return found;
    const name = path.at(-1);
    if (name === undefined) throw new MemoriesFileError("memories.jsonc isn't one object, so there's nowhere to write this. Nothing was saved: make it one in the file first, between { and }.");
    setName(path.slice(0, -1), name, () => "{}", {});
    return objectAt(path);
  };

  /** A name's value in the object at a path: written over the one that's there, or as a new line in its place among the others. */
  const setName = (path: readonly string[], name: string, write: (indent: string) => string, value: unknown): void => {
    const parent = objectAt(path);
    const there = findNodeAtLocation(parent, [name]);
    if (there) {
      next = applyEdits(next, [{ offset: there.offset, length: there.length, content: write(indentAt(next, there.offset)) }]);
      return;
    }
    const names = (parent.children ?? []).map((property) => String(property.children?.[0]?.value));
    const index = placeAmong(names, name);
    next =
      withLineIn(next, parent, index, (indent) => `${JSON.stringify(name)}: ${write(indent)}`, style) ??
      applyEdits(next, modify(next, [...path, name], value, { formattingOptions, getInsertionIndex: () => index }));
  };

  /** A list or an object that was emptied, with nothing left between its brackets but line ends: closed again. */
  const closeEmpty = (path: readonly string[]): void => {
    const node = at(path);
    if (!node || (node.type !== "array" && node.type !== "object") || (node.children?.length ?? 0) > 0) return;
    const inner = next.slice(node.offset + 1, node.offset + node.length - 1);
    if (inner !== "" && /^\s*$/.test(inner)) next = applyEdits(next, [{ offset: node.offset + 1, length: inner.length, content: "" }]);
  };

  const removeName = (path: readonly string[], name: string): void => {
    const parent = at(path);
    const there = parent?.type === "object" ? findNodeAtLocation(parent, [name])?.parent : undefined;
    if (!parent || !there) return;
    const index = (parent.children ?? []).indexOf(there);
    next = withoutLineIn(next, parent, index) ?? withoutValueIn(next, parent, index);
    closeEmpty(path);
  };

  /**
   * A list of sentences, changed by sentence: the ones both lists have, in the order both have
   * them, stay as they're written, and so does every comment among them. Between those, a
   * sentence is written over where one was, taken out, or put in.
   */
  const changeList = (path: readonly string[], name: string, was: readonly StoredMemoryEntry[], will: readonly StoredMemoryEntry[], emptied: "stays" | "goes"): void => {
    if (same(was, will)) return;
    const listPath = [...path, name];
    const whole = (): void => setName(path, name, (indent) => listText(will, indent, style), will.map(entryFileValue));
    const list = at(listPath);
    if (!list) {
      if (will.length > 0) whole();
      return;
    }
    if (will.length === 0 && emptied === "goes") {
      removeName(path, name);
      return;
    }
    // Not the list `was` says, which a text that reads as `before` never has: written whole.
    if (list.type !== "array" || (list.children?.length ?? 0) !== was.length) {
      whole();
      return;
    }
    // Part by part from the last one back, so each sentence before it is still where its number says.
    const stay = [[-1, -1] as const, ...sentencesThatStay(was, will), [was.length, will.length] as const];
    for (let part = stay.length - 1; part > 0; part -= 1) {
      const [[wasFrom, willFrom], [wasTo, willTo]] = [stay[part - 1] ?? [-1, -1], stay[part] ?? [-1, -1]];
      const [first, gone, come] = [wasFrom + 1, wasTo - wasFrom - 1, willTo - willFrom - 1];
      const inPlace = Math.min(gone, come);
      const wanted = (index: number) => will[willFrom + 1 + index - first];
      for (let index = first; index < first + inPlace; index += 1) {
        const [node, entry] = [at(listPath)?.children?.[index], wanted(index)];
        if (node && entry) next = applyEdits(next, [{ offset: node.offset, length: node.length, content: sentenceText(entry) }]);
      }
      for (let index = first + gone - 1; index >= first + inPlace; index -= 1) {
        const node = at(listPath);
        if (node) next = withoutLineIn(next, node, index) ?? withoutValueIn(next, node, index);
      }
      for (let index = first + inPlace; index < first + come; index += 1) {
        const [node, entry] = [at(listPath), wanted(index)];
        if (node && entry) next = withLineIn(next, node, index, () => sentenceText(entry), style) ?? applyEdits(next, modify(next, [...listPath, index], entryFileValue(entry), { formattingOptions, isArrayInsertion: true }));
      }
    }
    closeEmpty(listPath);
  };

  const [knew, knows] = [knowledgeAsKept(before), knowledgeAsKept(after)];
  if (!skip.includes(KNOWLEDGE) && !same(knew, knows)) {
    // Nothing known: the object stays, and the comment above it, with its list emptied.
    if (knows !== null || at([KNOWLEDGE])) changeList([KNOWLEDGE], "knows", knew?.entries ?? [], knows?.entries ?? [], "stays");
  }

  for (const field of AGENT_NAMES) {
    const [was, will] = [fieldAsKept(before.fields[field]), fieldAsKept(after.fields[field])];
    if (skip.includes(field) || same(was, will)) continue;
    const path = ["fields", field];
    if (!will) removeName(["fields"], field);
    else if (!was || !at(path)) setName(["fields"], field, (indent) => fieldText(will, indent, style), fieldFileValue(will));
    else {
      const [from, to] = [fieldFileValue(was), fieldFileValue(will)];
      for (const name of ["task", "on", "mayAsk", "follows"]) {
        if (same(from[name], to[name])) continue;
        if (to[name] === undefined) removeName(path, name);
        else setName(path, name, () => JSON.stringify(to[name]), to[name]);
      }
      // Left out: the rules sluis comes with; [] keeps nothing in mind, so it stays written.
      const [wasList, willList] = [was.entries, will.entries];
      if (willList === null) {
        if (at([...path, "keepsInMind"])) removeName(path, "keepsInMind");
      } else if (wasList === null || !at([...path, "keepsInMind"])) setName(path, "keepsInMind", (indent) => listText(willList, indent, style), willList.map(entryFileValue));
      else changeList(path, "keepsInMind", wasList, willList, "stays");
    }
  }
  return next;
}
