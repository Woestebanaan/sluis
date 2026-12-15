/**
 * The chat model's context, as its server says it (PLAN.md M32, "How many model calls a question
 * and a press get"; core's model-context.ts): llama.cpp's GET /props?model=…, a slot's `n_ctx`
 * (docs/notes/llama-settings.md). It differs with each llama.cpp, so the model calls a question
 * gets and how much of a tool's result the model reads follow from it (last-step.ts).
 *
 * Asked without loading the model: before a question's first call the model may not be loaded,
 * and the call loads it. Until a server has said, the context is CONTEXT_WHEN_UNSAID, and it's
 * asked again at the next call; what it said is kept for five minutes, and after that until it
 * says again. A server that isn't llama.cpp doesn't say. Only the model's own address and key
 * are used, as the model's calls use them.
 */
import { CONTEXT_WHEN_UNSAID, contextOfProps, llamaPropsAddress, resultMaxChars } from "@planner/core";

const TIMEOUT_MS = 5_000;
/** How long what a server said is kept: a context changes only when llama.cpp starts again with another. */
const KEPT_MS = 5 * 60_000;
/** An answer to /props is a few kilobytes, the chat template the most of it. */
const MOST_CHARS = 1024 * 1024;

/** The model's context in tokens, as last said: CONTEXT_WHEN_UNSAID while its server hasn't said. */
export type ContextSource = () => Promise<number>;

/** What a server said of a model's context: its tokens; "unsaid" when it doesn't say; undefined when it can't now (not loaded, not reached). */
type Said = number | "unsaid" | undefined;

export async function askContext(options: { baseUrl: string; model: string; apiKey?: string | undefined; send?: typeof fetch }): Promise<Said> {
  let url: URL;
  try {
    url = new URL(llamaPropsAddress(options.baseUrl, options.model, false));
  } catch {
    return "unsaid";
  }
  if (url.username || url.password) return "unsaid";
  let response: Response;
  try {
    response = await (options.send ?? fetch)(url, {
      headers: { accept: "application/json", ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
  // llama.cpp: 400 "model is not loaded" when it may not load it, 503 while it does.
  if (response.status === 400 || response.status === 503 || response.status >= 500) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return "unsaid";
  }
  try {
    const text = await response.text();
    return (text.length <= MOST_CHARS ? contextOfProps(JSON.parse(text)) : undefined) ?? "unsaid";
  } catch {
    return undefined;
  }
}

/** The context of one model, asked through `ask` and kept as the file's header says. */
export function contextSource(ask: () => Promise<Said>, now: () => number = Date.now): ContextSource {
  let kept: { said: number | "unsaid"; at: number } | undefined;
  return async () => {
    if (!kept || now() - kept.at >= KEPT_MS) {
      const said = await ask();
      if (said !== undefined) kept = { said, at: now() };
    }
    return typeof kept?.said === "number" ? kept.said : CONTEXT_WHEN_UNSAID;
  };
}

/** The most of an MCP server's result the model reads, asked at each call: its share of the model's context (core's `resultMaxChars`). */
export const resultCharsOf = (context: ContextSource | undefined) => async () => resultMaxChars((await context?.()) ?? CONTEXT_WHEN_UNSAID);
