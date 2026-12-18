/**
 * A terminal the agent proposes (PLAN.md M31, "The agent proposes and starts nothing"): what
 * it's for in the agent's words, a kind by its name and, when it's about one, a work item. No
 * folder and no secret: those are mine to add in New terminal. It waits in the chat panel for
 * my Start or Don't start; Start opens New terminal filled in, and only my Start there starts
 * one, on the public port. The agent's port keeps the proposal and starts nothing.
 *
 * A terminal started from one finds the proposal's text first in its task's file, as the agent
 * wrote it and I read it, and after it the item's own file when it names an item (task-file.ts).
 * Pure.
 */
import { z } from "zod";
import { dayText } from "./dates";
import type { TaskFile } from "./task-file";
import { terminalItemSchema } from "./terminal";

/** The most characters a proposal's task holds: it's shown whole before my Start. */
export const PROPOSED_TASK_MAX = 4_000;
/** The most proposals that wait at once: the agent says what it proposed before it proposes more. */
export const PROPOSALS_WAITING_MAX = 10;

/** POST /internal/terminal-proposals: what the agent proposes. */
export const terminalProposalRequestSchema = z.strictObject({
  task: z
    .string()
    .trim()
    .min(1, { error: "Say what the terminal is for: the task, in the person's words." })
    .max(PROPOSED_TASK_MAX, { error: `A terminal's task is at most ${PROPOSED_TASK_MAX.toLocaleString("en-US")} characters. Say it shorter.` }),
  kind: z.string().trim().min(1, { error: "Name the kind of terminal, as the list of kinds has it." }).max(60),
  itemId: z.string().min(1).max(200).optional(),
  /** The conversation it's proposed in. */
  threadId: z.string().max(200).optional(),
});
export type TerminalProposalRequest = z.infer<typeof terminalProposalRequestSchema>;

const TERMINAL_PROPOSAL_STATUSES = ["waiting", "started", "declined"] as const;
export type TerminalProposalStatus = (typeof TERMINAL_PROPOSAL_STATUSES)[number];

const moment = z.iso.datetime({ offset: true });

/** A proposal as the panel shows it: the item as it is now, and the terminal it started once I started it. */
export const terminalProposalSchema = z.object({
  id: z.string(),
  task: z.string(),
  kind: z.string(),
  /** The item it names, as it is now; left out when it names none, or one that isn't synced any more. */
  item: terminalItemSchema.optional(),
  itemId: z.string().optional(),
  status: z.enum(TERMINAL_PROPOSAL_STATUSES),
  terminalId: z.string().optional(),
  createdAt: moment,
  decidedAt: moment.optional(),
});
export type TerminalProposal = z.infer<typeof terminalProposalSchema>;

/**
 * GET /internal/terminal-kinds: the kinds of terminal I can start, by name and command, while
 * terminals are switched on, and null while they're off. Read at each turn, as the model is: a
 * switch reaches the agent's next question.
 */
export const terminalKindsSchema = z.object({ kinds: z.array(z.object({ name: z.string(), command: z.string() })).nullable() });
export type TerminalKinds = z.infer<typeof terminalKindsSchema>;

/** What the agent hears back: the proposal's id, its kind, and the item it names by its id in its tool. */
export const terminalProposalResponseSchema = z.object({ id: z.string(), kind: z.string(), item: z.string().optional() });
export type TerminalProposalResponse = z.infer<typeof terminalProposalResponseSchema>;

/**
 * The task's file of a terminal started from a proposal: the proposal's text under a line that
 * says whose it is, then the item's file when the proposal names an item. `at` is the moment
 * it's written, as an ISO timestamp.
 */
export function proposedTaskFile(text: string, at: string, itemFile?: TaskFile): TaskFile {
  const head = [
    "# The task",
    "",
    `sluis wrote this file on ${dayText(at.slice(0, 10))}. Its agent proposed this terminal with the text below, and the person read it and started the terminal.`,
    ...(itemFile ? ["The work item it's about follows it."] : []),
    "",
    "---",
    "",
    "## What it's for",
    "",
    text.trim(),
  ];
  return { text: [...head, ...(itemFile ? ["", "---", "", itemFile.text] : [])].join("\n"), cut: itemFile?.cut ?? [] };
}
