/**
 * Looking back at a conversation (PLAN.md M29, step 2; core's look-back.ts): the model reads what
 * I said and what the agent did in it, and proposes what to keep, or nothing. At /learn
 * (POST /agent/learn), and only then: nothing here starts by itself.
 *
 * The conversation comes from the api, without what the tools answered. Its tools propose and
 * read a skill, and nothing else (packages/tools' look-back-tools.ts). One model call where
 * there's nothing to keep, at most four where there is. One that's stopped keeps what it
 * proposed so far, which is named to the next so it isn't made twice.
 */
import { CONTEXT_WHEN_UNSAID, LOOK_BACK_CALLS, lookBackChars, lookBackMessage, lookBackPrompt, type LookBackResult } from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import { lookBackTools, type InternalApi } from "@planner/tools";
import { chat, maxIterations, RUN_CANCEL_REASON } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { roomOf } from "./last-step";
import { chatModelOptions, type ChatModelInUse } from "./model";
import { refusedInputInWords } from "./refused-input";
import { toolCallTracing, type ToolCallRecord } from "./tracing";

/** A look back gives up after this: less than the five minutes a request through the app's own port may take. */
const GIVES_UP_MS = 4 * 60_000;

export class LookBackError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 502 | 503 | 504,
  ) {
    super(message);
  }
}

export interface LookBackOptions {
  threadId: string;
  /** My Stop. */
  signal?: AbortSignal;
  timeoutMs?: number;
  tracer?: Tracer;
  meter?: Meter;
  onToolCall?: (call: ToolCallRecord) => void;
}

/** One look back: what it proposed, and whether it was stopped before its end. */
export async function lookBack(api: InternalApi, model: ChatModelInUse, options: LookBackOptions): Promise<LookBackResult> {
  const { threadId } = options;
  const contextTokens = (await model.context?.()) ?? CONTEXT_WHEN_UNSAID;
  const [read, memories, skills] = await Promise.all([api.lookBack(threadId, lookBackChars(contextTokens)), api.memories(), api.skills()]);
  if (!("value" in read)) throw new LookBackError(read.status === undefined ? "The agent can't reach the planner's api right now. Try again in a minute." : read.error, read.status === 404 ? 404 : 503);
  const conversation = read.value;
  if (conversation.said === "") return { proposals: [] };

  const abortController = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    abortController.abort();
  }, options.timeoutMs ?? GIVES_UP_MS);
  const stop = () => abortController.abort(RUN_CANCEL_REASON);
  if (options.signal?.aborted) stop();
  options.signal?.addEventListener("abort", stop, { once: true });

  const room = roomOf(model.context);
  const { tools, proposals } = lookBackTools(api, { threadId, skills: skills.enabled, resultChars: room.resultChars });
  let failure: string | undefined;
  try {
    const stream = chat({
      adapter: model.adapter,
      messages: [{ role: "user", content: lookBackMessage(conversation) }],
      // A thread of its own: it isn't part of the conversation.
      threadId: `look-back-${threadId}`,
      systemPrompts: [lookBackPrompt("error" in memories ? null : memories, skills)],
      tools,
      agentLoopStrategy: maxIterations(LOOK_BACK_CALLS),
      modelOptions: chatModelOptions(model.reasoningEffort),
      middleware: [
        refusedInputInWords(),
        toolCallTracing(options.onToolCall ?? (() => {})),
        ...(options.tracer ? [otelMiddleware({ tracer: options.tracer, ...(options.meter ? { meter: options.meter } : {}), captureContent: false })] : []),
      ],
      abortController,
    });
    for await (const chunk of stream) if (chunk.type === "RUN_ERROR") failure = String((chunk as { message?: unknown }).message ?? "the run failed");
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
  if (options.signal?.aborted) return { proposals, stopped: true };
  if (proposals.length === 0 && late) throw new LookBackError("The model took too long to look back; it may be busy with something else. Try again in a minute.", 504);
  if (proposals.length === 0 && failure !== undefined) throw new LookBackError("The model couldn't be reached, or it stopped halfway, so nothing was looked back at. Try again in a minute.", 502);
  return { proposals };
}
