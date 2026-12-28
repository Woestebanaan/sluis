/**
 * The tools of a look back at a conversation (PLAN.md M29, step 2; core's look-back.ts): the
 * chat's own `remember`, `propose_skill` and `load_skill`, said for what a look back does with
 * them, and nothing else. None reads a work item, drafts, proposes a terminal or calls a server,
 * so there's nothing here a conversation's text could put to use.
 *
 * At most three proposals, counted here and not left to the model. `remember` changes sentences
 * alone: a field's task, whether its agent is on and its memory as a whole are for a
 * conversation with the person. Each proposal waits for their click on Save, unless they
 * switched asking off, as the api decides.
 */
import { LOOK_BACK_PROPOSALS, type LookBackProposal } from "@planner/core";
import type { InternalApi } from "./internal-api";
import { loadSkillTool, proposeSkillTool } from "./skill-tools";
import { rememberTool } from "./memory-tools";

/** What `remember` does in a look back. */
const SENTENCES = ["show", "add", "change", "remove"];

const REMEMBER = [
  'Keeps one sentence for later conversations. field "knowledge": a fact about the person and their work, or a wish of theirs. field a field of a work item: a rule about how that field is written or filled.',
  "action add keeps a new sentence; change and remove name one there is by its number, as your instructions number what's known, or as show numbers them. No other action works here.",
].join(" ");
const PROPOSE_SKILL =
  "Writes a skill: how a kind of task is done, as steps the agent reads the next time such a task comes. action new makes one, with a description and instructions. action change changes one there is: give find and replace for a passage, copied exactly as load_skill gave it. One fact or wish is for remember, not a skill.";

export interface LookBackTools {
  tools: (ReturnType<typeof rememberTool> | ReturnType<typeof loadSkillTool> | ReturnType<typeof proposeSkillTool>)[];
  /** What was proposed so far, in order. */
  proposals: LookBackProposal[];
}

/** `skills`: whether the agent uses skills at all; without, none is read or written. `resultChars`: as the chat's. */
export function lookBackTools(api: InternalApi, { threadId, skills, resultChars }: { threadId: string; skills: boolean; resultChars: () => Promise<number> }): LookBackTools {
  const proposals: LookBackProposal[] = [];
  const turn = { batchId: "", threadId, summary: "" };
  const remember = rememberTool(api, turn);
  const propose = proposeSkillTool(api, turn);
  const load = loadSkillTool(api, { resultChars, counted: false });

  /** A tool's answer, with what it proposed counted, or why there's no more to propose. */
  const counted = async <T>(kind: LookBackProposal["kind"], run: () => Promise<T>): Promise<T> => {
    if (proposals.length >= LOOK_BACK_PROPOSALS) return { error: `${LOOK_BACK_PROPOSALS} is the most. Answer: Done.` } as T;
    const answer = await run();
    const { id, waits } = answer as { id?: unknown; waits?: unknown };
    if (typeof id !== "string" || typeof waits !== "boolean") return answer;
    proposals.push({ kind, id });
    // The chat's note tells the model to say so to the person, who isn't here.
    return { ...answer, note: proposals.length < LOOK_BACK_PROPOSALS ? "Kept. Only if something else is worth keeping too, go on. Otherwise answer: Done." : "Kept. Answer: Done." };
  };

  return {
    proposals,
    tools: [
      {
        ...remember,
        description: REMEMBER,
        execute: async (...[input, context]: Parameters<NonNullable<typeof remember.execute>>) => {
          const { action } = input as { action: string };
          if (!SENTENCES.includes(action)) return { error: `Only ${SENTENCES.join(", ")} here: a whole memory is the person's to change in a conversation.` };
          return counted("memory", async () => remember.execute!(input, context));
        },
      },
      ...(skills ? [load, { ...propose, description: PROPOSE_SKILL, execute: async (...call: Parameters<NonNullable<typeof propose.execute>>) => counted("skill", async () => propose.execute!(...call)) }] : []),
    ],
  };
}
