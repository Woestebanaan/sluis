/**
 * A field's agent and its memory (PLAN.md M30): which fields of a work item can have one, what
 * kind each is, the task proposed for it, and the memory itself: its task and the short list of
 * what it keeps in mind, which is said after the task every time that field's button is pressed.
 *
 * The title and the description have a memory from the start, with the prompts their two
 * buttons had in the code before (they live here now, and nowhere else). memories.jsonc in the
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
import { FIELD_NAMES, type FieldName } from "./drafts/field-edit";

/** What its agent does: writes text into the field, or suggests a value I choose from a list or set. */
const FIELD_AGENT_KINDS = ["write", "choose", "set"] as const;
type FieldAgentKind = (typeof FIELD_AGENT_KINDS)[number];

/** The title's task, word for word what its button said to the model before M30. Said first, the same every time, so llama.cpp reuses its cached prefix. */
const TITLE_TASK = `You write titles for work items in Jira and Azure DevOps. The person sends a work item's description; answer with one title for it and nothing else.

A good title:
- says what needs doing or what's wrong, in at most 10 words;
- is in the same language as the description;
- starts with a capital letter and has no full stop at the end;
- has no quotes, no "Title:", no id, no Markdown and no emoji.`;

/** The description's, the same way. */
const DESCRIPTION_TASK = `You edit the descriptions of work items in Jira and Azure DevOps. The person sends a description, as plain text or Markdown; answer with the same description, improved in its wording and formatted as Markdown, and nothing else.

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

export interface FieldAgentSpec {
  /** What the Memories page and a conversation call the field, whatever its tool calls it. */
  label: string;
  kind: FieldAgentKind;
  /** The task its memory starts with: the one sluis comes with, or the one proposed when I define it. */
  task: string;
  /** Whether sluis comes with a memory for it: the two buttons there were before M30. */
  fromStart: boolean;
}

/** Every field of a work item that can have an agent, in the order a draft sets them. */
export const FIELD_AGENTS: Record<FieldName, FieldAgentSpec> = {
  title: { label: "Title", kind: "write", task: TITLE_TASK, fromStart: true },
  description: { label: "Description", kind: "write", task: DESCRIPTION_TASK, fromStart: true },
  type: { label: "Type", kind: "choose", task: "Say which type fits what the item describes.", fromStart: false },
  state: { label: "Status", kind: "choose", task: "Say which status fits, from its children, its links and what it says is done.", fromStart: false },
  assigneeId: { label: "Assignee", kind: "choose", task: "Say who should take the item, from who finished items like it.", fromStart: false },
  priority: { label: "Priority", kind: "choose", task: "Say how urgent the item is, from what the description says is at stake.", fromStart: false },
  sprintId: { label: "Sprint", kind: "choose", task: "Say which sprint it belongs in, from its parent's and its siblings', else the one that runs now.", fromStart: false },
  labels: { label: "Labels", kind: "set", task: "Say which of the tags in use fit.", fromStart: false },
  points: { label: "Points", kind: "set", task: "Estimate it from finished items like it.", fromStart: false },
  parentId: { label: "Parent", kind: "choose", task: "Find the item it belongs under.", fromStart: false },
  startDate: { label: "Start date", kind: "set", task: "Say when it should start, from its sprint's days and what blocks it.", fromStart: false },
  endDate: { label: "End date", kind: "set", task: "Say when it should be finished, from its sprint's days and what blocks it.", fromStart: false },
};

/**
 * How many times one press at a field I choose or set may call the model (the setting
 * `ai.fieldAgents.calls`): its reading, one call for the answer in its form, and one more when
 * that answer wasn't something the field takes. So the reading gets two fewer than this.
 */
export const FIELD_AGENT_CALLS = [2, 3, 4, 5, 6, 8] as const;
export const DEFAULT_FIELD_AGENT_CALLS = 3;

/** How much a memory holds, in characters. The description's task is 1,312; what it keeps in mind stays small, since it's said every time. */
export const FIELD_MEMORY_LIMITS = { task: 2_000, entries: 1_000, entry: 300, entryCount: 40 } as const;

export const fieldNameSchema = z.enum(FIELD_NAMES);

/** Who changed a memory or wrote an entry: me in the app's window, or the chat agent (with my yes, unless I switched that off). */
const memoryAuthorSchema = z.enum(["me", "agent"]);
export type MemoryAuthor = z.infer<typeof memoryAuthorSchema>;

/** A sentence as it's kept: its words, who wrote it, and when. No time: I typed it into memories.jsonc by hand. */
export interface StoredMemoryEntry {
  text: string;
  by: MemoryAuthor;
  at: string | null;
}

export const memoryEntrySchema = z.object({
  /** Worked out from its words (`memoryEntryId`): the same sentence has the same id, and a changed one another. */
  id: z.string().min(1),
  /** One thing to keep in mind, a sentence. */
  text: z.string().min(1),
  by: memoryAuthorSchema,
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
  field: FieldName;
  /** Null: the task sluis comes with, for the title and the description. */
  task: string | null;
  on: boolean;
  mayAsk: boolean;
  entries: StoredMemoryEntry[];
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
  entries: z.array(memoryEntrySchema),
  /** As sluis came with it: memories.jsonc has nothing for the field. Only the title's and the description's can be. */
  asCame: z.boolean(),
});
export type FieldMemory = z.infer<typeof fieldMemorySchema>;

/** A field with its agent, for GET /api/memories and the agent's own read. `memory` is null while I haven't defined one. */
export const fieldAgentSchema = z.object({
  field: fieldNameSchema,
  label: z.string(),
  kind: z.enum(FIELD_AGENT_KINDS),
  /** The task a new memory starts with, or goes back to. */
  proposedTask: z.string(),
  fromStart: z.boolean(),
  memory: fieldMemorySchema.nullable(),
});
export type FieldAgent = z.infer<typeof fieldAgentSchema>;

/** A field's agent as a press of its button reads it (GET /internal/memories/:field): with that same switch. */
export const fieldAgentPressSchema = fieldAgentSchema.extend({ agentsOn: z.boolean() });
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
  .refine((change) => Object.keys(change).length > 0, { error: "Send what should change: the task, on, mayAsk or entries." });
export type FieldMemoryChange = z.infer<typeof fieldMemoryChangeSchema>;

/** The memory a field has: what's stored over what sluis comes with, or none. */
export function fieldMemoryOf(field: FieldName, stored: StoredFieldMemory | null | undefined): FieldMemory | null {
  const spec = FIELD_AGENTS[field];
  if (!stored) return spec.fromStart ? { task: spec.task, ownTask: false, on: true, mayAsk: false, entries: [], asCame: true } : null;
  return { task: stored.task ?? spec.task, ownTask: stored.task !== null, on: stored.on, mayAsk: stored.mayAsk, entries: shownEntries(stored.entries), asCame: false };
}

export function fieldAgentOf(field: FieldName, stored: StoredFieldMemory | null | undefined): FieldAgent {
  const spec = FIELD_AGENTS[field];
  return { field, label: spec.label, kind: spec.kind, proposedTask: spec.task, fromStart: spec.fromStart, memory: fieldMemoryOf(field, stored) };
}

/** Every field with its agent, in the fields' order. */
export function fieldAgentsOf(stored: readonly StoredFieldMemory[]): FieldAgent[] {
  const byField = new Map(stored.map((one) => [one.field, one]));
  return FIELD_NAMES.map((field) => fieldAgentOf(field, byField.get(field)));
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
export function fieldMemoryPrompt(memory: Pick<FieldMemory, "task" | "entries"> & { mayAsk?: boolean }): string {
  const task = memory.mayAsk ? `${memory.task}\n\n${MAY_ASK}` : memory.task;
  if (memory.entries.length === 0) return task;
  return `${task}\n\n${KEEP_IN_MIND}\n${memory.entries.map((entry) => `- ${entry.text}`).join("\n")}`;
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
export function changeFieldMemory(field: FieldName, stored: StoredFieldMemory | null | undefined, change: FieldMemoryChange, by: MemoryAuthor, now: Date): { stored: StoredFieldMemory | null } | { problem: string } {
  const spec = FIELD_AGENTS[field];
  if (!stored && !spec.fromStart && typeof change.task !== "string") return { problem: `${spec.label} has no agent yet. Give it a task first: say what its agent should do.` };
  if (change.task === null && !spec.fromStart) return { problem: `${spec.label} has no task that sluis came with to go back to. Give it a task, or remove its memory.` };
  if (change.mayAsk !== undefined && spec.kind !== "write") return { problem: `${spec.label}'s agent can always ask when it has nothing to go on. Only the fields it writes, the title and the description, have this switch.` };
  if (typeof change.task === "string" && readsLikeToken(change.task)) return { problem: TOKEN_REFUSED };

  let entries = stored?.entries ?? [];
  if (change.entries) {
    const changed = changeEntries(entries, change.entries, by, now.toISOString(), { room: FIELD_MEMORY_LIMITS.entries, whose: `What ${spec.label}'s agent keeps in mind`, memory: `${spec.label}'s memory` });
    if ("problem" in changed) return changed;
    entries = changed.entries;
  }

  const next: StoredFieldMemory = {
    field,
    // A task as sluis has it for the field is kept as "the task sluis comes with", so it follows a later version's.
    task: change.task === undefined ? (stored?.task ?? null) : change.task === null || (spec.fromStart && change.task === spec.task) ? null : change.task,
    on: change.on ?? stored?.on ?? true,
    mayAsk: change.mayAsk ?? stored?.mayAsk ?? false,
    entries,
  };
  return { stored: asSluisCameWithIt(next) ? null : next };
}

/** Whether what's kept for a field says nothing sluis doesn't come with: then the file needs no line for it. */
export function asSluisCameWithIt(stored: StoredFieldMemory): boolean {
  return FIELD_AGENTS[stored.field].fromStart && stored.task === null && stored.on && !stored.mayAsk && stored.entries.length === 0;
}
