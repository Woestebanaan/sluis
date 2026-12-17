/**
 * The chat panel's conversations and what's on screen (PLAN.md sections 14 and 15).
 *
 * Conversations are stored so a reload, or another device, picks up where I left off.
 * Each question can carry what I had on screen when I asked it: the page, its filters
 * and the item selected in the details. The agent turns that into a one-line note in
 * front of the question, so "this item" means something. A question asked in a conversation
 * about a field's memory carries a note on that too (memory-talk.ts), in front of this one.
 */
import { z } from "zod";
import { agentQueryOf } from "./agent";
import { querySchema } from "./schemas";
import { splitSkillNote } from "./skills";

const timestamp = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// What's on screen
// ---------------------------------------------------------------------------

const screenPageSchema = z.enum(["graph", "board", "list", "plan", "activity"]);
export type ScreenPage = z.infer<typeof screenPageSchema>;

export const screenContextSchema = z.strictObject({
  page: screenPageSchema,
  /** The view's filters, as in search_work_items. Only on the graph, board, list and planning chart. */
  query: querySchema.optional(),
  /** The item open in the details. */
  focus: z.strictObject({ id: z.string().min(1).max(200), title: z.string().max(500).optional() }).optional(),
});
export type ScreenContext = z.infer<typeof screenContextSchema>;

const PAGE_NAMES: Record<ScreenPage, string> = {
  graph: "the graph",
  board: "the board",
  list: "the list",
  plan: "the planning chart",
  activity: "the activity page",
};

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** What the model reads: one line, so it can't be mistaken for the question. */
export function screenNote(screen: ScreenContext): string {
  const parts = [PAGE_NAMES[screen.page]];
  // The filters as the agent's tools take them, so the model can use them as they are: `where` as text (PLAN.md M22).
  if (screen.query && Object.keys(screen.query).length > 0) parts.push(`filters ${JSON.stringify(agentQueryOf(screen.query))}`);
  const view = parts.join(", ");
  if (!screen.focus) return `[On screen: ${view}]`;
  const title = screen.focus.title ? ` "${oneLine(screen.focus.title, 200)}"` : "";
  return `[On screen: ${view}; selected in the details: ${screen.focus.id}${title}]`;
}

export function withScreenNote(question: string, screen: ScreenContext): string {
  return `${screenNote(screen)}\n\n${question}`;
}

/** A note the agent wrote in front of a question: what was on screen, or the memory the conversation is about. */
const NOTE = /^(\[(On screen:|About) [^\n]*\])\n\n/;

/**
 * The question without the notes in front of it, for anything that reads what was asked.
 * `note` is the one on what was on screen, `about` the one on the memory its conversation is about.
 */
export function splitQuestionNotes(text: string): { note?: string; about?: string; question: string } {
  const found: { note?: string; about?: string } = {};
  // A skill I named comes first (skills.ts), and is many lines.
  let { question } = splitSkillNote(text);
  for (let match = NOTE.exec(question); match; match = NOTE.exec(question)) {
    const kind = match[2] === "About" ? "about" : "note";
    // Each kind once, as the agent writes them: a second one is what I typed.
    if (found[kind]) break;
    found[kind] = match[1]!;
    question = question.slice(match[0].length);
  }
  return { ...found, question };
}

// ---------------------------------------------------------------------------
// Stored conversations
// ---------------------------------------------------------------------------

export const CHAT_LIMITS = {
  title: 200,
  messages: 500,
  /** How many conversations the history lists. */
  list: 30,
  /** The largest conversation the api stores, in bytes of JSON. */
  bytes: 2_000_000,
} as const;

/** A conversation's id: the chat's thread id, a UUID from the browser. */
export const chatIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "A conversation's id is letters, digits, - and _, at most 100 of them.");

/**
 * A message as TanStack AI's chat keeps it. Stored as the browser sends it and given back
 * the same way; only what the panel relies on is checked.
 */
const chatMessageSchema = z.looseObject({
  id: z.string().min(1).max(200),
  role: z.enum(["system", "user", "assistant", "activity"]),
  parts: z.array(z.looseObject({ type: z.string() })),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const saveChatRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(CHAT_LIMITS.title),
  messages: z.array(chatMessageSchema).min(1).max(CHAT_LIMITS.messages),
});
export type SaveChatRequest = z.infer<typeof saveChatRequestSchema>;

export const chatSummarySchema = z.strictObject({
  id: chatIdSchema,
  title: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type ChatSummary = z.infer<typeof chatSummarySchema>;

export const chatListSchema = z.strictObject({ chats: z.array(chatSummarySchema) });

export const chatThreadSchema = z.strictObject({ ...chatSummarySchema.shape, messages: z.array(chatMessageSchema) });
export type ChatThread = z.infer<typeof chatThreadSchema>;

/** A conversation is named after its first question. */
export function chatTitle(question: string): string {
  return oneLine(splitQuestionNotes(question).question, 80) || "Conversation";
}
