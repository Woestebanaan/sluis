/**
 * The filters as one line of text (PLAN.md M22), in the shape Jira's JQL and Azure DevOps's WIQL
 * share, over this app's own fields for both tools:
 *
 *   project in (SHOP) and status in (todo, "in progress") and (assignee = me or tag = urgent)
 *   also SHOP-14, children of #1207
 *
 * The query stays a structure (Query); this reads and writes it. parseQueryText puts what the
 * filter bar's fields can show into the flat fields and the rest into `where`, so the line and
 * the chips stay in step; `also` is the exceptions (PLAN.md M21). printQueryText writes any
 * query so that parsing it gives the same query back.
 *
 * What it takes from JQL and WIQL, and where it differs, is in docs/notes/query-language.md. The
 * one difference to know: "assignee != x" also finds items without an assignee.
 *
 * Written by hand, with no parser library: the grammar is small, and the errors can say what to
 * do next in plain words.
 */
import { KIND_LABELS, SOURCE_LABELS, STATUS_LABELS } from "./board";
import { isDay } from "./dates";
import { idsNow, typedItemIds, type IdConnection } from "./ids";
import { itemRef } from "./notifications";
import { UNASSIGNED } from "./query";
import { DAY_COMPARISONS, itemStatusSchema, kindSchema, OFFERED_SOURCES, querySchema, systemOfItemId, type Condition, type DayComparison, type Query, type Source, type Where } from "./schemas";

/** The names a query's ids go by on screen, so the text can say "Sanne" and "Sprint 12". All optional: without them, ids stay ids. */
export interface QueryNames {
  /** Project keys: a project is checked against them and written as its key. */
  projects?: readonly string[];
  people?: readonly { id: string; name: string }[];
  sprints?: readonly { id: string; name: string }[];
  /** The people that are me, for `assignee = me`. */
  me?: readonly string[];
  /** The tools in use (tools-in-use.ts): the ones a wrong name is answered with. Any tool sluis knows is read all the same, so a line written before one went still reads. */
  tools?: readonly Source[];
  /**
   * The connections in use: an id typed as its tool writes it, "SHOP-14", is the item of its
   * tool's connection (ids.ts). `connection = work` is checked against them, by name or by what
   * the connection is called, and written as its name.
   */
  connections?: readonly (IdConnection & { title?: string | undefined })[];
}

/**
 * Text that isn't a query. `at` is where, counted from 0, for a mark under the line. `about`:
 * what of an agent's query it is, its `where` or its `connections` (queryProblem).
 */
export class QueryTextError extends Error {
  constructor(
    message: string,
    readonly at: number,
    readonly about: "where" | "connections" = "where",
  ) {
    super(message);
    this.name = "QueryTextError";
  }
}

/** What goes back to a model whose query couldn't be read: which part, what's wrong, and what to do. */
export const queryProblem = (error: QueryTextError): string => `That ${error.about} isn't right: ${error.message}`;

/**
 * The connections a value names: by its name first, else by what it's called, which can be its
 * tool's name and so more than one. Without connections to check against it's taken as written.
 */
function connectionsNamed(text: string, at: number, names: QueryNames, about: "where" | "connections"): string[] {
  if (!names.connections) return [text];
  const wanted = text.trim().toLowerCase();
  const named = names.connections.filter((one) => one.name.toLowerCase() === wanted);
  const found = named.length > 0 ? named : names.connections.filter((one) => one.title?.toLowerCase() === wanted);
  if (found.length > 0) return found.map((one) => one.name);
  const known = names.connections.map((one) => one.name);
  throw new QueryTextError(known.length > 0 ? `There's no connection "${text}". The connections are: ${known.slice(0, 20).join(", ")}${known.length > 20 ? ", …" : ""}.` : `There's no connection "${text}": nothing is read from a tool yet.`, at, about);
}

/**
 * An agent's `connections` as the names they are: a model writes "Jira" or "WORK" as readily as
 * the name, and one that isn't a connection would find nothing without saying why. Throws a
 * QueryTextError that names the ones there are.
 */
export function connectionsSaid(values: readonly string[], names: QueryNames): string[] {
  return [...new Set(values.flatMap((value) => connectionsNamed(value, 0, names, "connections")))];
}

/** The fields a query can ask about, as the filter bar names them. */
export const QUERY_TEXT_FIELDS = ["tool", "connection", "project", "kind", "status", "assignee", "sprint", "tag", "text", "updated", "start", "end", "id", "parent", "drafted", "planned", "blocked", "blocking", "duplicates"] as const;
type Field = (typeof QUERY_TEXT_FIELDS)[number];

/** The fields that are yes or no. */
const YES_NO_FIELDS: readonly Field[] = ["drafted", "planned", "blocked", "blocking", "duplicates"];
const isYesNo = (field: Field): field is "drafted" | "planned" | "blocked" | "blocking" | "duplicates" => YES_NO_FIELDS.includes(field);

/** Other names people write for the same fields, from JQL and from habit. */
const FIELD_ALIASES: Record<string, Field> = {
  source: "tool",
  connections: "connection",
  label: "tag",
  labels: "tag",
  tags: "tag",
  key: "id",
  issue: "id",
  issuekey: "id",
  item: "id",
  words: "text",
  // What the tools and the agent's rows call them.
  startdate: "start",
  enddate: "end",
  due: "end",
  duedate: "end",
};

const KEYWORDS = new Set(["and", "or", "not", "in", "is", "empty", "also", "children", "of"]);

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

interface Token {
  kind: "word" | "string" | "op" | "(" | ")" | "," | "end";
  text: string;
  at: number;
}

const OPERATORS = ["!=", "!~", ">=", "<=", "=", "~", ">", "<"];
/** What ends a bare word: space, brackets, a comma, a quote, or the start of an operator. */
const WORD_END = /[\s(),"'=~<>]/;

function tokens(text: string): Token[] {
  const found: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const character = text[at]!;
    if (/\s/.test(character)) {
      at += 1;
      continue;
    }
    if (character === "(" || character === ")" || character === ",") {
      found.push({ kind: character, text: character, at });
      at += 1;
      continue;
    }
    const operator = OPERATORS.find((candidate) => text.startsWith(candidate, at));
    if (operator) {
      found.push({ kind: "op", text: operator, at });
      at += operator.length;
      continue;
    }
    if (character === '"' || character === "'") {
      let value = "";
      let end = at + 1;
      for (; end < text.length && text[end] !== character; end++) {
        // A backslash keeps a quote or a backslash as it's written. Before anything else it's itself, as in a sprint's path.
        if (text[end] === "\\" && end + 1 < text.length && /["'\\]/.test(text[end + 1]!)) end += 1;
        value += text[end];
      }
      if (end >= text.length) throw new QueryTextError(`The quote at ${at + 1} isn't closed. Put another ${character} after the value.`, at);
      found.push({ kind: "string", text: value, at });
      at = end + 1;
      continue;
    }
    let end = at;
    while (end < text.length && !WORD_END.test(text[end]!) && !(text[end] === "!" && (text[end + 1] === "=" || text[end + 1] === "~"))) end += 1;
    if (end === at) throw new QueryTextError(`Unexpected ${character} at ${at + 1}.`, at);
    found.push({ kind: "word", text: text.slice(at, end), at });
    at = end;
  }
  found.push({ kind: "end", text: "", at: text.length });
  return found;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** Letters and digits only, lowercased: "In progress", "in_progress" and "in-progress" are one value. */
const plain = (value: string) => value.toLowerCase().replace(/[\s_-]+/g, "");

function oneOf<T extends string>(what: string, options: readonly T[], labels: Record<T, string>, extra: Record<string, T>, token: Token, offered: readonly T[] = options): T {
  const wanted = plain(token.text);
  const found = options.find((option) => plain(option) === wanted || plain(labels[option]) === wanted) ?? extra[wanted];
  if (found) return found;
  throw new QueryTextError(`"${token.text}" isn't ${what}. It's one of: ${offered.map((option) => writeValue(labels[option].toLowerCase())).join(", ")}.`, token.at);
}

/** The ids a name stands for: everyone (or every sprint) called exactly that, or the one name it's part of. */
function idsNamed(what: "person" | "sprint", known: readonly { id: string; name: string }[], token: Token): string[] {
  const wanted = token.text.trim().toLowerCase();
  if (known.some((entry) => entry.id === token.text)) return [token.text];
  // An id the names don't hold (a sprint that's over, a person who left) is still an id: people's are emails, sprints' name their tool.
  if (what === "person" ? /^\S+@\S+$/.test(token.text) : systemOfItemId(token.text) !== undefined) return [token.text];
  const exact = known.filter((entry) => entry.name.toLowerCase() === wanted);
  if (exact.length > 0) return exact.map((entry) => entry.id);
  const partial = known.filter((entry) => entry.name.toLowerCase().includes(wanted));
  const names = [...new Set(partial.map((entry) => entry.name))];
  if (names.length === 1) return partial.map((entry) => entry.id);
  if (names.length > 1) {
    throw new QueryTextError(`"${token.text}" fits more than one ${what}: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""}. Write the whole name, in quotes if it has spaces.`, token.at);
  }
  throw new QueryTextError(what === "person" ? `No one is called "${token.text}". Write a name as the Assignee filter shows it, or "me".` : `There's no sprint called "${token.text}". Write a name as the Sprint filter shows it.`, token.at);
}

/**
 * "SHOP-14", "#1207" and "acme/shop#12" as the ids items have: "jira:work/SHOP-14",
 * "ado:azureDevOps/1207", "gh:acme/shop#12". An id written in full stays as it is, and the short
 * form from before gets its connection.
 */
function itemIdOf(token: Token, names: QueryNames): string {
  return itemIdsOf(token, names)[0]!;
}

/**
 * The same in every connection of its tool (PLAN.md M40): two sites each have a SHOP-14, so a
 * condition on what I typed finds it on whichever it is. The first connection's first.
 */
function itemIdsOf(token: Token, names: QueryNames): [string, ...string[]] {
  const value = token.text.trim();
  const [first, ...others] = systemOfItemId(value) !== undefined ? idsNow(value, names.connections) : /^(new|group):./.test(value) ? [value] : typedItemIds(value, names.connections);
  if (first !== undefined) return [first, ...others];
  throw new QueryTextError(`"${token.text}" isn't an item's id. An id looks like SHOP-14 or #1207.`, token.at);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function momentOf(token: Token): string {
  const value = token.text.trim();
  const moment = DAY.test(value) ? `${value}T00:00:00Z` : value;
  if ((DAY.test(value) || MOMENT.test(value)) && !Number.isNaN(Date.parse(moment))) return moment;
  throw new QueryTextError(`"${token.text}" isn't a date. Write a day such as 2026-11-01.`, token.at);
}

/** A day to compare `start` or `end` with. A moment is taken as the day it's written on. */
function dayOf(token: Token): string {
  const value = token.text.trim();
  const day = MOMENT.test(value) ? value.slice(0, 10) : value;
  if (isDay(day)) return day;
  throw new QueryTextError(`"${token.text}" isn't a day. Write one such as 2026-11-01.`, token.at);
}

function yesOrNo(field: Field, token: Token): boolean {
  const value = token.text.toLowerCase();
  if (value === "yes" || value === "true") return true;
  if (value === "no" || value === "false") return false;
  throw new QueryTextError(`${field} is yes or no, not "${token.text}".`, token.at);
}

/** A value of a field that takes a list, as the query holds it. A name can stand for more than one id. */
function valuesOf(field: Field, token: Token, names: QueryNames): string[] {
  switch (field) {
    case "tool":
      return [oneOf("a tool", OFFERED_SOURCES, SOURCE_LABELS, { ado: "azure-devops", azure: "azure-devops", devops: "azure-devops" }, token, names.tools && names.tools.length > 0 ? names.tools : OFFERED_SOURCES)];
    case "kind":
      return [oneOf("a kind", kindSchema.options, KIND_LABELS, {}, token)];
    case "status":
      return [oneOf("a status", itemStatusSchema.options, STATUS_LABELS, {}, token)];
    case "connection":
      return connectionsNamed(token.text, token.at, names, "where");
    case "project": {
      if (!names.projects) return [token.text];
      const found = names.projects.find((key) => key.toLowerCase() === token.text.toLowerCase());
      if (found) return [found];
      throw new QueryTextError(`There's no project "${token.text}". The projects are: ${names.projects.slice(0, 20).join(", ")}${names.projects.length > 20 ? ", …" : ""}.`, token.at);
    }
    case "assignee": {
      const value = token.text.toLowerCase();
      if (token.kind === "word" && value === "me") {
        if (names.me && names.me.length > 0) return [...names.me];
        throw new QueryTextError(`I don't know which person you are, so "me" doesn't work here. Write the name instead.`, token.at);
      }
      // In quotes it's a name first: with no one called exactly that, it's the word all the same (the agent's model quotes it).
      const nobody = value === "unassigned" || value === "nobody" || value === "none";
      if (nobody && (token.kind === "word" || !names.people?.some((person) => person.id === token.text || person.name.toLowerCase() === value))) return [UNASSIGNED];
      return names.people ? idsNamed("person", names.people, token) : [token.text];
    }
    case "sprint":
      return names.sprints ? idsNamed("sprint", names.sprints, token) : [token.text];
    case "tag":
      return [token.text];
    case "id":
    case "parent":
      return itemIdsOf(token, names);
    default:
      throw new QueryTextError(`${field} doesn't take a list of values.`, token.at);
  }
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const LIST_FIELDS: readonly Field[] = ["tool", "connection", "project", "kind", "status", "assignee", "sprint", "tag", "id", "parent"];
const EMPTY_FIELDS: readonly Field[] = ["assignee", "sprint", "tag", "parent", "start", "end"];
const isDayField = (field: Field): field is "start" | "end" => field === "start" || field === "end";

const not = (where: Where): Where => ({ not: where });

class Parser {
  private index = 0;
  constructor(
    private readonly all: Token[],
    private readonly names: QueryNames,
  ) {}

  private get token(): Token {
    return this.all[this.index]!;
  }
  /** Whether the next token is of this kind. A method, so a check before a step says nothing about the token after it. */
  private at(kind: Token["kind"]): boolean {
    return this.token.kind === kind;
  }
  private next(): Token {
    const token = this.token;
    if (token.kind !== "end") this.index += 1;
    return token;
  }
  private word(text: string): boolean {
    return this.token.kind === "word" && this.token.text.toLowerCase() === text;
  }
  private take(text: string): boolean {
    if (!this.word(text)) return false;
    this.index += 1;
    return true;
  }
  private said(token: Token): string {
    return token.kind === "end" ? "the end" : `"${token.text}"`;
  }

  /** The whole text: conditions, then `also` and the exceptions. */
  query(): { where?: Where; also: { ids: string[]; childrenOf: string[] } } {
    const also = { ids: [] as string[], childrenOf: [] as string[] };
    const where = this.at("end") || this.word("also") ? undefined : this.or();
    if (this.take("also")) {
      do {
        if (this.take("children")) {
          if (!this.take("of")) throw new QueryTextError(`After "children" comes "of" and an item's id: children of SHOP-14.`, this.token.at);
          also.childrenOf.push(itemIdOf(this.value("an item's id"), this.names));
        } else {
          also.ids.push(itemIdOf(this.value("an item's id, or children of an item"), this.names));
        }
      } while (this.at(",") && this.next());
    }
    if (!this.at("end")) {
      const token = this.token;
      if (token.kind === ")") throw new QueryTextError(`The ) at ${token.at + 1} has no ( before it.`, token.at);
      throw new QueryTextError(`Unexpected ${this.said(token)} at ${token.at + 1}. Join conditions with "and" or "or", and put a value with spaces in quotes.`, token.at);
    }
    return { ...(where ? { where } : {}), also };
  }

  private or(): Where {
    const parts = [this.and()];
    while (this.take("or")) parts.push(this.and());
    return parts.length === 1 ? parts[0]! : { or: parts };
  }

  private and(): Where {
    const parts = [this.unary()];
    while (this.take("and")) parts.push(this.unary());
    return parts.length === 1 ? parts[0]! : { and: parts };
  }

  private unary(): Where {
    if (this.take("not")) return not(this.unary());
    if (this.at("(")) {
      const open = this.next();
      const inside = this.or();
      if (this.at("end")) throw new QueryTextError(`The ( at ${open.at + 1} isn't closed. Put a ) after what it holds.`, open.at);
      // Anything else where the ) should be is mostly the second word of a value: tag = tech debt.
      if (!this.at(")")) throw new QueryTextError(`Unexpected ${this.said(this.token)} at ${this.token.at + 1}. Join conditions with "and" or "or", and put a value with spaces in quotes.`, this.token.at);
      this.next();
      return inside;
    }
    return this.condition();
  }

  private value(what: string): Token {
    const token = this.token;
    if (token.kind !== "word" && token.kind !== "string") throw new QueryTextError(`Expected ${what} at ${token.at + 1}, not ${this.said(token)}.`, token.at);
    return this.next();
  }

  private field(): { field: Field; token: Token } {
    const token = this.token;
    const name = token.text.toLowerCase();
    const field = token.kind === "word" ? ((QUERY_TEXT_FIELDS as readonly string[]).includes(name) ? (name as Field) : FIELD_ALIASES[name]) : undefined;
    if (!field) {
      const what = token.kind === "end" ? "A condition is missing at the end" : token.kind === "word" && !KEYWORDS.has(name) ? `Unknown field "${token.text}" at ${token.at + 1}` : `Expected a field at ${token.at + 1}, not ${this.said(token)}`;
      throw new QueryTextError(`${what}. Fields: ${QUERY_TEXT_FIELDS.join(", ")}.`, token.at);
    }
    this.next();
    return { field, token };
  }

  private values(field: Field): string[] {
    if (!this.at("(")) throw new QueryTextError(`After "in" come the values in brackets: ${field} in (a, b).`, this.token.at);
    this.next();
    const values: string[] = [];
    do values.push(...valuesOf(field, this.value("a value"), this.names));
    while (this.at(",") && this.next());
    if (!this.at(")")) throw new QueryTextError(`Expected , or ) at ${this.token.at + 1}, not ${this.said(this.token)}. A value with spaces goes in quotes.`, this.token.at);
    this.next();
    return values;
  }

  private condition(): Where {
    const { field, token } = this.field();
    const among = (values: string[]): Condition => ({ field, in: [...new Set(values)] }) as Condition;

    if (this.take("is")) {
      const negated = this.take("not");
      if (!this.take("empty")) throw new QueryTextError(`After "is" comes "empty" or "not empty": ${field} is empty.`, this.token.at);
      if (!EMPTY_FIELDS.includes(field)) throw new QueryTextError(`${field} always has a value, so "is empty" doesn't fit it. It fits: ${EMPTY_FIELDS.join(", ")}.`, token.at);
      const empty = { field, empty: true } as Condition;
      return negated ? not(empty) : empty;
    }
    if (this.word("not") || this.word("in")) {
      const negated = this.take("not");
      if (!this.take("in")) throw new QueryTextError(`After "${field} not" comes "in": ${field} not in (a, b).`, this.token.at);
      if (!LIST_FIELDS.includes(field)) throw new QueryTextError(`${field} doesn't take a list. ${usage(field)}`, token.at);
      const condition = among(this.values(field));
      return negated ? not(condition) : condition;
    }
    const operator = this.token;
    if (operator.kind !== "op") throw new QueryTextError(`After ${field} comes what to compare it with. ${usage(field)}`, operator.at);
    this.next();
    const negated = operator.text === "!=" || operator.text === "!~";

    if (field === "text") {
      if (!["~", "!~", "=", "!="].includes(operator.text)) throw new QueryTextError(usage(field), operator.at);
      const words = this.value("the words to look for").text.trim();
      if (!words) throw new QueryTextError(`text needs words to look for: text ~ "checkout".`, operator.at);
      const condition: Condition = { field: "text", has: words };
      return negated ? not(condition) : condition;
    }
    if (field === "updated") {
      if (operator.text !== ">=" && operator.text !== "<") throw new QueryTextError(usage(field), operator.at);
      const moment = momentOf(this.value("a day"));
      return operator.text === ">=" ? { field: "updated", since: moment } : { field: "updated", before: moment };
    }
    if (isDayField(field)) {
      const compare = operator.text === "!=" ? "=" : operator.text;
      if (!(DAY_COMPARISONS as readonly string[]).includes(compare)) throw new QueryTextError(usage(field), operator.at);
      const condition: Condition = { field, compare: compare as DayComparison, day: dayOf(this.value("a day")) };
      return negated ? not(condition) : condition;
    }
    if (isYesNo(field)) {
      if (operator.text !== "=" && operator.text !== "!=") throw new QueryTextError(usage(field), operator.at);
      const yes = yesOrNo(field, this.value("yes or no")) !== negated;
      const condition: Condition = { field, is: true };
      return yes ? condition : not(condition);
    }
    if (operator.text !== "=" && operator.text !== "!=") throw new QueryTextError(`${field} doesn't compare with ${operator.text}. ${usage(field)}`, operator.at);
    const condition = among(valuesOf(field, this.value("a value"), this.names));
    return negated ? not(condition) : condition;
  }
}

/** How a field is written, for an error that says what to do next. */
function usage(field: Field): string {
  if (field === "text") return `Write text ~ "words", or text !~ "words".`;
  if (field === "updated") return `Write updated >= 2026-11-01, or updated < 2026-11-01.`;
  if (isDayField(field)) return `Write ${field} < 2026-11-01 (also <=, =, >=, >), or ${field} is empty.`;
  if (isYesNo(field)) return `Write ${field} = yes, or ${field} = no.`;
  return `Write ${field} = a value, ${field} != a value, or ${field} in (a, b)${EMPTY_FIELDS.includes(field) ? `, or ${field} is empty` : ""}.`;
}

// ---------------------------------------------------------------------------
// From conditions to the flat fields, and back
// ---------------------------------------------------------------------------

type Flat = Pick<Query, "sources" | "connections" | "projects" | "kinds" | "status" | "assigneeIds" | "sprintIds" | "labels" | "labelsMatch" | "unlabeled" | "text" | "updatedSince" | "drafted" | "planned" | "duplicates">;

const isCondition = (where: Where): where is Condition => "field" in where;
const listOf = (where: Where, field: Field): string[] | undefined => (isCondition(where) && where.field === field && "in" in where ? [...where.in] : undefined);
const isEmptyOf = (where: Where, field: Field): boolean => isCondition(where) && where.field === field && "empty" in where;
const isYes = (where: Where, field: Field): boolean => isCondition(where) && where.field === field && "is" in where;

/** "a or b" where one side is `field is empty` and the other fits `rest`: the other side. */
function orEmpty<T>(where: Where, field: Field, rest: (other: Where) => T | undefined): T | undefined {
  if (!("or" in where) || where.or.length !== 2) return undefined;
  const [first, second] = where.or as [Where, Where];
  if (isEmptyOf(second, field)) return rest(first);
  if (isEmptyOf(first, field)) return rest(second);
  return undefined;
}

/** `tag = a and tag = b`: the tags of an "all of them", when that's what it is. */
function allTags(where: Where): string[] | undefined {
  if (!("and" in where) || where.and.length < 2) return undefined;
  const tags = where.and.map((part) => listOf(part, "tag"));
  return tags.every((list) => list?.length === 1) ? tags.map((list) => list![0]!) : undefined;
}

/**
 * What the filter bar's fields can show goes to the flat fields, each at most once; the rest
 * stays conditions. Together they say what `where` said: the top level is an "and", and its
 * parts can be taken in any order.
 */
function lift(where: Where | undefined): { flat: Flat; rest: Where | undefined } {
  const flat: Flat = {};
  const rest: Where[] = [];
  const parts = where === undefined ? [] : "and" in where ? where.and : [where];

  // Two or more single tags at the top are "all of them", unless tags come another way too.
  const singles = parts.filter((part) => listOf(part, "tag")?.length === 1);
  const otherTags = parts.some((part) => !singles.includes(part) && (listOf(part, "tag") !== undefined || isEmptyOf(part, "tag") || orEmpty(part, "tag", (other) => listOf(other, "tag") ?? allTags(other)) !== undefined));
  const all = singles.length >= 2 && !otherTags ? singles : [];
  if (all.length > 0) {
    flat.labels = all.map((part) => listOf(part, "tag")![0]!);
    flat.labelsMatch = "all";
  }

  for (const part of parts) {
    if (all.includes(part)) continue;
    const list = (field: Field) => listOf(part, field);
    const tagsOrNone = orEmpty(part, "tag", (other) => (listOf(other, "tag") ? { labels: listOf(other, "tag")!, all: false } : allTags(other) ? { labels: allTags(other)!, all: true } : undefined));
    const peopleOrNone = orEmpty(part, "assignee", (other) => listOf(other, "assignee"));
    const tagless = flat.labels === undefined && flat.unlabeled === undefined;
    if (list("tool") && !flat.sources) flat.sources = list("tool") as Flat["sources"];
    else if (list("connection") && !flat.connections) flat.connections = list("connection");
    else if (list("project") && !flat.projects) flat.projects = list("project");
    else if (list("kind") && !flat.kinds) flat.kinds = list("kind") as Flat["kinds"];
    else if (list("status") && !flat.status) flat.status = list("status") as Flat["status"];
    else if (list("sprint") && !flat.sprintIds) flat.sprintIds = list("sprint");
    else if (list("assignee") && !flat.assigneeIds) flat.assigneeIds = list("assignee");
    else if (isEmptyOf(part, "assignee") && !flat.assigneeIds) flat.assigneeIds = [UNASSIGNED];
    else if (peopleOrNone && !flat.assigneeIds) flat.assigneeIds = [...peopleOrNone.filter((id) => id !== UNASSIGNED), UNASSIGNED];
    else if (list("tag") && tagless) flat.labels = list("tag");
    else if (isEmptyOf(part, "tag") && tagless) flat.unlabeled = true;
    else if (tagsOrNone && tagless) {
      flat.labels = tagsOrNone.labels;
      flat.unlabeled = true;
      if (tagsOrNone.all) flat.labelsMatch = "all";
    } else if (isCondition(part) && "has" in part && flat.text === undefined) flat.text = part.has;
    else if (isCondition(part) && "since" in part && flat.updatedSince === undefined) flat.updatedSince = part.since;
    else if (isYes(part, "drafted") && !flat.drafted) flat.drafted = true;
    else if (isYes(part, "planned") && !flat.planned) flat.planned = true;
    // The Filter menu's Possible duplicates: Only is yes, Hide is no.
    else if (isYes(part, "duplicates") && flat.duplicates === undefined) flat.duplicates = true;
    else if ("not" in part && isYes(part.not, "duplicates") && flat.duplicates === undefined) flat.duplicates = false;
    else rest.push(part);
  }
  return { flat, rest: rest.length === 0 ? undefined : rest.length === 1 ? rest[0] : { and: rest } };
}

/** The flat fields as conditions, in the filter bar's order: what printQueryText writes before `where`. */
function conditionsOfFlat(query: Query): Where[] {
  const parts: Where[] = [];
  const among = (field: Field, values: readonly string[] | undefined) => {
    if (values && values.length > 0) parts.push({ field, in: [...values] } as Condition);
  };
  among("tool", query.sources);
  among("connection", query.connections);
  among("project", query.projects);
  among("kind", query.kinds);
  among("status", query.status);
  if (query.assigneeIds && query.assigneeIds.length > 0) {
    const people = query.assigneeIds.filter((id) => id !== UNASSIGNED);
    const nobody: Condition = { field: "assignee", empty: true };
    if (people.length === query.assigneeIds.length) among("assignee", people);
    else parts.push(people.length === 0 ? nobody : { or: [{ field: "assignee", in: people }, nobody] });
  }
  among("sprint", query.sprintIds);
  const labels = query.labels ?? [];
  if (labels.length > 0 || query.unlabeled) {
    const all = query.labelsMatch === "all" && labels.length >= 2;
    const tagged: Where | undefined = labels.length === 0 ? undefined : all ? { and: labels.map((label): Condition => ({ field: "tag", in: [label] })) } : { field: "tag", in: labels };
    const none: Condition = { field: "tag", empty: true };
    if (!query.unlabeled) {
      // "All of them" at the top is plain conditions, one a tag.
      if (tagged && "and" in tagged) parts.push(...tagged.and);
      else if (tagged) parts.push(tagged);
    } else parts.push(tagged ? { or: [tagged, none] } : none);
  }
  const words = query.text?.trim();
  if (words) parts.push({ field: "text", has: words });
  if (query.updatedSince) parts.push({ field: "updated", since: query.updatedSince });
  if (query.drafted) parts.push({ field: "drafted", is: true });
  if (query.planned) parts.push({ field: "planned", is: true });
  if (query.duplicates !== undefined) parts.push(query.duplicates ? { field: "duplicates", is: true } : { not: { field: "duplicates", is: true } });
  if (query.parentId) parts.push({ field: "parent", in: [query.parentId] });
  return parts;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const BARE = /^[^\s(),"'=~<>!\\]+$/;

/** A value as the text takes it: bare when it can be, in quotes otherwise. */
function writeValue(value: string): string {
  return BARE.test(value) && !KEYWORDS.has(value.toLowerCase()) ? value : `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

const STATUS_WORDS: Record<string, string> = { todo: "todo", in_progress: "in progress", done: "done", removed: "removed" };

/**
 * Ids as names. A name is only written when it stands for exactly the ids it would be read
 * back as: everyone (or every sprint) of that name is in the list. Otherwise the id stays.
 */
function namesFor(ids: readonly string[], known: readonly { id: string; name: string }[] | undefined, me: readonly string[] | undefined): string[] {
  const left = new Set(ids);
  const written: string[] = [];
  if (me && me.length > 0 && me.every((id) => left.has(id))) {
    written.push("me");
    for (const id of me) left.delete(id);
  }
  for (const id of ids) {
    if (!left.has(id)) continue;
    const name = known?.find((entry) => entry.id === id)?.name;
    const lower = name?.trim().toLowerCase();
    const sameName = name === undefined ? [] : known!.filter((entry) => entry.name.toLowerCase() === lower);
    // Read back, the name has to find these ids and nothing else: no one else's name holds it, and it isn't a word with a meaning of its own.
    const clear = name !== undefined && lower !== "" && !["me", "unassigned", "nobody", "none"].includes(lower!) && !known!.some((entry) => entry.id === name) && sameName.every((entry) => left.has(entry.id));
    if (clear) {
      written.push(writeValue(name!));
      for (const entry of sameName) left.delete(entry.id);
    } else {
      written.push(writeValue(id));
      left.delete(id);
    }
  }
  return written;
}

function writeList(field: Field, values: readonly string[], names: QueryNames): string[] {
  switch (field) {
    case "status":
      return values.map((value) => writeValue(STATUS_WORDS[value] ?? value));
    case "assignee":
      return namesFor(values, names.people, names.me);
    case "sprint":
      return namesFor(values, names.sprints, undefined);
    case "id":
    case "parent":
      // One item's id in each connection of its tool is written once, as it was typed.
      return [...new Set(values.map((value) => writeValue(itemRef(value))))];
    default:
      return values.map(writeValue);
  }
}

/** A moment as the day it starts, when it's a day's first moment in UTC. */
const writeMoment = (moment: string) => (/T00:00(:00(\.0+)?)?(Z|\+00:00)$/.test(moment) ? moment.slice(0, 10) : moment);

function writeCondition(condition: Condition, negated: boolean, names: QueryNames): string {
  if ("empty" in condition) return `${condition.field} is ${negated ? "not " : ""}empty`;
  if ("has" in condition) return `text ${negated ? "!~" : "~"} "${condition.has.replace(/[\\"]/g, "\\$&")}"`;
  if ("since" in condition) return `${negated ? "not " : ""}updated >= ${writeMoment(condition.since)}`;
  if ("before" in condition) return `${negated ? "not " : ""}updated < ${writeMoment(condition.before)}`;
  if ("day" in condition) return condition.compare === "=" ? `${condition.field} ${negated ? "!=" : "="} ${condition.day}` : `${negated ? "not " : ""}${condition.field} ${condition.compare} ${condition.day}`;
  if ("is" in condition) return `${condition.field} = ${negated ? "no" : "yes"}`;
  const values = writeList(condition.field, condition.in, names);
  if (values.length === 1) return `${condition.field} ${negated ? "!=" : "="} ${values[0]}`;
  return `${condition.field} ${negated ? "not in" : "in"} (${values.join(", ")})`;
}

/**
 * `inside`: what it sits in, which decides whether it needs brackets. "not" binds tightest, then
 * "and", then "or"; an "and" inside an "and" and an "or" inside an "or" keep their brackets, so
 * the text reads back as the same conditions.
 */
function writeWhere(where: Where, inside: "top" | "or" | "and" | "not", names: QueryNames): string {
  if ("and" in where) {
    const text = where.and.map((part) => writeWhere(part, "and", names)).join(" and ");
    return inside === "top" || inside === "or" ? text : `(${text})`;
  }
  if ("or" in where) {
    const text = where.or.map((part) => writeWhere(part, "or", names)).join(" or ");
    return inside === "top" ? text : `(${text})`;
  }
  if ("not" in where) return isCondition(where.not) ? writeCondition(where.not, true, names) : `not ${writeWhere(where.not, "not", names)}`;
  return writeCondition(where, false, names);
}

/**
 * A query as text: the filter bar's filters, then `where`, joined by "and", then `also` and the
 * exceptions. The agent's neighborhood (`around`), `limit` and Hide drafts (`includeDrafts`)
 * aren't in the text; Only drafts is, as `drafted = yes`.
 */
export function printQueryText(query: Query, names: QueryNames = {}): string {
  const parts = [...conditionsOfFlat(query), ...(query.where ? ("and" in query.where ? query.where.and : [query.where]) : [])];
  const filters = parts.map((part) => writeWhere(part, parts.length > 1 ? "and" : "top", names)).join(" and ");
  const exceptions = [...(query.also?.ids ?? []).map((id) => writeValue(itemRef(id))), ...(query.also?.childrenOf ?? []).map((id) => `children of ${writeValue(itemRef(id))}`)];
  return [filters, exceptions.length > 0 ? `also ${exceptions.join(", ")}` : ""].filter(Boolean).join(" ");
}

/**
 * Text as conditions alone, none of them moved to a flat field: what the agent writes in its
 * tools' `where`, beside the flat fields it fills in itself (PLAN.md M22, part 4). Undefined for
 * empty text. Exceptions don't belong here: the tools have `also` for them.
 */
export function conditionsFromText(text: string, names: QueryNames = {}): Where | undefined {
  const parsed = new Parser(tokens(text), names).query();
  if (parsed.also.ids.length > 0 || parsed.also.childrenOf.length > 0) throw new QueryTextError(`"also" doesn't go in where. Put the items in the also field: also.ids, or also.childrenOf.`, Math.max(0, text.toLowerCase().indexOf("also")));
  if (!parsed.where) return undefined;
  const checked = querySchema.safeParse({ where: parsed.where });
  if (!checked.success) throw new QueryTextError(checked.error.issues[0]?.message ?? "That isn't a condition this app can run.", 0);
  return parsed.where;
}

/**
 * Text as a query: the flat fields the filter bar shows, `where` for the rest, and `also`.
 * Throws a QueryTextError that says what's wrong and where. Empty text is no filters.
 */
export function parseQueryText(text: string, names: QueryNames = {}): Query {
  const parsed = new Parser(tokens(text), names).query();
  const { flat, rest } = lift(parsed.where);
  const query: Query = {
    ...flat,
    ...(rest ? { where: rest } : {}),
    ...(parsed.also.ids.length > 0 || parsed.also.childrenOf.length > 0
      ? { also: { ...(parsed.also.ids.length > 0 ? { ids: [...new Set(parsed.also.ids)] } : {}), ...(parsed.also.childrenOf.length > 0 ? { childrenOf: [...new Set(parsed.also.childrenOf)] } : {}) } }
      : {}),
  };
  const checked = querySchema.safeParse(query);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    const about = issue?.path[0] === "also" ? "A view takes at most 100 exceptions of each kind." : (issue?.message ?? "That isn't a query this app can run.");
    throw new QueryTextError(about, 0);
  }
  return checked.data;
}
