/**
 * What the agent's tools share (PLAN.md section 14): a result that's a problem in words, the turn
 * a tool is bound to, and how the model names an item and a field.
 */
import { FIELD_AGENTS, FIELD_NAMES, ITEM_ID_EXAMPLES_OR } from "@planner/core";
import { z } from "zod";
import type { ApiProblem } from "./internal-api";

/** Tool results can be a problem in words, which the model reads and acts on. */
export const problemSchema = z.object({ error: z.string() });
export const orProblem = <T extends z.ZodType>(schema: T) => z.union([schema, problemSchema]);
export const isProblem = (value: object): value is ApiProblem => "error" in value;

export interface AgentTurn {
  /** One batch per turn: every draft this turn makes goes in it. */
  batchId: string;
  threadId?: string | undefined;
  /** What the person asked, for the batch's title in the history. */
  summary?: string | undefined;
}

export const itemId = z.string().min(1).describe(`An item id: ${ITEM_ID_EXAMPLES_OR}. A new item drafted with propose_work_item has none until the person applies its draft.`);

/** What a model may call a field besides its name here: what the app calls it, and a word or two people use. */
const FIELD_ALIASES: Record<string, (typeof FIELD_NAMES)[number]> = { tags: "labels", tag: "labels", label: "labels", storypoints: "points", estimate: "points", summary: "title" };

/** The field a model named: its name here, or what the app calls it ("Status" is state, "assignee" assigneeId, "start date" startDate). */
export function fieldNamed(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const plain = value.trim().toLowerCase().replace(/[\s_-]+/g, "");
  return (
    FIELD_NAMES.find((name) => name.toLowerCase() === plain || `${plain}id` === name.toLowerCase() || FIELD_AGENTS[name].label.toLowerCase().replace(/\s+/g, "") === plain) ??
    FIELD_ALIASES[plain] ??
    value
  );
}
