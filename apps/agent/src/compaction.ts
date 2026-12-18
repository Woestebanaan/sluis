/**
 * Older tool results cleared from what the model is sent, when a question's conversation nears
 * its model's context (PLAN.md M32, "How many model calls a question and a press get"), unless
 * the setting `ai.chat.compaction` is off: TanStack AI's compaction middleware
 * (`@tanstack/ai-compaction`) with a strategy of sluis's own. It starts one result before the last
 * step would find no room for another round (core's `compactAt`), so a question that reads a lot
 * goes on instead of answering early (last-step.ts).
 *
 * The strategy clears the oldest results, never the newest, until the conversation is back within
 * half the room it has: the limit less what the instructions and the tools take of every call,
 * which the server's count of the first call says. A cleared result becomes a line that says so
 * and how to get it again, and keeps its place, so a tool call keeps its answer. Not a fixed
 * number of results kept, as the package's `clearToolResults` does: on a 32,768-token context the
 * prompt with a browser's 25 tools takes half, the room is full after two or three results, and
 * keeping three cleared nothing. Before that first count it keeps the newest three.
 *
 * A skill's instructions are never cleared (PLAN.md M29): the model works by them, it didn't
 * look them up, and it's told it has them already when it asks again. They count as the
 * instructions do, with what every call takes. Another file of a skill that `load_skill` gave is
 * something looked up: it's cleared like any result, and given again when asked for. Each can
 * be a tenth of the context, so kept too, a few would fill it for the rest of the conversation.
 *
 * Only what the model is sent changes: the conversation the chat keeps, and the panel shows, is
 * as it was. The view it cleared is kept for the rest of the turn and grows with each result, so
 * the prompt llama.cpp has cached still matches until the next clearing. It counts with the
 * server's own count of the call before (`countTokens: "usage"`) and the messages since at 3
 * characters a token, and in characters alone where it has no count that fits (the first call,
 * the one after a clearing). When the server refuses a call as longer than its context anyway,
 * the middleware clears and calls once more (llama.cpp's words for that are taught to the adapter
 * in model.ts). A failure to clear sends the call as it was. Earlier questions' results are
 * shortened apart from this (earlier-results.ts).
 *
 * The middleware tells of each clearing in the chat's stream (`compaction:started`, `:state` with
 * up to 24 messages before and after, `:ended`); `withoutCompactionEvents` keeps those in the
 * agent, since the window has the conversation already and its panel reads none of them. The
 * route logs a line with the counts instead.
 *
 * Made for one turn or press: what it counted and the view it kept go with it.
 */
import { CONTEXT_WHEN_UNSAID, compactAt, tokensOfChars } from "@planner/core";
import { CONTEXT_OVERFLOW_CODE, type ChatMiddleware, type ModelMessage } from "@tanstack/ai";
import { COMPACTION_ENDED_EVENT, COMPACTION_STARTED_EVENT, COMPACTION_STATE_EVENT, withCompaction, type CompactionInfo, type CompactionStrategy } from "@tanstack/ai-compaction";
import { asksInstructions, LOAD_SKILL } from "@planner/tools";
import type { ContextSource } from "./context";

/** What a cleared result says in its place. */
export const CLEARED_RESULT = "[Cleared from this conversation to make room in the model's context. Call the tool again if you need what it said.]";

/** The newest results kept whole while it isn't known yet what the instructions and the tools take. */
const KEEP_BEFORE_COUNTED = 3;

const estimate = (message: ModelMessage) => tokensOfChars(JSON.stringify(message).length);

/** What the strategy knows besides the messages. */
interface Known {
  /** What every call takes besides the conversation (the instructions and the tools), from the server's count of the first. */
  fixed?: number;
  /** The server refused the call as longer than its context, so a count was wrong: all but the newest go. */
  refused?: boolean;
}

/** The calls that asked for a skill's instructions, by their id: their answers stay. */
const skillCalls = (messages: readonly ModelMessage[]): Set<string> =>
  new Set(messages.flatMap((message) => (message.toolCalls ?? []).filter((call) => call.function.name === LOAD_SKILL && asksInstructions(call.function.arguments)).map((call) => call.id)));

/**
 * Clears the oldest results, never the newest and never a skill's instructions, at least one, until the conversation is within
 * half of `maxTokens` less what every call takes besides it. Before that's known: all but the
 * newest three. After a refusal: all but the newest.
 */
export function clearOldestResults(known: () => Known): CompactionStrategy {
  return (messages, ctx) => {
    const skills = skillCalls(messages);
    const isSkill = (message: ModelMessage) => message.role === "tool" && skills.has(message.toolCallId ?? "");
    const results = messages.flatMap((message, index) => (message.role === "tool" && !isSkill(message) ? [index] : []));
    const { fixed, refused } = known();
    const kept = messages.filter(isSkill).reduce((sum, message) => sum + ctx.estimate(message), 0);
    const target = refused ? 0 : fixed === undefined ? undefined : Math.max(0, ctx.maxTokens - fixed - kept) / 2;
    const keepFrom = target === undefined ? results.at(-KEEP_BEFORE_COUNTED) : results.at(-1);
    let total = messages.reduce((sum, message) => sum + ctx.estimate(message), 0) - kept;
    const next = [...messages];
    let changed = false;
    for (const index of results) {
      if (keepFrom === undefined || index >= keepFrom) break;
      // It runs because the count is over: at least one goes, though the estimate may say otherwise.
      if (changed && target !== undefined && total <= target) break;
      const message = messages[index]!;
      if (message.content === CLEARED_RESULT) continue;
      const cleared: ModelMessage = { ...message, content: CLEARED_RESULT };
      total -= ctx.estimate(message) - ctx.estimate(cleared);
      next[index] = cleared;
      changed = true;
    }
    return changed ? next : null;
  };
}

/**
 * `context`: the model's context in tokens, as its server says (context.ts). Left out:
 * CONTEXT_WHEN_UNSAID. `onCleared` hears of each clearing: the count before (the server's of
 * the call before, with what came since), the estimate after, and the messages.
 */
export function compactingResults(context?: ContextSource, onCleared?: (info: CompactionInfo) => void): ChatMiddleware {
  let contextTokens = CONTEXT_WHEN_UNSAID;
  const known: Known = {};
  /** The conversation the call under way was sent. */
  let sent: readonly ModelMessage[] = [];
  const compaction = withCompaction({
    maxTokens: () => compactAt(contextTokens),
    countTokens: "usage",
    estimateTokens: estimate,
    strategy: clearOldestResults(() => known),
    continueOnError: true,
    ...(onCleared ? { onCompact: onCleared } : {}),
  });
  return {
    ...compaction,
    name: "cleared-results",
    onConfig: async (ctx, config) => {
      if (ctx.phase === "init") return compaction.onConfig?.(ctx, config);
      // The context first: the limit above reads it when the middleware's own check runs.
      contextTokens = (await context?.()) ?? CONTEXT_WHEN_UNSAID;
      const changed = await compaction.onConfig?.(ctx, config);
      known.refused = false;
      sent = changed?.providerMessages ?? config.providerMessages ?? config.messages;
      return changed;
    },
    onUsage: async (ctx, usage) => {
      if (known.fixed === undefined && usage.promptTokens > 0) known.fixed = Math.max(0, usage.promptTokens - sent.reduce((sum, message) => sum + estimate(message), 0));
      await compaction.onUsage?.(ctx, usage);
    },
    // The middleware clears and calls once more after a refusal (CONTEXT_OVERFLOW_CODE); this says to clear all it may.
    onModelError: (ctx, error) => {
      if (error.code === CONTEXT_OVERFLOW_CODE) known.refused = true;
      return compaction.onModelError?.(ctx, error);
    },
  };
}

const COMPACTION_EVENTS = new Set<string>([COMPACTION_STARTED_EVENT, COMPACTION_STATE_EVENT, COMPACTION_ENDED_EVENT]);

/** The chat's stream without compaction's own events, which carry messages the window has already. */
export async function* withoutCompactionEvents<T>(source: AsyncIterable<T>): AsyncIterable<T> {
  for await (const chunk of source) {
    const event = chunk as { type?: unknown; name?: unknown };
    if (event.type === "CUSTOM" && typeof event.name === "string" && COMPACTION_EVENTS.has(event.name)) continue;
    yield chunk;
  }
}

/** The line the agent logs at a clearing: counts only, nothing of what was said. */
export const clearedLine = (info: CompactionInfo, contextTokens: number): string =>
  `Older tool results were cleared from what the model is sent: about ${info.before.toLocaleString("en-US")} tokens of the model's ${contextTokens.toLocaleString("en-US")}, then about ${info.after.toLocaleString("en-US")} of the conversation.`;
