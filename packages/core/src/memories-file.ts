/**
 * The shape of memories.jsonc (PLAN.md M30, "Where they're kept"): the file in the data folder
 * that holds what the agent knows and what I changed about each field's agent. It's mine to
 * open in an editor, so it's written to be read: a sentence is a plain text, or an object when
 * it carries who wrote it and when, and nothing in it has an id.
 *
 *   {
 *     "knowledge": { "knows": ["Sprints run two weeks.", { "text": "…", "by": "agent", "at": "…" }] },
 *     "fields": { "title": { "keepsInMind": ["Titles are at most eight words."] }, "newDescription": { "follows": [] } }
 *   }
 *
 * The New item dialog's own agents are fields there too, by their memories' names (`newTitle`,
 * `newDescription`, `newParent`), so `follows` names any memory the same way.
 *
 * This reads the file's value into the memories and says what's wrong in it, memory by memory:
 * one with a mistake isn't read (what was read before stays in use, packages/memories), and the
 * others are. It also gives the value to write for a memory, the words a new file starts with,
 * and the file's JSON schema, so an editor completes and checks it.
 *
 * Pure: the text itself, with its comments, is packages/memories' (file.ts).
 */
import { z } from "zod";
import { AGENT_NAMES, asSluisCameWithIt, ENTRY_AUTHORS, FIELD_AGENTS, FIELD_MEMORY_LIMITS, followsProblem, ownEntries, readsLikeToken, type AgentName, type StoredFieldMemory, type StoredMemoryEntry } from "./field-agents";
import { KNOWLEDGE, KNOWLEDGE_LIMITS, type MemoryName, type StoredKnowledge } from "./knowledge";
import type { StoredMemories } from "./memories";

export const MEMORIES_FILE = "memories.jsonc";

const NEW_ITEM_LIST = AGENT_NAMES.filter((name) => FIELD_AGENTS[name].place === "newItem");
const NEW_ITEM_NAMES = `${NEW_ITEM_LIST.slice(0, -1).join(", ")} and ${NEW_ITEM_LIST.at(-1)}`;
export const MEMORIES_SCHEMA_FILE = "memories.schema.json";

/** Where in the file's value something is: keys and positions from the top. */
export type MemoriesPath = (string | number)[];

interface MemoriesFileProblem {
  message: string;
  /** The memory that isn't read because of it. None: a line that means nothing, which is passed over. */
  memory?: MemoryName;
  path: MemoriesPath;
}

export interface MemoriesReading {
  /** What the value says, without the memories that have a mistake in them. */
  memories: StoredMemories;
  problems: MemoriesFileProblem[];
  /** The memories with a mistake: what was read of them before stays in use. */
  broken: MemoryName[];
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (number: number) => number.toLocaleString("en");
const place = (path: MemoriesPath) => path.map((part, index) => (typeof part === "number" ? `[${part + 1}]` : `${index === 0 ? "" : "."}${part}`)).join("");

/** A list of sentences as the file has it, or the first thing wrong with it. */
function readEntries(value: unknown, path: MemoriesPath, limits: { entry: number; entries: number; entryCount: number }): { entries: StoredMemoryEntry[] } | { problem: string; path: MemoriesPath } {
  if (!Array.isArray(value)) return { problem: `${place(path)} has to be a list of sentences, between [ and ].`, path };
  if (value.length > limits.entryCount) return { problem: `${place(path)} has ${value.length} sentences, and at most ${limits.entryCount} fit. Take some out.`, path };
  const entries: StoredMemoryEntry[] = [];
  const seen = new Set<string>();
  for (const [index, one] of value.entries()) {
    const at: MemoriesPath = [...path, index];
    const wrong = (problem: string) => ({ problem, path: at });
    let entry: StoredMemoryEntry;
    if (typeof one === "string") entry = { text: one.trim(), by: "me", at: null };
    else if (isObject(one)) {
      const extra = Object.keys(one).find((key) => !["text", "by", "at"].includes(key));
      if (extra) return wrong(`${place(at)} has "${extra}", which means nothing there. A sentence is a text, or { "text", "by", "at" }.`);
      if (typeof one.text !== "string") return wrong(`${place(at)} needs its sentence as "text".`);
      if (one.by !== undefined && !ENTRY_AUTHORS.some((author) => author === one.by)) return wrong(`${place(at)}: "by" is "me", "agent" or "sluis".`);
      if (one.at !== undefined && one.at !== null && !z.iso.datetime().safeParse(one.at).success) return wrong(`${place(at)}: "at" is a moment such as "2026-12-14T09:30:00.000Z", or left out.`);
      entry = { text: one.text.trim(), by: one.by === "agent" || one.by === "sluis" ? one.by : "me", at: typeof one.at === "string" ? one.at : null };
    } else return wrong(`${place(at)} has to be a sentence in double quotes.`);
    if (entry.text === "") return wrong(`${place(at)} is empty. Write a sentence there, or take the line out.`);
    if (entry.text.length > limits.entry) return wrong(`${place(at)} is ${count(entry.text.length)} characters, and one sentence is at most ${limits.entry}. Say it shorter.`);
    if (readsLikeToken(entry.text)) return wrong(`${place(at)} reads like a token or a key. A memory is said to the model, so it can't hold one: tokens and keys belong in Settings, under Secrets.`);
    if (seen.has(entry.text.toLowerCase())) return wrong(`${place(at)} is there twice. Once is enough: take one out.`);
    seen.add(entry.text.toLowerCase());
    entries.push(entry);
  }
  const size = entries.reduce((sum, entry) => sum + entry.text.length, 0);
  if (size > limits.entries) return { problem: `${place(path)} is ${count(size)} characters together, and ${count(limits.entries)} fit: it's said to the model every time. Shorten or take out some.`, path };
  return { entries };
}

function readKnowledge(value: unknown): { stored: StoredKnowledge | null } | { problem: string; path: MemoriesPath } {
  const path: MemoriesPath = [KNOWLEDGE];
  if (!isObject(value)) return { problem: `${KNOWLEDGE} has to be an object: { "knows": [ … ] }.`, path };
  // Whether the agent reads it is a setting since 2026-12-14: a switch left in the file says where it went.
  if ("on" in value) return { problem: `${KNOWLEDGE} has "on", which it no longer takes: whether the agent reads it is General knowledge, in Settings, under AI, Memories. Take the line out.`, path: [...path, "on"] };
  const extra = Object.keys(value).find((key) => key !== "knows");
  if (extra) return { problem: `${KNOWLEDGE} has "${extra}", which means nothing there. It takes "knows".`, path: [...path, extra] };
  const read = value.knows === undefined ? { entries: [] } : readEntries(value.knows, [...path, "knows"], KNOWLEDGE_LIMITS);
  if ("problem" in read) return read;
  return { stored: read.entries.length === 0 ? null : { entries: read.entries } };
}

/** A field's memory as the file has it. Null for one that says nothing sluis doesn't say itself (`"title": {}`): that's the field as it came. */
function readField(field: AgentName, value: unknown): { stored: StoredFieldMemory | null } | { problem: string; path: MemoriesPath } {
  const path: MemoriesPath = ["fields", field];
  const spec = FIELD_AGENTS[field];
  if (!isObject(value)) return { problem: `${place(path)} has to be an object: { "task": "…", "keepsInMind": [ … ] }.`, path };
  const extra = Object.keys(value).find((key) => !["task", "on", "mayAsk", "follows", "keepsInMind"].includes(key));
  if (extra) return { problem: `${place(path)} has "${extra}", which means nothing there. A field takes "task", "keepsInMind", "follows", "on" and "mayAsk".`, path: [...path, extra] };
  const { task, on, mayAsk, follows } = value;
  if (task !== undefined && (typeof task !== "string" || task.trim() === "")) return { problem: `${place(path)}.task has to be a text that says what ${spec.label}'s agent does.`, path: [...path, "task"] };
  if (task === undefined && !spec.fromStart) return { problem: `${place(path)} needs a "task": ${spec.label} has no agent until it says what its agent should do. Such as: ${JSON.stringify(spec.task)}`, path };
  if (typeof task === "string" && task.trim().length > FIELD_MEMORY_LIMITS.task) return { problem: `${place(path)}.task is ${count(task.trim().length)} characters, and a task is at most ${count(FIELD_MEMORY_LIMITS.task)}.`, path: [...path, "task"] };
  if (typeof task === "string" && readsLikeToken(task)) return { problem: `${place(path)}.task reads like a token or a key. A memory is said to the model, so it can't hold one: tokens and keys belong in Settings, under Secrets.`, path: [...path, "task"] };
  if (on !== undefined && typeof on !== "boolean") return { problem: `${place(path)}.on is true or false.`, path: [...path, "on"] };
  if (mayAsk !== undefined && typeof mayAsk !== "boolean") return { problem: `${place(path)}.mayAsk is true or false.`, path: [...path, "mayAsk"] };
  if (mayAsk === true && spec.kind !== "write") return { problem: `${place(path)}.mayAsk is for title and description only: ${spec.label}'s agent can always ask.`, path: [...path, "mayAsk"] };
  if (follows !== undefined) {
    if (!Array.isArray(follows) || follows.some((name) => typeof name !== "string")) return { problem: `${place(path)}.follows is a list of fields' names, such as ["title"].`, path: [...path, "follows"] };
    const unknown = follows.find((name) => !AGENT_NAMES.some((known) => known === name));
    if (unknown !== undefined) return { problem: `${place(path)}.follows names "${unknown}", which has no memory. The names are: ${AGENT_NAMES.join(", ")}.`, path: [...path, "follows"] };
    const wrong = followsProblem(field, follows);
    if (wrong) return { problem: `${place(path)}.follows: ${wrong}`, path: [...path, "follows"] };
  }
  // Left out: what sluis comes with (none for most fields); [] keeps nothing in mind.
  const read = value.keepsInMind === undefined ? { entries: null } : readEntries(value.keepsInMind, [...path, "keepsInMind"], FIELD_MEMORY_LIMITS);
  if ("problem" in read) return read;
  // A task written out as sluis has it is the task sluis comes with, which follows a later version's.
  const own = typeof task === "string" && !(spec.fromStart && task.trim() === spec.task) ? task.trim() : null;
  // What it follows as sluis has it follow them is "as sluis comes", as a task is.
  const followed = Array.isArray(follows) ? follows.flatMap((name) => AGENT_NAMES.filter((known) => known === name)) : null;
  const ownFollows = followed && !(followed.length === spec.follows.length && followed.every((name, index) => name === spec.follows[index])) ? followed : null;
  const stored: StoredFieldMemory = { field, task: own, on: on ?? true, mayAsk: mayAsk ?? false, follows: ownFollows, entries: read.entries && ownEntries(field, read.entries) };
  return { stored: asSluisCameWithIt(stored) ? null : stored };
}

/** The file's value as memories, and what's wrong in it. For a value that is one object: the text's own mistakes are packages/memories'. */
export function readMemoriesValue(value: unknown): MemoriesReading {
  const memories: StoredMemories = { knowledge: null, fields: {} };
  const problems: MemoriesFileProblem[] = [];
  const broken: MemoryName[] = [];
  const root = isObject(value) ? value : {};
  for (const key of Object.keys(root)) {
    if (key !== "$schema" && key !== KNOWLEDGE && key !== "fields") problems.push({ message: `"${key}" means nothing in memories.jsonc, so it's passed over. It takes "${KNOWLEDGE}" and "fields".`, path: [key] });
  }
  if (root[KNOWLEDGE] !== undefined) {
    const read = readKnowledge(root[KNOWLEDGE]);
    if ("problem" in read) {
      problems.push({ message: read.problem, memory: KNOWLEDGE, path: read.path });
      broken.push(KNOWLEDGE);
    } else memories.knowledge = read.stored;
  }
  if (root.fields !== undefined) {
    if (!isObject(root.fields)) {
      // No field can be read or written there: each keeps what was read of it before.
      problems.push({ message: `"fields" has to be an object with a field's name before each memory: { "title": { … } }. Until it is, no field's memory is read from the file.`, path: ["fields"] });
      broken.push(...AGENT_NAMES);
    } else {
      for (const [name, one] of Object.entries(root.fields)) {
        const field = AGENT_NAMES.find((known) => known === name);
        if (!field) {
          problems.push({ message: `There's no field "${name}", so it's passed over. The fields are: ${AGENT_NAMES.join(", ")}.`, path: ["fields", name] });
          continue;
        }
        const read = readField(field, one);
        if ("problem" in read) {
          problems.push({ message: read.problem, memory: field, path: read.path });
          broken.push(field);
        } else if (read.stored) memories.fields[field] = read.stored;
      }
    }
  }
  return { memories, problems, broken };
}

/** A sentence as it's written: plain when it says no more than its words, else with who wrote it and when. */
export function entryFileValue(entry: StoredMemoryEntry): string | { text: string; by?: "agent" | "sluis"; at?: string } {
  if (entry.by === "me" && entry.at === null) return entry.text;
  return { text: entry.text, ...(entry.by === "me" ? {} : { by: entry.by }), ...(entry.at ? { at: entry.at } : {}) };
}

/** What the file holds for a field: only what differs from how a memory starts. */
export function fieldFileValue(stored: StoredFieldMemory): Record<string, unknown> {
  return {
    ...(stored.task === null ? {} : { task: stored.task }),
    ...(stored.on ? {} : { on: false }),
    ...(stored.mayAsk ? { mayAsk: true } : {}),
    ...(stored.follows === null ? {} : { follows: stored.follows }),
    ...(stored.entries === null ? {} : { keepsInMind: stored.entries.map(entryFileValue) }),
  };
}

export function knowledgeFileValue(stored: StoredKnowledge): Record<string, unknown> {
  return { knows: stored.entries.map(entryFileValue) };
}

/**
 * A new file: what it is and what each part takes, as comments, around an empty list and an
 * empty object for sluis and me to fill. A comment is mine to write anywhere in it; sluis
 * keeps every one where it is when it changes a line.
 */
export const NEW_MEMORIES_FILE = `// sluis's memories, as JSON with comments. sluis reads this file again whenever it's saved,
// and what you change on the Memories page, or the agent with your yes, is written here too.
// No token or key belongs in it: those are in Settings, under Secrets.
{
  "$schema": "./${MEMORIES_SCHEMA_FILE}",

  // The general knowledge: what the agent in the sidebar knows about your work and about you,
  // short sentences said to it with every question while it's on in Settings, under AI, Memories.
  // At most ${count(KNOWLEDGE_LIMITS.entries)} characters together, ${KNOWLEDGE_LIMITS.entry} a sentence.
  // Such as: "Sprints run two weeks, from Thursday to Wednesday."
  "${KNOWLEDGE}": {
    "knows": []
  },

  // What you changed about a field's agent, by field: ${AGENT_NAMES.slice(0, 6).join(", ")},
  // ${AGENT_NAMES.slice(6, 12).join(", ")},
  // and the New item dialog's own: ${NEW_ITEM_NAMES}.
  //   "task"         what its button does. Left out for the ones sluis comes with: its task.
  //   "keepsInMind"  rules said after the task, every time. At most ${count(FIELD_MEMORY_LIMITS.entries)} characters together.
  //                  Left out: the rules sluis comes with, a few for title, description, newTitle and
  //                  newDescription and none for the others; [] keeps nothing in mind.
  //   "follows"      other fields' memories whose rules it keeps in mind too, such as ["title"].
  //                  Left out: as sluis comes, where newTitle follows title, newDescription description
  //                  and newParent parentId.
  //   "on"           false takes the field's button away and keeps its memory.
  //   "mayAsk"       the ones that write text only: true lets its agent ask one question first.
  // Such as: "title": { "keepsInMind": ["Titles are at most eight words."] }
  "fields": {}
}
`;

/** The file's JSON schema, written beside it as memories.schema.json: an editor completes the fields' names and marks what sluis wouldn't read. */
export function memoriesJsonSchema(): Record<string, unknown> {
  const sentence = (limit: number) => ({
    anyOf: [
      { type: "string", minLength: 1, maxLength: limit },
      {
        type: "object",
        required: ["text"],
        additionalProperties: false,
        properties: {
          text: { type: "string", minLength: 1, maxLength: limit },
          by: { enum: [...ENTRY_AUTHORS], description: "Who wrote it: you, the agent, or sluis for a rule it comes with. Left out: you." },
          at: { type: "string", format: "date-time", description: "When it was written." },
        },
      },
    ],
  });
  const field = (name: AgentName) => {
    const spec = FIELD_AGENTS[name];
    return {
      type: "object",
      description: `${spec.label}'s agent.`,
      additionalProperties: false,
      ...(spec.fromStart ? {} : { required: ["task"] }),
      properties: {
        task: {
          type: "string",
          minLength: 1,
          maxLength: FIELD_MEMORY_LIMITS.task,
          description: spec.fromStart ? "What its button does. Left out: the task sluis comes with." : `What its button does. The task proposed for it: ${spec.task}`,
        },
        keepsInMind: {
          type: "array",
          maxItems: FIELD_MEMORY_LIMITS.entryCount,
          items: sentence(FIELD_MEMORY_LIMITS.entry),
          description: `Rules said to the model after the task, every time. At most ${count(FIELD_MEMORY_LIMITS.entries)} characters together.`,
        },
        follows: {
          type: "array",
          uniqueItems: true,
          items: { enum: AGENT_NAMES.filter((other) => other !== name) },
          description: `Other fields' memories whose rules it keeps in mind too. Left out: ${spec.follows.length > 0 ? JSON.stringify(spec.follows) : "none"}, as sluis comes.`,
        },
        on: { type: "boolean", description: "false takes the field's button away and keeps its memory. Left out: on." },
        ...(spec.kind === "write" ? { mayAsk: { type: "boolean", description: "true lets its agent ask one question in place of writing, when it has too little to go on." } } : {}),
      },
    };
  };
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    title: "sluis's memories",
    type: "object",
    // For editors that go by these (VS Code): the file is JSON with comments, and a comma after the last line is fine.
    allowComments: true,
    allowTrailingCommas: true,
    additionalProperties: false,
    properties: {
      $schema: { type: "string" },
      [KNOWLEDGE]: {
        type: "object",
        description: "The general knowledge: what the agent in the sidebar knows about your work and about you. It's said to it with every question while General knowledge is on in Settings.",
        additionalProperties: false,
        properties: {
          knows: { type: "array", maxItems: KNOWLEDGE_LIMITS.entryCount, items: sentence(KNOWLEDGE_LIMITS.entry), description: `Short sentences. At most ${count(KNOWLEDGE_LIMITS.entries)} characters together.` },
        },
      },
      fields: {
        type: "object",
        description: "What you changed about a field's agent, by field.",
        additionalProperties: false,
        properties: Object.fromEntries(AGENT_NAMES.map((name) => [name, field(name)])),
      },
    },
  };
}
