/**
 * How much of the chat model's context a question may fill (PLAN.md M32, "How many model calls a
 * question and a press get", decided 2026-12-15): the context is what the model's own server
 * says, since it differs with each llama.cpp, and the model calls a question or a press gets,
 * the most of one tool's result the model reads, how much of an earlier question's result goes
 * back, where older results are cleared and what the servers' tools may take of every question
 * follow from it. Pure: the agent asks the server (apps/agent/src/context.ts), counts the
 * conversation (apps/agent/src/last-step.ts) and clears (apps/agent/src/compaction.ts); the
 * settings page shows the tools' share (apps/web/src/components/mcp-servers/mcp-settings.tsx).
 * Where room runs short, results get shorter before a question stops reading (`nextResultChars`).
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
/** However small the context, and however full: what a search of a page or a short page takes. */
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
 * How much of a server's result goes back to the model once a newer question is asked, in
 * characters (apps/agent/src/earlier-results.ts): a hundredth of the context, rounded up to
 * hundreds, from 500 to 10,000. 64,000 tokens give 2,000, which it was before it followed the
 * context, and 131,072 give 4,000. Each is sent again with every later question.
 */
export function earlierResultChars(contextTokens: number): number {
  const chars = Math.ceil((contextTokens * EARLIER_RESULT_SHARE * CHARS_PER_TOKEN) / 100) * 100;
  return Math.min(MOST_EARLIER_RESULT_CHARS, Math.max(LEAST_EARLIER_RESULT_CHARS, chars));
}
const EARLIER_RESULT_SHARE = 0.01;
const LEAST_EARLIER_RESULT_CHARS = 500;
const MOST_EARLIER_RESULT_CHARS = 10_000;

/**
 * What the MCP servers' tools that are on may take of every question, in tokens: a sixteenth of
 * the context. 64,000 tokens give 4,000, which it was before it followed the context, and 131,072
 * give 8,192. More is said on the settings page, never refused: on 32,768 tokens with all 25 of
 * Playwright MCP's tools the prompt and tools took about 20,000, and a question had room for two
 * or three calls (docs/notes/agent-evals.md, "Compaction").
 */
export const mcpToolsBudget = (contextTokens: number): number => Math.round(contextTokens / 16);

/**
 * What one more whole round takes of a context of `contextTokens`: all a call with tools may
 * write, a result as long as one may be, and all the call after it may write to answer.
 */
export function roomForToolsCall(contextTokens: number): number {
  return 2 * MAX_TOKENS_PER_CALL + tokensOfChars(resultMaxChars(contextTokens));
}

/**
 * What a call is counted on to write where room is short, in tokens: a sixteenth of the context,
 * at most what it may write. 32,768 tokens give 2,048. A call that asks for a tool writes a few
 * hundred; the answer has more than this, since the last call is sent without the tools.
 */
const roomToWrite = (contextTokens: number): number => Math.min(MAX_TOKENS_PER_CALL, Math.round(contextTokens / 16));

/**
 * How much of the next result the model reads, in characters, with the conversation at `tokens`
 * of the model's `contextTokens`: what's left beside the answer, in whole thousands, at most
 * `resultMaxChars` and at least 2,000. So where room is short a page is cut shorter, and the
 * question still gets to read it (asked for on 2026-12-17, after a question on a small context
 * opened a page and had no call left to read it).
 */
export function nextResultChars(tokens: number, contextTokens: number): number {
  const left = Math.floor(((contextTokens - tokens - roomToWrite(contextTokens)) * CHARS_PER_TOKEN) / 1000) * 1000;
  return Math.min(resultMaxChars(contextTokens), Math.max(LEAST_RESULT_CHARS, left));
}

/**
 * Where clearing older tool results from what the model is sent starts (apps/agent/src/compaction.ts):
 * one result before a call would find no room for another whole round, so a question reads on
 * with whole results rather than shorter ones.
 */
export function compactAt(contextTokens: number): number {
  return contextTokens - roomForToolsCall(contextTokens) - tokensOfChars(resultMaxChars(contextTokens));
}

/**
 * Whether a model call may still use tools, with the conversation at `tokens` of the model's
 * `contextTokens`: while what it writes, the shortest result and the answer after it still fit.
 * The result is then cut to the room there is (`nextResultChars`). Two results at once can fill
 * what the answer would write; the server refuses only a request longer than the context, so
 * the answer is cut short then and not refused.
 */
export function mayUseTools(tokens: number, contextTokens: number): boolean {
  return tokens + 2 * roomToWrite(contextTokens) + tokensOfChars(LEAST_RESULT_CHARS) <= contextTokens;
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
