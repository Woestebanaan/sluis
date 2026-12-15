/**
 * How much of the chat model's context a question may fill (PLAN.md M32, "How many model calls a
 * question and a press get", decided 2026-12-15): the context is what the model's own server
 * says, since it differs with each llama.cpp, and the model calls a question gets, the most of
 * one tool's result the model reads and where older results are cleared follow from it. Pure:
 * the agent asks the server (apps/agent/src/context.ts), counts the conversation
 * (apps/agent/src/last-step.ts) and clears (apps/agent/src/compaction.ts).
 */
import { llamaPropsSchema } from "./settings";

/** The context taken for a model whose server doesn't say what it is: llama.cpp says it, OpenAI's API doesn't. What the plan measured on before. */
export const CONTEXT_WHEN_UNSAID = 64_000;

/**
 * The characters a token is counted as, for text the server hasn't counted yet: the results since
 * its count. Few, so a count errs on the side of too much: on the agent's prompt and tools it was
 * 4.9 (docs/notes/desktop.md), on a page's outline about 3.5.
 */
const CHARS_PER_TOKEN = 3;

/**
 * The most one model call may write, thinking included. The model has one slot, shared with
 * everything else that uses it, so a call that runs away must not hold it for minutes.
 */
export const MAX_TOKENS_PER_CALL = 4_096;

/** The share of the context one tool's result may take. */
const RESULT_SHARE = 0.1;
const LEAST_RESULT_CHARS = 2_000;
/** However large the context: a result this long is a whole site, and takes a minute to read in. */
export const MOST_RESULT_CHARS = 100_000;

/** Tokens, counted from characters: rounded up. */
export const tokensOfChars = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

/**
 * The most of one MCP server's result the model reads, in characters, in a context of
 * `contextTokens`: a tenth of it, in whole thousands, from 2,000 to 100,000. 64,000 tokens give
 * 19,000 characters and 131,072 give 39,000.
 */
export function resultMaxChars(contextTokens: number): number {
  const chars = Math.floor((contextTokens * RESULT_SHARE * CHARS_PER_TOKEN) / 1000) * 1000;
  return Math.min(MOST_RESULT_CHARS, Math.max(LEAST_RESULT_CHARS, chars));
}

/**
 * What one more model call with tools needs to leave free in a context of `contextTokens`: what
 * that call writes, a result it asks for, and what the call after it writes to answer. Two
 * results at once can fill what the answer would write; the server refuses only a request
 * longer than the context, so the answer is cut short then and not refused.
 */
export function roomForToolsCall(contextTokens: number): number {
  return 2 * MAX_TOKENS_PER_CALL + tokensOfChars(resultMaxChars(contextTokens));
}

/**
 * Where clearing older tool results from what the model is sent starts (apps/agent/src/compaction.ts):
 * one result before a call would find no room for another round, so a question goes on rather
 * than answering early.
 */
export function compactAt(contextTokens: number): number {
  return contextTokens - roomForToolsCall(contextTokens) - tokensOfChars(resultMaxChars(contextTokens));
}

/** Whether a model call may still use tools, with the conversation at `tokens` of the model's `contextTokens`. */
export function mayUseTools(tokens: number, contextTokens: number): boolean {
  return tokens + roomForToolsCall(contextTokens) <= contextTokens;
}

/**
 * Where llama.cpp's server says about a model: GET /props beside its OpenAI address, not under it
 * (docs/notes/llama-settings.md). A server with several models answers for the one named;
 * `autoload` says whether it may load it for this. Whether it's an address at all is the caller's.
 */
export function llamaPropsAddress(baseUrl: string, model: string, autoload: boolean): string {
  return `${baseUrl.replace(/\/v1\/?$/, "")}/props?model=${encodeURIComponent(model)}&autoload=${autoload ? "true" : "false"}`;
}

/**
 * The context of one request, in tokens, from what llama.cpp's /props answered: a slot's
 * `n_ctx` (`default_generation_settings`), which is the whole context divided among the slots.
 * Not `context_length` in its list of models, which is what the model was trained on.
 */
export function contextOfProps(json: unknown): number | undefined {
  const props = llamaPropsSchema.safeParse(json);
  return props.success ? props.data.default_generation_settings?.n_ctx : undefined;
}
