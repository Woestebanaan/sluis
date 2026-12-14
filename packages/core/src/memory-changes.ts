/**
 * A change to a memory that the chat agent proposes with `remember` (PLAN.md M30): to what a
 * field's agent does and keeps in mind, or to what the agent itself knows (knowledge.ts). The
 * agent only proposes: the change waits, shown whole, until I click Save in the app's own
 * window, as a draft waits for Apply. Unless I switched asking off, when it's saved at once as
 * the agent's.
 *
 * Three shapes, each checked:
 * - what the agent asks for (memoryProposalRequestSchema): an action, and for a sentence its
 *   number as `remember` showed it, or as the prompt numbers what the agent knows;
 * - the change as it's kept (memoryOpSchema): that sentence by its id with the words it had, so
 *   a click later changes what was shown and nothing that came in between;
 * - the change as the page reads it (memoryChangeSchema): in words, with what it was and what
 *   it becomes, whether it waits, was saved or wasn't, and whether I've seen it: one that
 *   waits, or was saved without asking, wants looking at (the count on Memories in the menu).
 *
 * `field` names the memory wherever one is named here: a field, or `knowledge` for what the
 * agent knows.
 *
 * Pure: the rules for a memory itself are field-agents.ts's and knowledge.ts's, which every op
 * goes through.
 */
import { z } from "zod";
import { changeFieldMemory, FIELD_AGENTS, FIELD_MEMORY_LIMITS, fieldAgentSchema, fieldMemoryOf, type MemoryAuthor } from "./field-agents";
import { changeKnowledge, KNOWLEDGE, KNOWLEDGE_LABEL, KNOWLEDGE_LIMITS, knowledgeOf, knowledgeSchema, memoryNameSchema, type MemoryName } from "./knowledge";
import { withFieldMemory, withKnowledge, type StoredMemories } from "./memories";

/** How many changes can wait for my click at once: more than I'd read, so what comes after is refused, in words. */
export const MEMORY_CHANGES_WAITING_MAX = 20;

/** What `remember` can ask for besides showing a memory. */
export const MEMORY_PROPOSAL_ACTIONS = ["add", "change", "remove", "set_task", "switch_on", "switch_off", "forget"] as const;

/** POST /internal/memories/:field/proposals: what the agent's tool sends. */
export const memoryProposalRequestSchema = z.strictObject({
  action: z.enum(MEMORY_PROPOSAL_ACTIONS),
  /** For add and change: the sentence to keep in mind. For set_task: the whole task. */
  text: z.string().trim().min(1).max(FIELD_MEMORY_LIMITS.task).optional(),
  /** For change and remove: which thing it keeps in mind, by its number, from 1. */
  entry: z.number().int().min(1).max(KNOWLEDGE_LIMITS.entryCount).optional(),
  /** Why, in a sentence I can check. */
  reason: z.string().trim().max(300).optional(),
  /** The conversation it was proposed in. */
  threadId: z.string().min(1).max(200).optional(),
});
export type MemoryProposalRequest = z.infer<typeof memoryProposalRequestSchema>;

const entryText = z.string().min(1).max(FIELD_MEMORY_LIMITS.entry);

/** The change as it's kept until I decide. */
const memoryOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), text: entryText }),
  z.strictObject({ op: z.literal("change"), entryId: z.string().min(1), was: z.string(), text: entryText }),
  z.strictObject({ op: z.literal("remove"), entryId: z.string().min(1), was: z.string() }),
  z.strictObject({ op: z.literal("task"), task: z.string().min(1).max(FIELD_MEMORY_LIMITS.task) }),
  z.strictObject({ op: z.literal("switch"), on: z.boolean() }),
  z.strictObject({ op: z.literal("forget") }),
]);
export type MemoryOp = z.infer<typeof memoryOpSchema>;

const MEMORY_CHANGE_STATUSES = ["waiting", "saved", "dropped"] as const;
export type MemoryChangeStatus = (typeof MEMORY_CHANGE_STATUSES)[number];

/** A proposed change as the page reads it, for the conversation it was proposed in and for the Memories page. */
export const memoryChangeSchema = z.object({
  id: z.string(),
  /** The memory it changes: a field, or `knowledge`. */
  field: memoryNameSchema,
  label: z.string(),
  op: memoryOpSchema,
  /** The change in a sentence. */
  words: z.string(),
  /** What's there now for what it changes, and what there will be: null for nothing. As it was when proposed. */
  was: z.string().nullable(),
  becomes: z.string().nullable(),
  reason: z.string().nullable(),
  status: z.enum(MEMORY_CHANGE_STATUSES),
  /** False while it wants looking at: it waits for my click, or it was saved without asking and I haven't said I saw it. */
  seen: z.boolean(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  threadId: z.string().nullable(),
});
export type MemoryChange = z.infer<typeof memoryChangeSchema>;

/**
 * GET /internal/memories, for the agent's `remember` and its prompt, and the part of
 * GET /api/memories that says the same. `agentsOn`: whether fields have their agents at all
 * (Settings, under AI, Memories: "Field agents"). `knowledgeOn`: whether the agent reads the
 * general knowledge (there: "General knowledge"). `knowledge`: the general knowledge itself. `fromAgent`:
 * the chat agent's changes that want looking at, oldest first: those that wait for my click,
 * and those saved without asking that I haven't said I saw.
 */
export const fieldAgentsResponseSchema = z.object({ agentsOn: z.boolean(), knowledgeOn: z.boolean(), knowledge: knowledgeSchema, fields: z.array(fieldAgentSchema), fromAgent: z.array(memoryChangeSchema) });
export type FieldAgentsResponse = z.infer<typeof fieldAgentsResponseSchema>;

/** Something wrong in memories.jsonc: where, and which memory isn't read from it meanwhile. */
const memoriesProblemSchema = z.object({ message: z.string(), line: z.number().int().optional(), memory: memoryNameSchema.optional() });
export type MemoriesProblem = z.infer<typeof memoriesProblemSchema>;

/**
 * GET /api/memories: the same, and the file they're kept in, for the app's own window alone.
 * `canOpen`: whether this sluis can open the file in an editor; `problems`: what's wrong in it,
 * which keeps what was read before in use.
 */
export const memoriesViewSchema = fieldAgentsResponseSchema.extend({ file: z.object({ path: z.string(), canOpen: z.boolean(), problems: z.array(memoriesProblemSchema) }) });
export type MemoriesView = z.infer<typeof memoriesViewSchema>;

/** What the agent's tool is answered with: the change in words, and whether it waits for my click or is saved already. */
export const memoryProposalResponseSchema = z.object({ id: z.string(), field: memoryNameSchema, label: z.string(), words: z.string(), waits: z.boolean() });
export type MemoryProposalResponse = z.infer<typeof memoryProposalResponseSchema>;

/** POST /api/memories/changes/:id/save: the change as saved, and after it the field's agent, or what the agent knows. */
export const memoryChangeSavedSchema = z.object({ change: memoryChangeSchema, agent: fieldAgentSchema.nullable(), knowledge: knowledgeSchema.nullable() });
export type MemoryChangeSaved = z.infer<typeof memoryChangeSavedSchema>;

const quoted = (text: string) => `"${text}"`;

/** The op the agent's request comes to against the memories as they are now, or why it can't be proposed, in words the model can act on. */
export function resolveMemoryProposal(memories: StoredMemories, name: MemoryName, request: MemoryProposalRequest): { op: MemoryOp } | { problem: string } {
  const needsText = (what: string): { problem: string } => ({ problem: `Give ${what} as text.` });
  const tooLong = (text: string): { problem: string } | undefined =>
    text.length > FIELD_MEMORY_LIMITS.entry ? { problem: `One sentence is at most ${FIELD_MEMORY_LIMITS.entry} characters; this is ${text.length}. Say it shorter.` } : undefined;
  /** The sentence a number names, in a list that's said as `whose` keeps or knows it. */
  const entryOf = (entries: readonly { id: string; text: string }[], whose: string, toSee: string): { entry: { id: string; text: string } } | { problem: string } => {
    if (request.entry === undefined) return { problem: `Say which one, by its number. ${toSee}` };
    const entry = entries[request.entry - 1];
    if (entry) return { entry };
    const count = entries.length;
    return { problem: `${whose} ${count === 0 ? "nothing" : count === 1 ? "one thing" : `${count} things`}; there's no number ${request.entry}. ${toSee}` };
  };
  const changed = (entries: readonly { id: string; text: string }[], whose: string, toSee: string): { op: MemoryOp } | { problem: string } => {
    const found = entryOf(entries, whose, toSee);
    if ("problem" in found) return found;
    if (request.action === "remove") return { op: { op: "remove", entryId: found.entry.id, was: found.entry.text } };
    if (!request.text) return needsText("the sentence as it should be");
    if (request.text === found.entry.text) return { problem: `Number ${request.entry} says that already: ${quoted(found.entry.text)}.` };
    return tooLong(request.text) ?? { op: { op: "change", entryId: found.entry.id, was: found.entry.text, text: request.text } };
  };

  if (name === KNOWLEDGE) {
    const knowledge = knowledgeOf(memories.knowledge);
    const toSee = "Call remember with action show and field knowledge to see what you know, numbered.";
    switch (request.action) {
      case "add":
        if (!request.text) return needsText("the sentence to know");
        return tooLong(request.text) ?? { op: { op: "add", text: request.text } };
      case "change":
      case "remove":
        return changed(knowledge.entries, "You know", toSee);
      case "switch_on":
      case "switch_off": {
        const on = request.action === "switch_on";
        if (knowledge.on === on) return { problem: `What you know is switched ${on ? "on" : "off"} already.` };
        return { op: { op: "switch", on } };
      }
      case "set_task":
        return { problem: "What you know has no task: it's a list of sentences. Add one with action add, or name a field whose agent's task you mean." };
      case "forget":
        return { problem: "What you know isn't removed whole. Remove a sentence by its number with action remove, or switch it off with switch_off." };
    }
  }

  const { label, fromStart } = FIELD_AGENTS[name];
  const stored = memories.fields[name];
  const memory = fieldMemoryOf(name, stored);
  const noAgent = `${label} has no agent yet. Propose its task first: action set_task, with what its agent should do as text.`;
  switch (request.action) {
    case "add": {
      if (!memory) return { problem: noAgent };
      if (!request.text) return needsText("the sentence to keep in mind");
      return tooLong(request.text) ?? { op: { op: "add", text: request.text } };
    }
    case "change":
    case "remove":
      if (!memory) return { problem: noAgent };
      return changed(memory.entries, `${label}'s agent keeps in mind`, `Call remember with action show for ${name} to see what it keeps in mind, numbered.`);
    case "set_task":
      if (!request.text) return needsText("the whole task");
      if (memory && request.text === memory.task) return { problem: `That is ${label}'s task already.` };
      return { op: { op: "task", task: request.text } };
    case "switch_on":
    case "switch_off": {
      if (!memory) return { problem: noAgent };
      const on = request.action === "switch_on";
      if (memory.on === on) return { problem: `${label}'s agent is ${on ? "on" : "off"} already.` };
      return { op: { op: "switch", on } };
    }
    case "forget":
      if (!memory) return { problem: `${label} has no memory to remove.` };
      if (fromStart && !stored) return { problem: `${label}'s memory is as sluis came with it: there's nothing to reset.` };
      return { op: { op: "forget" } };
  }
}

/** What a change does, without the words it's about: the heading over it where it's shown whole. */
export function memoryOpTitle(name: MemoryName, op: MemoryOp): string {
  if (name === KNOWLEDGE) {
    switch (op.op) {
      case "add":
        return "Know from now on";
      case "change":
        return "Change the general knowledge";
      case "remove":
        return "No longer know";
      case "switch":
        return op.on ? "Have the agent read what it knows again" : "Stop the agent reading what it knows";
      default:
        return KNOWLEDGE_LABEL;
    }
  }
  const { label, fromStart } = FIELD_AGENTS[name];
  switch (op.op) {
    case "add":
      return `Keep in mind for ${label}`;
    case "change":
      return `Change what ${label}'s agent keeps in mind`;
    case "remove":
      return `No longer keep in mind for ${label}`;
    case "task":
      return `A new task for ${label}'s agent`;
    case "switch":
      return `Switch ${label}'s agent ${op.on ? "on" : "off"}`;
    case "forget":
      return fromStart ? `Reset ${label}'s memory to how sluis came with it` : `Remove ${label}'s memory`;
  }
}

/** The change in a sentence, for the model and for a list of what waits. */
export function memoryOpWords(name: MemoryName, op: MemoryOp): string {
  const title = memoryOpTitle(name, op);
  switch (op.op) {
    case "add":
      return `${title}: ${quoted(op.text)}`;
    case "change":
      return `${title}: ${quoted(op.was)} becomes ${quoted(op.text)}`;
    case "remove":
      return `${title}: ${quoted(op.was)}`;
    default:
      return title;
  }
}

/** What's there now for what the op changes, and what there will be. Null for nothing. */
export function memoryOpPreview(memories: StoredMemories, name: MemoryName, op: MemoryOp): { was: string | null; becomes: string | null } {
  const onOrOff = (on: boolean) => (on ? "On" : "Off");
  switch (op.op) {
    case "add":
      return { was: null, becomes: op.text };
    case "change":
      return { was: op.was, becomes: op.text };
    case "remove":
      return { was: op.was, becomes: null };
    default:
  }
  if (name === KNOWLEDGE) return op.op === "switch" ? { was: onOrOff(knowledgeOf(memories.knowledge).on), becomes: onOrOff(op.on) } : { was: null, becomes: null };
  const memory = fieldMemoryOf(name, memories.fields[name]);
  const { fromStart, task } = FIELD_AGENTS[name];
  const whole = (of: { task: string; entries: readonly { text: string }[] }) => [of.task, ...of.entries.map((entry) => `- ${entry.text}`)].join("\n");
  switch (op.op) {
    case "task":
      return { was: memory?.task ?? null, becomes: op.task };
    case "switch":
      return { was: memory ? onOrOff(memory.on) : null, becomes: onOrOff(op.on) };
    case "forget":
      return { was: memory ? whole(memory) : null, becomes: fromStart ? task : null };
  }
}

/**
 * The memories with a kept op made to one of them, as memories.jsonc should keep them, or why
 * not, in words for me: the click comes later than the proposal, and the memory may have moved.
 * A sentence is found by the id it had, which says its words are the same; one I changed
 * meanwhile, here or in the file, is another sentence, and the op no longer fits.
 */
export function applyMemoryOp(memories: StoredMemories, name: MemoryName, op: MemoryOp, by: MemoryAuthor, now: Date): { memories: StoredMemories } | { problem: string } {
  const knows = name === KNOWLEDGE;
  const entries = knows ? knowledgeOf(memories.knowledge).entries : (fieldMemoryOf(name, memories.fields[name])?.entries ?? []);
  const kept = entries.map(({ id, text }) => ({ id, text }));
  const moved = { problem: `${knows ? KNOWLEDGE_LABEL : `What ${FIELD_AGENTS[name].label}'s agent keeps in mind`} changed since this was proposed, so it no longer fits. Ask the agent again.` };
  /** The list as the op leaves it, or nothing when the op isn't about the list. */
  const list = (): { entries: { id?: string; text: string }[] } | { problem: string } | undefined => {
    switch (op.op) {
      case "add":
        return { entries: [...kept, { text: op.text }] };
      case "change":
      case "remove": {
        const entry = kept.find((one) => one.id === op.entryId) ?? kept.find((one) => one.text === op.was);
        if (!entry || entry.text !== op.was) return moved;
        return { entries: op.op === "remove" ? kept.filter((one) => one !== entry) : kept.map((one) => (one === entry ? { id: one.id, text: op.text } : one)) };
      }
      default:
        return undefined;
    }
  };
  const listed = list();
  if (listed && "problem" in listed) return listed;

  if (name === KNOWLEDGE) {
    if (op.op === "task" || op.op === "forget") return { problem: "What the agent knows has no task and isn't removed whole, so this change can't be made." };
    const changed = changeKnowledge(memories.knowledge, listed ?? { on: op.op === "switch" ? op.on : true }, by, now);
    return "problem" in changed ? changed : { memories: withKnowledge(memories, changed.stored) };
  }
  if (op.op === "forget") return { memories: withFieldMemory(memories, name, null) };
  const changed = changeFieldMemory(name, memories.fields[name], listed ?? (op.op === "task" ? { task: op.task } : { on: op.op === "switch" ? op.on : true }), by, now);
  return "problem" in changed ? changed : { memories: withFieldMemory(memories, name, changed.stored) };
}
