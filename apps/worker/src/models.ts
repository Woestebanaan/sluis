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

const embeddingsResponseSchema = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()) })),
  usage: z.object({ prompt_tokens: z.number() }).partial().optional(),
});

/** OpenAI's /v1/embeddings, as llama.cpp's server and others answer it: the vectors in the texts' order, and the input tokens it counted. */
export function embeddingsCall(
  settings: { baseUrl: string; model: string; apiKey?: string | undefined },
  send: typeof fetch = fetch,
): (texts: string[]) => Promise<{ vectors: number[][]; inputTokens?: number | undefined }> {
  return async (texts) => {
    const response = await send(`${settings.baseUrl}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}) },
      body: JSON.stringify({ model: settings.model, input: texts }),
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error(`The embeddings server at ${settings.baseUrl} ${settings.apiKey ? "refused the key" : "asks for a key"}. Give it one in ${SETTINGS_AI}.`);
    }
    if (!response.ok) throw new Error(`The embeddings model answered ${response.status}. Check that it's running at ${settings.baseUrl}.`);
    const parsed = embeddingsResponseSchema.parse(await response.json());
    return { vectors: [...parsed.data].sort((a, b) => a.index - b.index).map((row) => row.embedding), inputTokens: parsed.usage?.prompt_tokens };
  };
}

/** The same, vectors only. */
export function embeddingsClient(settings: { baseUrl: string; model: string; apiKey?: string | undefined }, send: typeof fetch = fetch): Embed {
  const call = embeddingsCall(settings, send);
  return async (texts) => (await call(texts)).vectors;
}
