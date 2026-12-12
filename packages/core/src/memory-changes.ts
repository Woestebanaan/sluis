/**
 * A change to a field's memory that the chat agent proposes with `remember` (PLAN.md M30). The
 * agent only proposes: the change waits, shown whole, until I click Save in the app's own
 * window, as a draft waits for Apply. Unless I switched asking off, when it's saved at once as
 * the agent's.
 *
 * Three shapes, each checked:
 * - what the agent asks for (memoryProposalRequestSchema): an action, and for something it
 *   keeps in mind its number as `remember` showed it;
 * - the change as it's kept (memoryOpSchema): that entry by its id with the words it had, so a
 *   click later changes what was shown and nothing that came in between;
 * - the change as the page reads it (memoryChangeSchema): in words, with what it was and what
 *   it becomes, whether it waits, was saved or wasn't, and whether I've seen it: one that
 *   waits, or was saved without asking, wants looking at (the mark on Memories in the menu).
 *
 * Pure: the rules for the memory itself are field-agents.ts's, which every op goes through.
 */
import { z } from "zod";
import { changeFieldMemory, FIELD_AGENTS, FIELD_MEMORY_LIMITS, fieldAgentSchema, fieldMemoryOf, fieldNameSchema, type MemoryAuthor, type StoredFieldMemory } from "./field-agents";
import type { FieldName } from "./drafts/field-edit";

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
  entry: z.number().int().min(1).max(FIELD_MEMORY_LIMITS.entryCount).optional(),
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

/** A proposed change as the page reads it, for the conversation it was proposed in and for Settings › Memories. */
export const memoryChangeSchema = z.object({
  id: z.string(),
  field: fieldNameSchema,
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
 * GET /api/memories, and GET /internal/memories for the agent's `remember`. `agentsOn`: whether
 * fields have their agents at all (Settings, under AI: "Field agents"). `fromAgent`: the chat
 * agent's changes that want looking at, oldest first: those that wait for my click, and those
 * saved without asking that I haven't said I saw.
 */
export const fieldAgentsResponseSchema = z.object({ agentsOn: z.boolean(), fields: z.array(fieldAgentSchema), fromAgent: z.array(memoryChangeSchema) });
export type FieldAgentsResponse = z.infer<typeof fieldAgentsResponseSchema>;

/** What the agent's tool is answered with: the change in words, and whether it waits for my click or is saved already. */
export const memoryProposalResponseSchema = z.object({ id: z.string(), field: fieldNameSchema, label: z.string(), words: z.string(), waits: z.boolean() });
export type MemoryProposalResponse = z.infer<typeof memoryProposalResponseSchema>;

/** POST /api/memories/changes/:id/save: the change as saved, and the field's agent after it. */
export const memoryChangeSavedSchema = z.object({ change: memoryChangeSchema, agent: fieldAgentSchema });
export type MemoryChangeSaved = z.infer<typeof memoryChangeSavedSchema>;

const quoted = (text: string) => `"${text}"`;

/** The op the agent's request comes to against the memory as it is now, or why it can't be proposed, in words the model can act on. */
export function resolveMemoryProposal(field: FieldName, stored: StoredFieldMemory | null | undefined, request: MemoryProposalRequest): { op: MemoryOp } | { problem: string } {
  const { label, fromStart } = FIELD_AGENTS[field];
  const memory = fieldMemoryOf(field, stored);
  const noAgent = `${label} has no agent yet. Propose its task first: action set_task, with what its agent should do as text.`;
  const needsText = (what: string): { problem: string } => ({ problem: `Give ${what} as text.` });
  const entryOf = (): { entry: { id: string; text: string } } | { problem: string } => {
    if (!memory) return { problem: noAgent };
    if (request.entry === undefined) return { problem: `Say which one, by its number: call remember with action show for ${field} to see what it keeps in mind, numbered.` };
    const entry = memory.entries[request.entry - 1];
    if (!entry) {
      const count = memory.entries.length;
      return { problem: `${label}'s agent keeps ${count === 0 ? "nothing" : count === 1 ? "one thing" : `${count} things`} in mind; there's no number ${request.entry}. Call remember with action show to see them.` };
    }
    return { entry };
  };

  switch (request.action) {
    case "add": {
      if (!memory) return { problem: noAgent };
      if (!request.text) return needsText("the sentence to keep in mind");
      if (request.text.length > FIELD_MEMORY_LIMITS.entry) return { problem: `One thing to keep in mind is at most ${FIELD_MEMORY_LIMITS.entry} characters; this is ${request.text.length}. Say it shorter.` };
      return { op: { op: "add", text: request.text } };
    }
    case "change": {
      const found = entryOf();
      if ("problem" in found) return found;
      if (!request.text) return needsText("the sentence as it should be");
      if (request.text.length > FIELD_MEMORY_LIMITS.entry) return { problem: `One thing to keep in mind is at most ${FIELD_MEMORY_LIMITS.entry} characters; this is ${request.text.length}. Say it shorter.` };
      if (request.text === found.entry.text) return { problem: `Number ${request.entry} says that already: ${quoted(found.entry.text)}.` };
      return { op: { op: "change", entryId: found.entry.id, was: found.entry.text, text: request.text } };
    }
    case "remove": {
      const found = entryOf();
      if ("problem" in found) return found;
      return { op: { op: "remove", entryId: found.entry.id, was: found.entry.text } };
    }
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
export function memoryOpTitle(field: FieldName, op: MemoryOp): string {
  const { label, fromStart } = FIELD_AGENTS[field];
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
export function memoryOpWords(field: FieldName, op: MemoryOp): string {
  const title = memoryOpTitle(field, op);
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
export function memoryOpPreview(field: FieldName, stored: StoredFieldMemory | null | undefined, op: MemoryOp): { was: string | null; becomes: string | null } {
  const memory = fieldMemoryOf(field, stored);
  const { fromStart, task } = FIELD_AGENTS[field];
  const whole = (of: { task: string; entries: readonly { text: string }[] }) => [of.task, ...of.entries.map((entry) => `- ${entry.text}`)].join("\n");
  switch (op.op) {
    case "add":
      return { was: null, becomes: op.text };
    case "change":
      return { was: op.was, becomes: op.text };
    case "remove":
      return { was: op.was, becomes: null };
    case "task":
      return { was: memory?.task ?? null, becomes: op.task };
    case "switch":
      return { was: memory ? (memory.on ? "On" : "Off") : null, becomes: op.on ? "On" : "Off" };
    case "forget":
      return { was: memory ? whole(memory) : null, becomes: fromStart ? task : null };
  }
}

/**
 * The memory with a kept op made to it, as the database should keep it (null: no row), or why
 * not, in words for me: the click comes later than the proposal, and the memory may have moved.
 */
export function applyMemoryOp(
  field: FieldName,
  stored: StoredFieldMemory | null | undefined,
  op: MemoryOp,
  by: MemoryAuthor,
  now: Date,
  newId: () => string,
): { stored: StoredFieldMemory | null } | { problem: string } {
  const { label } = FIELD_AGENTS[field];
  const memory = fieldMemoryOf(field, stored);
  const kept = (memory?.entries ?? []).map(({ id, text }) => ({ id, text }));
  const moved = { problem: `What ${label}'s agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again.` };
  const change = (next: Parameters<typeof changeFieldMemory>[2]) => changeFieldMemory(field, stored, next, by, now, newId);
  switch (op.op) {
    case "add":
      return change({ entries: [...kept, { text: op.text }] });
    case "change": {
      const at = kept.findIndex((entry) => entry.id === op.entryId);
      if (at < 0 || kept[at]?.text !== op.was) return moved;
      return change({ entries: kept.map((entry) => (entry.id === op.entryId ? { id: entry.id, text: op.text } : entry)) });
    }
    case "remove": {
      const entry = kept.find((one) => one.id === op.entryId);
      if (!entry || entry.text !== op.was) return moved;
      return change({ entries: kept.filter((one) => one.id !== op.entryId) });
    }
    case "task":
      return change({ task: op.task });
    case "switch":
      return change({ on: op.on });
    case "forget":
      return { stored: null };
  }
}
