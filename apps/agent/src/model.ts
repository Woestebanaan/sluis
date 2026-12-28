/**
 * The chat model: llama.cpp's OpenAI-compatible server (docs/notes/llama-settings.md).
 * Reasoning effort goes through `chat_template_kwargs`, which the model's template
 * reads; the sampling values are Qwen's for thinking mode, and also the server's own.
 * The tools go out with their own schemas (withOwnToolSchemas), not the adapter's strict ones.
 * Its context is what its server says (context.ts).
 */
import { MAX_TOKENS_PER_CALL, SETTINGS_AI, type AgentModel, type ReasoningEffort } from "@planner/core";
import { toolParameters } from "@planner/tools";
import type { AnyTextAdapter } from "@tanstack/ai";
import { openaiCompatible } from "@tanstack/ai-openai/compatible";
import { z } from "zod";
import { askContext, contextSource, type ContextSource } from "./context";

export function chatModelOptions(effort: ReasoningEffort) {
  return {
    chat_template_kwargs: { reasoning_effort: effort },
    temperature: 1.0,
    top_p: 0.95,
    top_k: 20,
    min_p: 0,
    max_tokens: MAX_TOKENS_PER_CALL,
  };
}

/**
 * The MCP servers' tools' schemas, by the tool's name for the model, as each turn made them
 * (app.ts, PLAN.md M32): they go out as their servers wrote them, as the agent's own do.
 */
const serverToolSchemas = new Map<string, Record<string, unknown>>();

/** Keeps the schemas of the MCP servers' tools a turn has, for the requests that offer them. */
export function keepServerToolSchemas(tools: readonly { name: string; inputSchema: Record<string, unknown> }[]): void {
  for (const tool of tools) serverToolSchemas.set(tool.name, tool.inputSchema);
}

/** A request to the chat model that carries tools, as far as this file reads it. */
const requestWithTools = z.looseObject({ tools: z.array(z.looseObject({ function: z.looseObject({ name: z.string() }) })).min(1) });

/**
 * Sends each of the agent's tools with its own schema, where a field that can be left out isn't
 * required. The OpenAI adapter writes every tool in OpenAI's strict mode instead: all fields
 * required, the optional ones "or null". A model on llama.cpp reads that as it's written and
 * fills in every field, 23 for one count where 2 say it, with null, "", None or the quote marks
 * themselves for the rest: five times the tokens a call, and now and then a value the check
 * refuses or, worse, takes (a null assignee in a draft clears it). Measured in
 * docs/notes/llama-settings.md, "The tools go out with their own schemas".
 *
 * The adapter has no switch for it, so the request's body is rewritten on its way out. A tool of
 * an MCP server goes out with the schema its server wrote, kept when its turn made it. Any other
 * tool stays as the adapter wrote it, and so does a request without tools.
 */
export function withOwnToolSchemas(inner: typeof fetch = fetch, parameters: Record<string, Record<string, unknown>> = toolParameters()): typeof fetch {
  return async (input, init) => {
    if (typeof init?.body !== "string") return inner(input, init);
    let body: unknown;
    try {
      body = JSON.parse(init.body);
    } catch {
      return inner(input, init);
    }
    const request = requestWithTools.safeParse(body);
    if (!request.success) return inner(input, init);
    const tools = request.data.tools.map((tool) => {
      const own = parameters[tool.function.name] ?? serverToolSchemas.get(tool.function.name);
      return own ? { ...tool, function: { ...tool.function, parameters: own, strict: false } } : tool;
    });
    return inner(input, { ...init, body: JSON.stringify({ ...request.data, tools }) });
  };
}

/** How llama.cpp says a request is longer than its context. */
const LLAMA_OVERFLOW = /exceeds the available context size/i;

/** A placeholder for a llama.cpp started without a key: the SDK wants one anyway. */
const NO_API_KEY = "not-needed";

/** `apiKey` is the chat model's key from the settings: llama.cpp checks it when it's started with --api-key or --api-key-file. Empty is none. */
export function llamaAdapter(baseUrl: string, model: string, options: { apiKey?: string | undefined; fetch?: typeof fetch } = {}) {
  const llama = openaiCompatible({
    name: "llama",
    baseURL: baseUrl,
    apiKey: options.apiKey || NO_API_KEY,
    models: [model],
    fetch: withOwnToolSchemas(options.fetch),
    // Only propose_changes was ever sent plain, for its union of changes; now every tool is, on purpose.
    strictFallbackWarning: false,
  });
  const adapter = llama(model);
  // llama.cpp refuses a request that has tools and an answer form together ("Cannot use
  // response_format or json_schema with tools"), where the adapter takes its backend to allow
  // it. Said here, TanStack AI reads with the tools first and asks for the answer in its form in
  // a call of its own after, which is what a field's agent does (field.ts).
  adapter.supportsCombinedToolsAndSchema = () => false;
  // llama.cpp refuses a request longer than its context in its own words: 400,
  // "exceed_context_size_error", "request (140023 tokens) exceeds the available context size
  // (131072 tokens)" (docs/notes/llama-settings.md), where the adapter knows OpenAI's
  // "context_length_exceeded" alone. Said here, the chat's compaction clears older results and
  // calls once more (compaction.ts).
  const overflow = adapter as unknown as { isContextOverflow: (error: { message: string; code?: string }) => boolean };
  const openaiOverflow = overflow.isContextOverflow.bind(adapter);
  overflow.isContextOverflow = (error) => openaiOverflow(error) || LLAMA_OVERFLOW.test(error.message);
  return adapter;
}

/** The chat model for one answer: the adapter to call it with, how much it thinks, and its context. */
export interface ChatModelInUse {
  adapter: AnyTextAdapter;
  reasoningEffort: ReasoningEffort;
  /** Left out: CONTEXT_WHEN_UNSAID. */
  context?: ContextSource;
  /** Whether older tool results are cleared as a question nears the context (compaction.ts, the setting `ai.chat.compaction`). Left out: on. */
  compaction?: boolean;
}

/** Which model answers now. Null: no chat model is set, so AI is off. Throws when that can't be found out. */
export type ModelSource = () => Promise<ChatModelInUse | null>;

/** What the agent says when the api, which knows the model, the memories and the items, doesn't answer. */
export const API_AWAY = "The agent can't reach the planner's api right now. Try again in a minute.";

/** What the agent says while AI is off, which it is until a chat model is set. */
export const AI_OFF = `AI is off, so the agent doesn't answer. It's on once a chat model is set in ${SETTINGS_AI}: the address of a llama.cpp server, and the model it serves.`;

/** What sluis's own MCP endpoint says while AI is off (CLAUDE.md, hard rule 10). */
export const MCP_AI_OFF = `AI is off in sluis, so its MCP server isn't there. It's on once a chat model is set in ${SETTINGS_AI}.`;

/**
 * The chat model the settings page names, asked from the api before each answer, so a model I
 * save there is the one the next question goes to, and AI turned off there stops the next one.
 * The adapter, and what its server said of its context, are kept while the address, the model
 * and the key stay the same.
 */
export function settingsModel(read: () => Promise<AgentModel>, options: { fetch?: typeof fetch } = {}): ModelSource {
  let kept: { of: string; adapter: AnyTextAdapter; context: ContextSource } | undefined;
  return async () => {
    const { chat } = await read();
    if (!chat) return null;
    const of = JSON.stringify([chat.baseUrl, chat.model, chat.apiKey ?? null]);
    if (kept?.of !== of) {
      const ask = { baseUrl: chat.baseUrl, model: chat.model, apiKey: chat.apiKey, ...(options.fetch ? { send: options.fetch } : {}) };
      kept = { of, adapter: llamaAdapter(chat.baseUrl, chat.model, { apiKey: chat.apiKey, ...options }), context: contextSource(() => askContext(ask)) };
    }
    return { adapter: kept.adapter, reasoningEffort: chat.reasoningEffort, context: kept.context, compaction: chat.compaction };
  };
}
