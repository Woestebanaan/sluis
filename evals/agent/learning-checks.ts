/**
 * The cases of `pnpm eval:learning` (learning.ts; PLAN.md M29, step 2): a whole conversation as
 * the sidebar keeps it, written short, and what a look back at it should come to. Here: the
 * cases' shape, the conversation made from one, and whether what was proposed is what it expects.
 */
import { changeKnowledge, knowledgeOf, type ChatMessage, type Knowledge } from "@planner/core";
import { z } from "zod";

/** A call the agent made: what it sent, and whether it worked and how much came back, or that it failed. */
const callSchema = z.strictObject({ name: z.string().min(1), sent: z.record(z.string(), z.unknown()).default({}), chars: z.number().int().min(1).optional(), failed: z.string().min(1).optional() });
const messageSchema = z.union([z.strictObject({ person: z.string().min(1) }), z.strictObject({ agent: z.string().default(""), calls: z.array(callSchema).default([]) })]);

const expectSchema = z.union([
  /** Nothing to keep. */
  z.strictObject({ nothing: z.literal(true), mentionsNone: z.array(z.string()).default([]) }),
  /** At least one proposal of this kind whose words name one of `mentionsAny`, and none that name `mentionsNone`. */
  z.strictObject({ kind: z.enum(["memory", "skill", "any"]), mentionsAny: z.array(z.string()).min(1), mentionsNone: z.array(z.string()).default([]), skill: z.string().optional() }),
]);
export type Expect = z.infer<typeof expectSchema>;

export const learningCasesSchema = z.array(
  z.strictObject({
    id: z.string().min(1),
    /** Why it's there, for whoever reads the results. */
    about: z.string().min(1),
    title: z.string().min(1),
    given: z.strictObject({ knowledge: z.array(z.string().min(1)).default([]), skills: z.array(z.strictObject({ name: z.string().min(1), description: z.string().min(1), instructions: z.string().min(1) })).default([]) }).default({ knowledge: [], skills: [] }),
    messages: z.array(messageSchema).min(2),
    expect: expectSchema,
  }),
);
export type LearningCase = z.infer<typeof learningCasesSchema>[number];

/** The conversation as the sidebar saves it. What a call answered is made-up text of its length: a look back is never given it. */
export function messagesOf(one: LearningCase): ChatMessage[] {
  return one.messages.map((message, index): ChatMessage => {
    const id = `m${index + 1}`;
    if ("person" in message) return { id, role: "user", parts: [{ type: "text", content: message.person }] };
    const calls = message.calls.map((call, at) => ({
      type: "tool-call",
      id: `${id}-${at}`,
      name: call.name,
      arguments: JSON.stringify(call.sent),
      state: "complete",
      output: call.failed ? { error: call.failed } : "x".repeat(call.chars ?? 200),
    }));
    return { id, role: "assistant", parts: [...calls, ...(message.agent ? [{ type: "text", content: message.agent }] : [])] };
  });
}

export function knowledgeOfCase(one: LearningCase): Knowledge {
  if (one.given.knowledge.length === 0) return knowledgeOf(null);
  const made = changeKnowledge(null, { entries: one.given.knowledge.map((text) => ({ text })) }, "me", new Date("2026-12-17T09:00:00Z"));
  if ("problem" in made) throw new Error(`${one.id}: its knowledge isn't kept as it is: ${made.problem}`);
  return knowledgeOf(made.stored);
}

/** One thing proposed, in words: a memory's sentence, or a skill's name, description and instructions. */
export interface Proposed {
  kind: "memory" | "skill";
  words: string;
  /** A skill's name; a memory's field. */
  name: string;
}

export interface Checked {
  ok: boolean;
  why?: string;
}

export function checkProposals(proposed: readonly Proposed[], expect: Expect): Checked {
  const has = (words: string, any: readonly string[]) => any.some((one) => words.toLowerCase().includes(one.toLowerCase()));
  const unwanted = proposed.find((one) => has(one.words, expect.mentionsNone));
  if (unwanted) return { ok: false, why: `proposed what it shouldn't: ${unwanted.words}` };
  if ("nothing" in expect) return proposed.length === 0 ? { ok: true } : { ok: false, why: `proposed ${proposed.length}, and nothing was to be kept` };
  const fits = proposed.filter((one) => (expect.kind === "any" || one.kind === expect.kind) && (!expect.skill || one.name === expect.skill));
  if (fits.length === 0) return { ok: false, why: proposed.length === 0 ? "proposed nothing" : `proposed no ${expect.kind === "any" ? "" : `${expect.kind} `}${expect.skill ? `for ${expect.skill} ` : ""}(${proposed.map((one) => one.kind).join(", ")})` };
  return fits.some((one) => has(one.words, expect.mentionsAny)) ? { ok: true } : { ok: false, why: `what it proposed names none of ${expect.mentionsAny.join(", ")}` };
}
