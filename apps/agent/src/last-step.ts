/**
 * The last model call of a question answers it (PLAN.md M32, "How many model calls a question and
 * a press get"). A question makes model calls with tools while the conversation leaves room in the
 * model's context for one more (core's model-context.ts: what that call writes, a result, and
 * what the call after it writes to answer), and at most `calls` of them, against a model that
 * keeps calling. So how many it gets follows from the context its server has, which differs
 * with each llama.cpp (context.ts). Before that, older tool results are cleared from what the
 * model is sent (compaction.ts), which makes room again. The call that finds no more room, or
 * that is the last of `calls`, gets no tools, and a note from the app asks for an answer from
 * what the tools found. Without that, a last call that asked for tools would leave their results
 * unread: the chat ended on a step, with no answer.
 *
 * What a call is sent is counted with the server's own count of the call before (what it was sent
 * and what it wrote) and the change in characters since: the results that came, counted as few
 * tokens, less the results cleared, counted as many, so the count errs on the side of too much.
 * The first call always has tools: nothing has been counted yet, and the agent's prompt and tools
 * in characters would count half as much again as they are (a 32,768-token context then got no
 * tool at all). From a server that doesn't count, the whole call is counted in characters from
 * the second call on.
 *
 * The tools are left out rather than kept with tool_choice "none": llama.cpp still shows
 * them to the model then, and the model wrote a tool call out as text instead of answering.
 * Without them the prompt's cached prefix doesn't match, which costs one slower call.
 */
import { CONTEXT_WHEN_UNSAID, mayUseTools, tokensOfChars } from "@planner/core";
import { convertSchemaToJsonSchema, type ChatMiddleware, type ChatMiddlewareConfig } from "@tanstack/ai";

export const LAST_STEP_NOTE =
  "(From the app, not the person: this question has used all its steps, so tools are off now. Answer with what the tools returned: what you found, what you couldn't check, and what the person could ask next. Don't say you'll look further.)";

export interface StepLimits {
  /** The most model calls a question makes, however much room its context leaves. */
  calls: number;
  /** The model's context in tokens, as its server says (context.ts). Left out: CONTEXT_WHEN_UNSAID. */
  context?: (() => Promise<number>) | undefined;
}

/** Characters taken away, counted as tokens: as many as they can be, so a count never falls by more than it did. */
const REMOVED_CHARS_PER_TOKEN = 4;

/** The characters of all a call sends: its instructions, the conversation, and the tools with their schemas. */
function charsOfCall(config: ChatMiddlewareConfig): number {
  const prompts = config.systemPrompts.reduce((sum, prompt) => sum + (typeof prompt === "string" ? prompt : JSON.stringify(prompt)).length, 0);
  const tools = config.tools.reduce((sum, tool) => sum + tool.name.length + tool.description.length + JSON.stringify(convertSchemaToJsonSchema(tool.inputSchema, { io: "input" }) ?? {}).length, 0);
  return prompts + JSON.stringify(config.providerMessages ?? config.messages).length + tools;
}

export function answerOnLastStep(limits: StepLimits): ChatMiddleware {
  /** The server's count after the call before (what it was sent and what it wrote), and the characters of the conversation it was sent. */
  let counted: { tokens: number; chars: number } | undefined;
  /** The characters of the conversation the call under way is sent. */
  let sending = 0;
  return {
    name: "answer-on-last-step",
    onConfig: async (ctx, config) => {
      if (ctx.phase !== "beforeModel") return;
      // What compaction left of the conversation, when it cleared something for this call (compaction.ts runs first).
      sending = JSON.stringify(config.providerMessages ?? config.messages).length;
      if (ctx.iteration < limits.calls - 1) {
        if (ctx.iteration === 0) return;
        const change = counted ? sending - counted.chars : 0;
        const tokens = counted ? counted.tokens + (change >= 0 ? tokensOfChars(change) : Math.floor(change / REMOVED_CHARS_PER_TOKEN)) : tokensOfChars(charsOfCall(config));
        if (mayUseTools(tokens, (await limits.context?.()) ?? CONTEXT_WHEN_UNSAID)) return;
      }
      // Only for this call: the canonical history the chat keeps doesn't get the note.
      return { tools: [], providerMessages: [...(config.providerMessages ?? config.messages), { role: "user", content: LAST_STEP_NOTE }] };
    },
    onUsage: (_ctx, usage) => {
      if (usage.promptTokens <= 0) return;
      counted = { tokens: usage.promptTokens + usage.completionTokens, chars: sending };
    },
  };
}
