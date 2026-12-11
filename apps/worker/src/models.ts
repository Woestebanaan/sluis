/**
 * The models duplicate detection uses (PLAN.md section 13): which ones Settings names under AI
 * (PLAN.md milestone 24), none while AI is off, and the call to the embeddings model. The judge's
 * call is judge.ts.
 */
import { SETTINGS_AI, type JudgeEffort, type ModelAccess } from "@planner/core";
import { z } from "zod";

export type { JudgeEffort } from "@planner/core";

export interface ModelSettings {
  /**
   * Duplicate detection is on in Settings. Off until I turn it on, because it wants a model
   * server for the embeddings: no embedding, and scans are refused.
   */
  enabled: boolean;
  /** apiKey is each server's key, for one that asks for one (a llama.cpp started with --api-key, or someone else's server). */
  embeddings?: { baseUrl: string; model: string; apiKey?: string };
  chat?: { baseUrl: string; model: string; judgeEffort: JudgeEffort; apiKey?: string };
}

/**
 * The models as the jobs use them. On, without an embeddings model a scan compares words only,
 * and without a chat model nobody judges: the closest pairs show by how alike they are. With AI
 * off neither is asked, though both stay saved: duplicate detection goes by words alone.
 */
export function modelSettingsOf(access: ModelAccess): ModelSettings {
  // AI's switch: Settings turns it on only with a chat model, and the evals name the models they use.
  const on = access.enabled;
  return {
    enabled: access.duplicates,
    ...(on && access.embeddings
      ? { embeddings: { baseUrl: access.embeddings.baseUrl, model: access.embeddings.model, ...(access.embeddingsKey ? { apiKey: access.embeddingsKey } : {}) } }
      : {}),
    ...(on && access.chat
      ? { chat: { baseUrl: access.chat.baseUrl, model: access.chat.model, judgeEffort: access.chat.judgeEffort, ...(access.chatKey ? { apiKey: access.chatKey } : {}) } }
      : {}),
  };
}

export type Embed = (texts: string[]) => Promise<number[][]>;

const openAiEmbeddingsSchema = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()) })),
  usage: z.object({ prompt_tokens: z.number() }).partial().optional(),
});

/**
 * llama.cpp's own answer, at the /embeddings beside its /v1 (so an address without the /v1, which
 * its list of models and chat answer just the same): a list, each text with its vectors, one when
 * the model pools a text into one (docs/notes/embeddings.md, 2026-12-11).
 */
const llamaEmbeddingsSchema = z.array(z.object({ index: z.number(), embedding: z.array(z.array(z.number())) }));

/**
 * OpenAI's /v1/embeddings, as llama.cpp's server and others answer it: the vectors in the texts'
 * order, and the input tokens it counted. A refusal is said in my words, never the server's.
 */
export function embeddingsCall(
  settings: { baseUrl: string; model: string; apiKey?: string | undefined },
  send: typeof fetch = fetch,
): (texts: string[]) => Promise<{ vectors: number[][]; inputTokens?: number | undefined }> {
  const at = `The embeddings server at ${settings.baseUrl}`;
  return async (texts) => {
    const response = await send(`${settings.baseUrl}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}) },
      body: JSON.stringify({ model: settings.model, input: texts }),
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error(`${at} ${settings.apiKey ? "refused the key" : "asks for a key"}. Give it one in ${SETTINGS_AI}.`);
    }
    if (response.status === 501) {
      // llama.cpp: "This server does not support embeddings. Start it with `--embeddings`". A server
      // with several models can list one twice: by its preset, with its options, and by the name
      // it was downloaded by, without them.
      throw new Error(
        `${at} doesn't make embeddings with ${settings.model}. llama.cpp makes them only with a model it starts with --embeddings: in ${SETTINGS_AI}, pick one it starts that way, or start this one so.`,
      );
    }
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new Error(`${at} answered ${response.status}. Check that it's running and has ${settings.model}; it may still be loading it.`);
    }
    if (!response.ok) throw new Error(`${at} answered ${response.status} when asked for embeddings from ${settings.model}. Its own log says why.`);

    const json: unknown = await response.json();
    const openAi = openAiEmbeddingsSchema.safeParse(json);
    const rows = openAi.success ? openAi.data.data : ownRows(llamaEmbeddingsSchema.safeParse(json).data, at, settings.model);
    return { vectors: [...rows].sort((a, b) => a.index - b.index).map((row) => row.embedding), inputTokens: openAi.data?.usage?.prompt_tokens };
  };
}

/** llama.cpp's own answer as OpenAI's rows: one vector a text, or what's wrong. */
function ownRows(rows: z.infer<typeof llamaEmbeddingsSchema> | undefined, at: string, model: string): { index: number; embedding: number[] }[] {
  if (!rows) throw new Error(`${at} answered, but not with embeddings. An address for OpenAI's API usually ends in /v1.`);
  return rows.map((row) => {
    if (row.embedding.length !== 1) throw new Error(`${at} gives ${model}'s vectors a word at a time, not one a text. Start it with --pooling last (or mean).`);
    return { index: row.index, embedding: row.embedding[0]! };
  });
}

/** The same, vectors only. */
export function embeddingsClient(settings: { baseUrl: string; model: string; apiKey?: string | undefined }, send: typeof fetch = fetch): Embed {
  const call = embeddingsCall(settings, send);
  return async (texts) => (await call(texts)).vectors;
}
