/**
 * The AI judge (PLAN.md section 13): the chat model, through TanStack AI with `outputSchema`, so
 * its answer is a checked verdict for every candidate of a scan, in one call.
 *
 * The GPU it was measured on reads a scan's prompt in about a second but writes about 50 tokens a second,
 * so the answer's length is the time. Thinking is off unless Settings gives the judge an effort
 * (a level by the name the model's server gives it), and only duplicates and overlaps get a
 * reason: about 7 s for ten candidates, where thinking at `low` took 20 to 30
 * (docs/notes/duplicate-scan.md).
 */
import { JUDGE_INSTRUCTIONS, JUDGE_OFF, judgeAnswerSchema, type JudgeAnswer } from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import { chat } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { openaiCompatible } from "@tanstack/ai-openai/compatible";
import type { Judge } from "./duplicates";
import type { JudgeEffort } from "./models";

/** Enough for ten verdicts without thinking, with room for thinking when it's on. */
const JUDGE_MAX_TOKENS = 3_000;

/**
 * Qwen's settings: without thinking, temperature 0.7 and top_p 0.8; with it, 1.0 and 0.95
 * (docs/notes/llama-settings.md).
 */
export function judgeModelOptions(effort: JudgeEffort): Record<string, unknown> {
  const thinking = effort === JUDGE_OFF ? { chat_template_kwargs: { enable_thinking: false }, temperature: 0.7, top_p: 0.8 } : { chat_template_kwargs: { reasoning_effort: effort }, temperature: 1.0, top_p: 0.95 };
  return { ...thinking, top_k: 20, min_p: 0, max_tokens: JUDGE_MAX_TOKENS };
}

/**
 * With `telemetry`, each call is a GenAI chat span with its duration and tokens in the GenAI
 * metrics, from TanStack AI's otel middleware. Never the items' text (captureContent).
 */
export function chatJudge(settings: { baseUrl: string; model: string; judgeEffort: JudgeEffort; apiKey?: string | undefined }, telemetry?: { tracer: Tracer; meter: Meter }): Judge {
  const middleware = telemetry ? [otelMiddleware({ tracer: telemetry.tracer, meter: telemetry.meter, captureContent: false })] : [];
  // The key when llama.cpp is started with one (the chat model's key, from the settings page); the SDK wants a value either way.
  const llama = openaiCompatible({ name: "llama", baseURL: settings.baseUrl, apiKey: settings.apiKey ?? "not-needed", models: [settings.model] });
  let count = 0;
  return async (prompt, candidates): Promise<JudgeAnswer> =>
    chat({
      adapter: llama(settings.model),
      messages: [{ role: "user", content: prompt }],
      threadId: `judge-${Date.now().toString(36)}-${++count}`,
      systemPrompts: [JUDGE_INSTRUCTIONS],
      outputSchema: judgeAnswerSchema(candidates),
      middleware,
      modelOptions: judgeModelOptions(settings.judgeEffort),
    });
}
