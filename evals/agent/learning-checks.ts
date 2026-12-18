/**
 * The cases of `pnpm eval:learning` (learning.ts; PLAN.md M29, step 2): a whole conversation as
 * the sidebar keeps it, written short, and what a look back at it should come to. Here: the
 * cases' shape, the conversation made from one, whether what was proposed is what it expects,
 * and the question to ask afterwards (`then`), which says whether what was kept helps.
 */
import { applySkillOp, changeKnowledge, knowledgeOf, resolveSkillProposal, type ChatMessage, type Knowledge, type SkillProposalRequest, type SkillText } from "@planner/core";
import { z } from "zod";
import { evalCaseSchema } from "./score";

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
    /**
     * A question for a new conversation that what was kept should change the answer to, with what
     * `pnpm eval:agent` expects of it (score.ts). It's asked without what was kept and with it.
     */
    then: z.strictObject({ question: z.string().min(1), expect: evalCaseSchema.shape.expect }).optional(),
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
  /** What saving it comes to: a sentence added to that memory, or the skill's words. A sentence changed or removed isn't carried on. */
  kept?: { sentence: string } | { skill: SkillText };
}

/** A proposed skill as the api answers it, by core's rules: what the skill becomes, or why it isn't kept. */
export function skillAfter(one: LearningCase, name: string, request: SkillProposalRequest): { next: SkillText } | { problem: string } {
  const given = one.given.skills.find((skill) => skill.name === name);
  const current = given ? { description: given.description, body: given.instructions.trim() } : null;
  // A case's skills are on.
  const resolved = resolveSkillProposal(name, current, request, true);
  return "problem" in resolved ? resolved : applySkillOp(name, current, resolved.op);
}

/**
 * The case's `then` as cases of `pnpm eval:agent`: its question without what was kept
 * (`…-without`), and once for each run that kept something, with it (`…-with-1`). A skill the
 * look back wrote is on there, as after Save and switch on. What the difference between the two
 * says is whether the lesson reaches the next conversation.
 */
export function casesAfter(one: LearningCase, runs: readonly (readonly Proposed[])[]): Record<string, unknown>[] {
  if (!one.then) return [];
  const { question, expect } = one.then;
  const given = (memories: Record<string, string[]>, skills: readonly { name: string; description: string; instructions: string }[]) => {
    const parts = { ...(Object.keys(memories).length > 0 ? { memories } : {}), ...(skills.length > 0 ? { skills } : {}) };
    return Object.keys(parts).length > 0 ? { given: parts } : {};
  };
  const before = (): Record<string, string[]> => (one.given.knowledge.length > 0 ? { knowledge: [...one.given.knowledge] } : {});
  const after = runs.flatMap((proposed, index) => {
    const memories = before();
    const skills = new Map(one.given.skills.map((skill) => [skill.name, skill]));
    for (const { name, kept } of proposed) {
      if (!kept) continue;
      if ("sentence" in kept) (memories[name] ??= []).push(kept.sentence);
      else skills.set(name, { name, description: kept.skill.description, instructions: kept.skill.body });
    }
    return proposed.some((one) => one.kept) ? [{ id: `${one.id}-with-${index + 1}`, question, ...given(memories, [...skills.values()]), expect }] : [];
  });
  return [{ id: `${one.id}-without`, question, ...given(before(), one.given.skills), expect }, ...after];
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
