/**
 * A field's agent and its memory (PLAN.md M30): which fields of a work item can have one, what
 * kind each is, the task proposed for it, and the memory itself: its task and the short list of
 * what it keeps in mind, which is said after the task every time that field's button is pressed.
 *
 * The New item dialog's title and description have agents of their own (PLAN.md M30, "New
 * item's agents"): `newTitle` and `newDescription`, apart from the item's Title and Description,
 * with tasks of their own. A memory may follow others (`follows`): their rules are said with its
 * own, so two agents that write the same field keep to the same rules. The New item dialog's two
 * follow the item's Title and Description as sluis comes.
 *
 * The title and the description have a memory from the start, with the prompts their two
 * buttons had in the code before (they live here now, and nowhere else), and so do the New item
 * dialog's two. Those four also come with a few rules to keep in mind (`rules`, written by
 * sluis), generic and in English, to get started with: a memory whose list was never changed
 * has them, and one I emptied has none. memories.jsonc in the
 * data folder keeps only what I changed (packages/memories; its shape is memories-file.ts): a
 * field sluis comes with a memory for and that isn't in the file is as sluis came with it, and a
 * task I never changed follows a later version's. Those two can be switched off or reset, not
 * removed. They ask only when their memory says they may (May ask first): one sentence after
 * the task, said only then.
 *
 * A sentence it keeps in mind is known by its words: its id is worked out from them
 * (`memoryEntryId`), so the file holds none, and one I typed there by hand is like any other.
 *
 * Pure: who changed it and when are given. A memory holds no token (CLAUDE.md, hard rule 7):
 * text that reads like one is refused.
 */
import { z } from "zod";
import { ALL_TOOLS, ANY_TOOL } from "./board";
import { FIELD_NAMES, type FieldName } from "./drafts/field-edit";

/** What its agent does: writes text into the field, or suggests a value I choose from a list or set. */
const FIELD_AGENT_KINDS = ["write", "choose", "set"] as const;
type FieldAgentKind = (typeof FIELD_AGENT_KINDS)[number];

/** The title's task, what its button said to the model before M30, with the tools as they are now (M34). Said first, the same every time, so llama.cpp reuses its cached prefix. */
const TITLE_TASK = `You write titles for work items in ${ALL_TOOLS}. The person sends a work item's description; answer with one title for it and nothing else.

A good title:
- says what needs doing or what's wrong, in at most 10 words;
- is in the same language as the description;
- starts with a capital letter and has no full stop at the end;
- has no quotes, no "Title:", no id, no Markdown and no emoji.`;

/** The description's, the same way. */
const DESCRIPTION_TASK = `You edit the descriptions of work items in ${ALL_TOOLS}. The person sends a description, as plain text or Markdown; answer with the same description, improved in its wording and formatted as Markdown, and nothing else.

Improve the wording:
- spelling, grammar and punctuation;
- clarity: plain words, short sentences, one idea per sentence.

Format it as Markdown:
- short paragraphs, with a blank line between them;
- a bulleted list for things that belong together, a numbered list for steps that go in order;
- when it has several parts, such as background, what to do and acceptance criteria, a "##" heading for each, named after what the part says; a short description needs none;
- **bold** for the few words that matter most, sparingly;
- \`code\` for ids, field names, file paths, commands, ports, network addresses and versions;
- links as Markdown links; a table only for data that already comes in rows and columns.

Keep:
- the language it's written in;
- every fact, requirement, name, number, date, id, link and code exactly as they are;
- its meaning and its tone; the contents of code blocks.

Don't add information, questions or a title, don't answer questions it asks, and don't remove anything it says. Answer with the description only: no "Here is", no code fence around it, no notes.`;

/** What the person sends the New item dialog's description agent before its title and before their notes. */
export const NEW_DESCRIPTION_TITLE = "Title:";
export const NEW_DESCRIPTION_NOTES = "Notes:";

/** The New item dialog's description: a first description, written whole, from the title and what I noted. Not measured yet: see docs/notes/memories.md. */
const NEW_DESCRIPTION_TASK = `You write the description of a new work item in ${ANY_TOOL}. The person sends its title after "${NEW_DESCRIPTION_TITLE}", what they noted for it so far after "${NEW_DESCRIPTION_NOTES}", or both; answer with a first, full description for it, as Markdown, and nothing else.

Write:
- what needs doing or what's wrong, and why it matters, in plain words and short sentences;
- when it has several parts, such as background, what to do and acceptance criteria, a "##" heading for each; a short description needs none;
- a bulleted list for things that belong together, a numbered list for steps that go in order;
- \`code\` for ids, field names, file paths, commands, ports, network addresses and versions.

Keep:
- the language of the title and the notes;
- every fact, requirement, name, number, date, id, link and code in them exactly as they are.

Don't make up facts, names, numbers, causes or requirements that the title and the notes don't give: leave out what you don't know. Don't repeat the title as a heading. Answer with the description only: no "Here is", no code fence around it, no notes.`;

/**
 * The agents at a field, by the name their memory has: the item's fields, and the New item
 * dialog's own (PLAN.md M35: an agent for each place a field's button is). Its title and
 * description have theirs from the start; its Parent gets one when I give it its own, and until
 * then its button there uses the item's Parent's.
 */
export const NEW_ITEM_AGENTS = ["newTitle", "newDescription", "newParent"] as const;
export const AGENT_NAMES = [...FIELD_NAMES, ...NEW_ITEM_AGENTS] as const;
export type AgentName = (typeof AGENT_NAMES)[number];
export const agentNameSchema = z.enum(AGENT_NAMES);

/** Where its button is: at a work item's field (the details, a draft, the chat), or in the New item dialog. */
const AGENT_PLACES = ["item", "newItem"] as const;
export type AgentPlace = (typeof AGENT_PLACES)[number];

/** What the Memories page calls each place, as headings of its field agents. */
export const AGENT_PLACE_LABELS = { item: "Details side panel", newItem: "New item dialog" } as const satisfies Record<(typeof AGENT_PLACES)[number], string>;

export interface FieldAgentSpec {
  /** What the Memories page and a conversation call the field, whatever its tool calls it. */
  label: string;
  kind: FieldAgentKind;
  /** The task its memory starts with: the one sluis comes with, or the one proposed when I define it. */
  task: string;
  /** Whether sluis comes with a memory for it: the two buttons there were before M30, and the New item dialog's two. */
  fromStart: boolean;
  /** The field it fills. */
  writes: FieldName;
  place: (typeof AGENT_PLACES)[number];
  /** The memories whose rules it follows as sluis comes. */
  follows: readonly AgentName[];
  /** What it keeps in mind as sluis comes: a start, for me to change. Not measured by an eval. */
  rules: readonly string[];
}

const atItem = (writes: FieldName, label: string, kind: FieldAgentKind, task: string, fromStart = false, rules: readonly string[] = []): FieldAgentSpec => ({ label, kind, task, fromStart, writes, place: "item", follows: [], rules });

/** Every agent at a field: a work item's fields in the order a draft sets them, then the New item dialog's. */
export const FIELD_AGENTS: Record<AgentName, FieldAgentSpec> = {
  title: atItem("title", "Title", "write", TITLE_TASK, true, ["Leave out words like issue, ticket, task or bug.", "For a bug, say what goes wrong, not how to fix it."]),
  description: atItem("description", "Description", "write", DESCRIPTION_TASK, true, [
    'Put steps to reproduce a bug under a "## Steps to reproduce" heading, as a numbered list.',
    'Put the acceptance criteria it states, and no others, under a "## Acceptance criteria" heading, as a list.',
  ]),
  type: atItem("type", "Type", "choose", "Say which type fits what the item describes."),
  state: atItem("state", "Status", "choose", "Say which status fits, from its children, its links and what it says is done."),
  assigneeId: atItem("assigneeId", "Assignee", "choose", "Say who should take the item, from who finished items like it."),
  priority: atItem("priority", "Priority", "choose", "Say how urgent the item is, from what the description says is at stake."),
  sprintId: atItem("sprintId", "Sprint", "choose", "Say which sprint it belongs in, from its parent's and its siblings', else the one that runs now."),
  labels: atItem("labels", "Labels", "set", "Say which of the tags in use fit."),
  points: atItem("points", "Points", "set", "Estimate it from finished items like it."),
  parentId: atItem("parentId", "Parent", "choose", "Find the item it belongs under."),
  startDate: atItem("startDate", "Start date", "set", "Say when it should start, from its sprint's days and what blocks it."),
  endDate: atItem("endDate", "End date", "set", "Say when it should be finished, from its sprint's days and what blocks it."),
  // The New item dialog's: the title from the description as the item's Title does, and a first description from the title and my notes.
  newTitle: { label: "New item title", kind: "write", task: TITLE_TASK, fromStart: true, writes: "title", place: "newItem", follows: ["title"], rules: ["Use the description's own words for the things it names."] },
  newDescription: {
    label: "New item description",
    kind: "write",
    task: NEW_DESCRIPTION_TASK,
    fromStart: true,
    writes: "description",
    place: "newItem",
    follows: ["description"],
    rules: ["Keep it under 200 words.", 'End with "## Open questions" for what the title and the notes leave open.'],
  },
  // The New item dialog's Parent: none until I give it its own, and it keeps the item's Parent's rules as sluis comes.
  newParent: { label: "New item parent", kind: "choose", task: "Find the item the new one belongs under.", fromStart: false, writes: "parentId", place: "newItem", follows: ["parentId"], rules: [] },
};

/** Whether a memory's name is a work item's field: the agents with a button at an item. */
export const isItemField = (name: AgentName): name is FieldName => FIELD_AGENTS[name].place === "item";

/** The agent a field has at a place: the field's own name at an item, the New item dialog's by its name there. None where the field has no button. */
export function agentAt(field: FieldName, place: AgentPlace): AgentName | undefined {
  if (place === "item") return field;
  return NEW_ITEM_AGENTS.find((name) => FIELD_AGENTS[name].writes === field);
}

/** The places a field's button is, the item's first: a field's page on Memories has a section for each. */
export const placesOf = (field: FieldName): AgentPlace[] => AGENT_PLACES.filter((place) => agentAt(field, place) !== undefined);

/**
 * The agent a press at a place uses: that place's own when it has a memory, else the item's
 * (PLAN.md M35, choice 6). `hasMemory` says whether a memory is defined, on or off: an own one
 * that's off takes the button away there rather than handing it to the item's.
 */
export function agentServing(field: FieldName, place: AgentPlace, hasMemory: (name: AgentName) => boolean): AgentName {
  const own = agentAt(field, place);
  return own !== undefined && hasMemory(own) ? own : field;
}

/**
 * How many times one press at a field I choose or set may call the model (the setting
 * `ai.memories.fieldAgentCalls`): its reading, one call for the answer in its form, and one more when
 * that answer wasn't something the field takes. So the reading gets two fewer than this. "auto",
 * as sluis comes, is three, and five while an agent has a tool of an MCP server I added
 * (`fieldAgentCalls`).
 */
export const FIELD_AGENT_CALLS = ["auto", 2, 3, 4, 5, 6, 8] as const;
export type FieldAgentCalls = (typeof FIELD_AGENT_CALLS)[number];
export const DEFAULT_FIELD_AGENT_CALLS: FieldAgentCalls = "auto";

/**
 * The model calls a press gets. Three were measured to do as well as four at items
 * (docs/notes/memories.md); a page a browser opens takes a call to open and another to read, and
 * was read 0 times of 3 at three, 1 at four and 3 at five (docs/notes/agent-evals.md, 2026-12-15).
 * A number I chose holds either way.
 */
export const fieldAgentCalls = (chosen: FieldAgentCalls, serverToolsOn: boolean): number => (chosen !== "auto" ? chosen : serverToolsOn ? 5 : 3);

/** How much a memory holds, in characters. The description's task is 1,312; what it keeps in mind stays small, since it's said every time. */
export const FIELD_MEMORY_LIMITS = { task: 2_000, entries: 1_000, entry: 300, entryCount: 40 } as const;

export const fieldNameSchema = z.enum(FIELD_NAMES);

/** Who changed a memory or wrote an entry: me in the app's window, or the chat agent (with my yes, unless I switched that off). */
export type MemoryAuthor = "me" | "agent";

/** Who wrote a sentence: one of those, or sluis, for a rule it comes with. */
export const ENTRY_AUTHORS = ["me", "agent", "sluis"] as const;
const entryAuthorSchema = z.enum(ENTRY_AUTHORS);
export type EntryAuthor = z.infer<typeof entryAuthorSchema>;

/** A sentence as it's kept: its words, who wrote it, and when. No time: I typed it into memories.jsonc by hand, or sluis comes with it. */
export interface StoredMemoryEntry {
  text: string;
  by: EntryAuthor;
  at: string | null;
}

export const memoryEntrySchema = z.object({
  /** Worked out from its words (`memoryEntryId`): the same sentence has the same id, and a changed one another. */
  id: z.string().min(1),
  /** One thing to keep in mind, a sentence. */
  text: z.string().min(1),
  by: entryAuthorSchema,
  at: z.iso.datetime().nullable(),
});
export type FieldMemoryEntry = z.infer<typeof memoryEntrySchema>;

/**
 * A sentence's id, from its words alone (cyrb53, which no two sentences of one memory share in
 * practice): what the page and a change of the agent's name it by, so memories.jsonc needs no ids.
 */
export function memoryEntryId(text: string): string {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return `m${(4294967296 * (2097151 & low) + (high >>> 0)).toString(36)}`;
}

/** Kept sentences as the page and the agent read them: each with its id. */
export const shownEntries = (entries: readonly StoredMemoryEntry[]): FieldMemoryEntry[] => entries.map((entry) => ({ id: memoryEntryId(entry.text), ...entry }));

/** What memories.jsonc keeps for a field: only what I changed. */
export interface StoredFieldMemory {
  field: AgentName;
  /** Null: the task sluis comes with, for the title and the description. */
  task: string | null;
  on: boolean;
  mayAsk: boolean;
  /** Null: the memories it follows as sluis comes. */
  follows: AgentName[] | null;
  /** Null: what it keeps in mind as sluis comes (`rules`); empty: nothing. */
  entries: StoredMemoryEntry[] | null;
}

/** The rules a field's agent comes with, as kept sentences of sluis's. */
export const startingEntries = (field: AgentName): StoredMemoryEntry[] => FIELD_AGENTS[field].rules.map((text) => ({ text, by: "sluis", at: null }));

/** What a memory keeps in mind, whether it's its own list or the one sluis comes with. */
export const keptEntries = (stored: Pick<StoredFieldMemory, "field" | "entries">): StoredMemoryEntry[] => stored.entries ?? startingEntries(stored.field);

/** A list as it's kept: null when it says what sluis comes with, so a later version's rules count for it. */
export function ownEntries(field: AgentName, entries: StoredMemoryEntry[]): StoredMemoryEntry[] | null {
  const rules = FIELD_AGENTS[field].rules;
  return entries.length === rules.length && entries.every((entry, index) => entry.text === rules[index]) ? null : entries;
}

/** A field's memory as the page and the agent see it. */
const fieldMemorySchema = z.object({
  task: z.string().min(1),
  /** False: the task sluis comes with, which follows a later version's. */
  ownTask: z.boolean(),
  /** Off: the field's button is gone, and the memory waits. */
  on: z.boolean(),
  /** For a field I write: whether its agent may ask in the sidebar before it writes. */
  mayAsk: z.boolean(),
  /** The memories whose rules it follows with its own: their sentences, not what they follow in turn. */
  follows: z.array(agentNameSchema),
  entries: z.array(memoryEntrySchema),
  /** As sluis came with it: memories.jsonc has nothing for the field. Only the title's and the description's can be. */
  asCame: z.boolean(),
});
export type FieldMemory = z.infer<typeof fieldMemorySchema>;

/** A field with its agent, for GET /api/memories and the agent's own read. `memory` is null while I haven't defined one. */
export const fieldAgentSchema = z.object({
  field: agentNameSchema,
  label: z.string(),
  kind: z.enum(FIELD_AGENT_KINDS),
  writes: fieldNameSchema,
  place: z.enum(AGENT_PLACES),
  /** The task a new memory starts with, or goes back to. */
  proposedTask: z.string(),
  fromStart: z.boolean(),
  memory: fieldMemorySchema.nullable(),
});
export type FieldAgent = z.infer<typeof fieldAgentSchema>;

/** The rules of a memory it follows, as a press reads them. */
const followedSchema = z.object({ field: agentNameSchema, label: z.string(), entries: z.array(memoryEntrySchema) });
export type FollowedRules = z.infer<typeof followedSchema>;

/** A field's agent as a press of its button reads it (GET /internal/memories/:field): with that same switch, and the rules of the memories it follows. */
export const fieldAgentPressSchema = fieldAgentSchema.extend({ agentsOn: z.boolean(), followed: z.array(followedSchema) });
export type FieldAgentPress = z.infer<typeof fieldAgentPressSchema>;

/**
 * PATCH /api/memories/:field: what should be different. `entries` is the whole list as it
 * should be: one that keeps its id and its words keeps who wrote it and when. A `task` of null
 * goes back to the task sluis comes with.
 */
export const fieldMemoryChangeSchema = z
  .strictObject({
    task: z
      .string()
      .trim()
      .min(1, { error: "A task can't be empty: say what its agent should do." })
      .max(FIELD_MEMORY_LIMITS.task, { error: `A task is at most ${FIELD_MEMORY_LIMITS.task.toLocaleString("en")} characters.` })
      .nullable()
      .optional(),
    on: z.boolean().optional(),
    mayAsk: z.boolean().optional(),
    /** The memories it follows, as the whole list. Null: as sluis comes. */
    follows: z.array(agentNameSchema).max(AGENT_NAMES.length).nullable().optional(),
    entries: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(64).optional(),
          text: z
            .string()
            .trim()
            .min(1, { error: "Something to keep in mind can't be empty." })
            .max(FIELD_MEMORY_LIMITS.entry, { error: `One thing to keep in mind is at most ${FIELD_MEMORY_LIMITS.entry} characters.` }),
        }),
      )
      .max(FIELD_MEMORY_LIMITS.entryCount, { error: `A memory keeps at most ${FIELD_MEMORY_LIMITS.entryCount} things in mind.` })
      .optional(),
  })
  .refine((change) => Object.keys(change).length > 0, { error: "Send what should change: the task, on, mayAsk, follows or entries." });
export type FieldMemoryChange = z.infer<typeof fieldMemoryChangeSchema>;

/** The memory a field has: what's stored over what sluis comes with, or none. */
export function fieldMemoryOf(field: AgentName, stored: StoredFieldMemory | null | undefined): FieldMemory | null {
  const spec = FIELD_AGENTS[field];
  if (!stored) return spec.fromStart ? { task: spec.task, ownTask: false, on: true, mayAsk: false, follows: [...spec.follows], entries: shownEntries(startingEntries(field)), asCame: true } : null;
  return { task: stored.task ?? spec.task, ownTask: stored.task !== null, on: stored.on, mayAsk: stored.mayAsk, follows: [...(stored.follows ?? spec.follows)], entries: shownEntries(keptEntries(stored)), asCame: false };
}

export function fieldAgentOf(field: AgentName, stored: StoredFieldMemory | null | undefined): FieldAgent {
  const spec = FIELD_AGENTS[field];
  return { field, label: spec.label, kind: spec.kind, writes: spec.writes, place: spec.place, proposedTask: spec.task, fromStart: spec.fromStart, memory: fieldMemoryOf(field, stored) };
}

/** Every agent at a field, in their order: the item's fields, then the New item dialog's. */
export function fieldAgentsOf(stored: readonly StoredFieldMemory[]): FieldAgent[] {
  const byField = new Map(stored.map((one) => [one.field, one]));
  return AGENT_NAMES.map((field) => fieldAgentOf(field, byField.get(field)));
}

/**
 * The rules an agent follows from other memories, in the order it names them: each one's own
 * sentences, whether that agent is on or not, and not what that one follows in turn, so no
 * two memories can follow each other round. One without a memory gives none.
 */
export function followedRules(agent: Pick<FieldAgent, "memory">, all: readonly FieldAgent[]): FollowedRules[] {
  return (agent.memory?.follows ?? []).flatMap((name) => {
    const other = all.find((one) => one.field === name);
    return other?.memory && other.memory.entries.length > 0 ? [{ field: other.field, label: other.label, entries: other.memory.entries }] : [];
  });
}

/** A press's memory with what it keeps in mind whole: the rules of the memories it follows, then its own. What its prompt is built from. */
export function pressedMemory(agent: Pick<FieldAgentPress, "memory" | "followed">): FieldMemory | null {
  return agent.memory && { ...agent.memory, entries: rulesKept(agent.memory, agent.followed) };
}

/** What an agent keeps in mind, all of it: the rules of the memories it follows, then its own, each sentence once. */
export function rulesKept(memory: Pick<FieldMemory, "entries">, followed: readonly Pick<FollowedRules, "entries">[] = []): FieldMemoryEntry[] {
  const seen = new Set<string>();
  return [...followed.flatMap((one) => one.entries), ...memory.entries].filter((entry) => {
    const same = entry.text.toLowerCase();
    if (seen.has(same)) return false;
    seen.add(same);
    return true;
  });
}

/** What a field's button answers when its agent is switched off: the page shows no button then, so this is for whoever asks anyway. */
export const fieldAgentOff = (label: string) => `${label}'s agent is switched off, so its button has nothing to do. Switch it on under Memories, in the menu on the left.`;
/** The same when every field's is, by the setting. */
export const FIELD_AGENTS_OFF = "Field agents are switched off, so no field's button has anything to do. Turn them on in Settings, under AI.";

/**
 * Said between the task and what it keeps in mind. Measured on the chat model (pnpm eval:memories,
 * docs/notes/memories.md): a softer sentence ("Keep this in mind too. Where it differs from the
 * above, this counts:") lost to the task where the two differ, and this one didn't. Change it
 * only with that eval beside it.
 */
const KEEP_IN_MIND = "The person who uses this added the rules below. Follow every one of them, every time, also where it differs from what is said above:";

/** How the answer of a field I write starts when it's a question and not the text (May ask first). */
export const WRITTEN_QUESTION = "QUESTION:";

/**
 * Said after the task of a field I write while its memory says it may ask first (PLAN.md M30,
 * "A field I write asks only when its memory says it may"). Without it the request is what it
 * was. Change it only with `pnpm eval:memories` beside it: its cases say when it asks.
 */
const MAY_ASK = `If what you are given doesn't say enough to do this, don't guess and don't make something up: answer with one line that starts with "${WRITTEN_QUESTION}" and asks the person the one thing you need to know, and write nothing else. When it says enough, never ask.`;

/**
 * What's said to the model first when the field's button is pressed: the task, and after it what
 * the memory keeps in mind. With nothing kept in mind it's the task alone, to the byte, so the
 * title's and the description's buttons send what they sent before M30. `mayAsk` is for a field
 * I write: a field I choose or set can always ask, in the form its answer has.
 */
export function fieldMemoryPrompt(memory: Pick<FieldMemory, "task" | "entries"> & { mayAsk?: boolean }, followed: readonly Pick<FollowedRules, "entries">[] = []): string {
  const task = memory.mayAsk ? `${memory.task}\n\n${MAY_ASK}` : memory.task;
  const rules = rulesKept(memory, followed);
  if (rules.length === 0) return task;
  return `${task}\n\n${KEEP_IN_MIND}\n${rules.map((entry) => `- ${entry.text}`).join("\n")}`;
}

/** Where a token belongs instead. */
const TOKEN_REFUSED = "That reads like a token or a key. A memory is said to the model every time it's used, so it can't hold one: tokens and keys belong in Settings, under Secrets.";

const KNOWN_TOKEN = /\b(?:gh[pousr]_|github_pat_|sk-|xox[abprs]-|ATATT|AKIA|eyJ)[A-Za-z0-9_\-=.]{12,}/;
const BEARER = /\bbearer\s+[A-Za-z0-9_\-+/=.]{16,}/i;

/** Whether text holds something that reads like a token: a known start, "Bearer …", or a long word of letters and digits no sentence has. */
export function readsLikeToken(text: string): boolean {
  if (KNOWN_TOKEN.test(text) || BEARER.test(text)) return true;
  return text.split(/\s+/).some((word) => /^[A-Za-z0-9_\-+=]{32,}$/.test(word) && /[0-9]/.test(word) && /[A-Za-z]/.test(word));
}

/** A sentence as a change wants it: one named by the id it has keeps who wrote it and when while its words stay. */
export interface WantedEntry {
  id?: string | undefined;
  text: string;
}

/**
 * A list of sentences as a change wants it, from the list there is: the rules every memory's
 * list has. Nothing twice, no token, nothing dropped to make room. `whose` names the list in a
 * refusal ("What Title's agent keeps in mind"), `memory` the memory ("Title's memory").
 */
export function changeEntries(
  before: readonly StoredMemoryEntry[],
  wanted: readonly WantedEntry[],
  by: MemoryAuthor,
  at: string,
  rules: { room: number; whose: string; memory: string },
): { entries: StoredMemoryEntry[] } | { problem: string } {
  const known = new Map(before.map((entry) => [memoryEntryId(entry.text), entry]));
  const seen = new Set<string>();
  const next: StoredMemoryEntry[] = [];
  for (const one of wanted) {
    if (readsLikeToken(one.text)) return { problem: TOKEN_REFUSED };
    const same = one.text.toLowerCase();
    if (seen.has(same)) return { problem: `"${one.text}" is there twice. Once is enough: it's said every time.` };
    seen.add(same);
    const was = one.id ? known.get(one.id) : before.find((entry) => entry.text === one.text);
    if (one.id && !was) return { problem: `${rules.memory} has nothing with the id ${one.id} any more. Read the memory again, then change it.` };
    next.push(was && was.text === one.text ? was : { text: one.text, by, at });
  }
  const size = next.reduce((sum, entry) => sum + entry.text.length, 0);
  if (size > rules.room) {
    return { problem: `${rules.whose} would be ${size.toLocaleString("en")} characters, and ${rules.room.toLocaleString("en")} fit. Shorten or remove something first; nothing was changed.` };
  }
  return { entries: next };
}

/**
 * A memory with a change made to it, as memories.jsonc should keep it, or why not in words.
 * Nothing is dropped to make room: what doesn't fit is refused whole, with how full it is.
 * `stored` comes back null when nothing differs from how sluis came with the field's memory:
 * the file then has nothing for it.
 */
export function changeFieldMemory(field: AgentName, stored: StoredFieldMemory | null | undefined, change: FieldMemoryChange, by: MemoryAuthor, now: Date): { stored: StoredFieldMemory | null } | { problem: string } {
  const spec = FIELD_AGENTS[field];
  if (!stored && !spec.fromStart && typeof change.task !== "string") return { problem: `${spec.label} has no agent yet. Give it a task first: say what its agent should do.` };
  if (change.task === null && !spec.fromStart) return { problem: `${spec.label} has no task that sluis came with to go back to. Give it a task, or remove its memory.` };
  if (change.mayAsk !== undefined && spec.kind !== "write") return { problem: `${spec.label}'s agent can always ask when it has nothing to go on. Only the fields it writes, the title and the description, have this switch.` };
  if (typeof change.task === "string" && readsLikeToken(change.task)) return { problem: TOKEN_REFUSED };
  const follows = change.follows ? followsProblem(field, change.follows) : null;
  if (follows) return { problem: follows };

  let entries = stored ? stored.entries : null;
  if (change.entries) {
    const before = entries ?? startingEntries(field);
    const changed = changeEntries(before, change.entries, by, now.toISOString(), { room: FIELD_MEMORY_LIMITS.entries, whose: `What ${spec.label}'s agent keeps in mind`, memory: `${spec.label}'s memory` });
    if ("problem" in changed) return changed;
    // The rules sluis comes with, kept as they are, are "as sluis comes", as a task is.
    entries = ownEntries(field, changed.entries);
  }

  const next: StoredFieldMemory = {
    field,
    // A task as sluis has it for the field is kept as "the task sluis comes with", so it follows a later version's.
    task: change.task === undefined ? (stored?.task ?? null) : change.task === null || (spec.fromStart && change.task === spec.task) ? null : change.task,
    on: change.on ?? stored?.on ?? true,
    mayAsk: change.mayAsk ?? stored?.mayAsk ?? false,
    // The memories sluis has it follow are kept as "as sluis comes", as a task is.
    follows: change.follows === undefined ? (stored?.follows ?? null) : change.follows === null || sameNames(change.follows, spec.follows) ? null : [...change.follows],
    entries,
  };
  return { stored: asSluisCameWithIt(next) ? null : next };
}

const sameNames = (a: readonly AgentName[], b: readonly AgentName[]) => a.length === b.length && a.every((name, index) => name === b[index]);

/** Why a memory can't follow these, in words: itself, or one twice. Null when it can. */
export function followsProblem(field: AgentName, follows: readonly string[]): string | null {
  const label = FIELD_AGENTS[field].label;
  if (follows.includes(field)) return `${label}'s agent can't follow itself: name another field's memory.`;
  const twice = follows.find((name, index) => follows.indexOf(name) !== index);
  if (twice) return `${label}'s agent follows ${twice} twice. Once is enough.`;
  return null;
}

/** Whether what's kept for a field says nothing sluis doesn't come with: then the file needs no line for it. */
export function asSluisCameWithIt(stored: StoredFieldMemory): boolean {
  return FIELD_AGENTS[stored.field].fromStart && stored.task === null && stored.on && !stored.mayAsk && stored.follows === null && stored.entries === null;
}
