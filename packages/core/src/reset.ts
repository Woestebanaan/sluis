/**
 * Reset, on the settings page (PLAN.md milestone 26, "Reset"): what the desktop app can clear to
 * start over, the words the page and the api use for each part, and which part takes another
 * along. The database's side is packages/db/src/reset.ts; the desktop app runs it as it starts
 * again, before anything else opens (apps/desktop/src/desktop.ts). A factory reset is all of it
 * and the data folder made new. Nothing in a reset changes Jira or Azure DevOps.
 */
import { z } from "zod";

/** What can be reset on its own, in the page's order. This window's own choices are the page's alone. */
export const RESET_PARTS = ["connections", "ai", "items", "drafts", "duplicates", "chats", "memories", "skills", "terminals", "jobs", "keys"] as const;
const resetPartSchema = z.enum(RESET_PARTS);
export type ResetPart = z.infer<typeof resetPartSchema>;

export const RESET_PART_WORDS: Record<ResetPart, { label: string; description: string }> = {
  connections: { label: "Connections", description: "Jira and Azure DevOps, their tokens, who you are in each, and the mapping." },
  // Skills and MCP servers are under AI on the Settings page (2026-12-18), and aren't part of this.
  ai: { label: "AI", description: "The chat and embeddings models with their keys, and whether field agents and duplicate detection run. The skills and the MCP servers stay." },
  items: {
    label: "Work items",
    description: "Everything read from your tools: items, links, history, comments, boards and sprints. While a tool is still connected, they're read again when sluis starts.",
  },
  drafts: { label: "Drafts and changes", description: "Drafts that wait, the files waiting to go with them, the history of applied changes, and links kept only in sluis." },
  duplicates: { label: "Duplicates", description: "The pairs found, the judge's verdicts and your decisions about them, and when each item was scanned." },
  chats: { label: "Chats", description: "Your conversations with the agent, and the list of the calls the agents made to MCP servers." },
  memories: {
    label: "Memories",
    description: "The general knowledge, what each field's agent does and keeps in mind, and the changes to them the agent proposed: memories.jsonc is taken away. The title's and the description's go back to how sluis came with them.",
  },
  skills: {
    label: "Skills",
    description: "The skills folder with every skill in it, your own too, which of them are on, and what the agent proposed. Copy out first what you want to keep.",
  },
  terminals: {
    label: "Terminals",
    description: "The list of terminals, and Settings › Terminals: the switch, the clusters you enabled and the kinds. A terminal that's still on a cluster stays there until the cluster removes it. kubectl's own file isn't touched.",
  },
  jobs: { label: "Background jobs", description: "When each job runs, back to the usual times, and how its runs went." },
  keys: {
    label: "New keys",
    description: "New keys for the tokens sluis keeps. Connections and AI go too: new keys can't open what the old ones locked. So does the copy kept before the last update, which holds the old keys.",
  },
};

/** What a part takes along. New keys can't open the tokens and model keys the old ones sealed. */
const TAKES: Partial<Record<ResetPart, readonly ResetPart[]>> = { keys: ["connections", "ai"] };

/** Why a reset of new keys without the connections and AI is refused. */
export const KEYS_TAKE_TOKENS = "New keys can't open the tokens and model keys saved now, so Connections and AI are reset with them.";

/**
 * The parts with one turned on or off. On, it brings what it takes along; off, whatever took it
 * along goes off too. In RESET_PARTS's order.
 */
export function withResetPart(parts: readonly ResetPart[], part: ResetPart, on: boolean): ResetPart[] {
  const next = new Set(parts);
  if (on) {
    next.add(part);
    for (const taken of TAKES[part] ?? []) next.add(taken);
  } else {
    next.delete(part);
    for (const other of RESET_PARTS) if (TAKES[other]?.includes(part)) next.delete(other);
  }
  return RESET_PARTS.filter((one) => next.has(one));
}

/** The part that holds this one on, when another chosen part takes it along: the page says so beside it. */
export function resetPartTakenBy(parts: readonly ResetPart[], part: ResetPart): ResetPart | undefined {
  return parts.find((other) => TAKES[other]?.includes(part));
}

/**
 * What POST /api/reset takes: chosen parts, or a factory reset, which is everything with the
 * data folder made new, as on the app's first start.
 */
export const resetRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("factory") }),
  z.object({
    kind: z.literal("parts"),
    parts: z
      .array(resetPartSchema)
      .min(1, "Pick at least one thing to reset.")
      .refine((parts) => parts.every((part) => (TAKES[part] ?? []).every((taken) => parts.includes(taken))), KEYS_TAKE_TOKENS),
  }),
]);
export type ResetRequest = z.infer<typeof resetRequestSchema>;

/**
 * What GET /api/reset and POST /api/reset answer: which run of sluis this is. A reset ends it and
 * starts another, and the page waits until a different run answers.
 */
export const resetStatusSchema = z.object({ run: z.string().min(1) });
export type ResetStatus = z.infer<typeof resetStatusSchema>;

